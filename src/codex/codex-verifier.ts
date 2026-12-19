import { redact } from '../pi/model-failure.ts';
import { z } from 'zod';
import type { ExternalDispatch, Verification } from '../storage/external-session-contract.ts';
import type { CodexPort } from './codex-port.ts';

export const evidence = z.discriminatedUnion('type', [
  z.object({ type: z.literal('agentMessage'), text: z.string(), phase: z.literal('final_answer').nullish() }),
  z.object({ type: z.literal('commandExecution'), command: z.string(), status: z.enum(['completed','failed']), exitCode: z.number().int() }),
  z.object({ type: z.literal('fileChange'), changes: z.array(z.object({ path: z.string() })), status: z.literal('completed') }),
]);

export function collectEvidence(items: unknown[]) {
  const facts = new Set<string>();
  let report = '';
  for (const raw of items) {
    const item = evidence.safeParse(raw).data;
    if (item?.type === 'agentMessage') report = redact(item.text.trim()).slice(0, 4000);
    if (item?.type === 'fileChange') for (const { path } of item.changes) facts.add('文件变更（协议）· '+path);
    if (item?.type === 'commandExecution') {
      const test = /^(?:npm test|npm run test|pnpm test|yarn test|node --test|pytest)$/.test(item.command);
      const mobile = /^(?:npm run|pnpm|yarn) test:mobile$/.test(item.command);
      const label = item.status !== 'completed' || item.exitCode !== 0 ? '命令记录' : mobile ? '移动端测试通过' : test ? '测试通过' : '命令记录';
      facts.add(label+'（协议）· '+redact(item.command)+' · 退出码 '+item.exitCode);
    }
  }
  return { verifiedItems: [...facts], reportedItems: report ? [report] : [] };
}

export async function verifyTurn(port: CodexPort, path: string, items: unknown[], dispatches: ExternalDispatch[], turn: string) {
  const requirements = dispatches.filter(d => d.externalTurnId === turn && d.kind !== 'evidence_followup'
    && ['running','accepted'].includes(d.receiptState)).map(d => d.userRawText);
  const text = requirements.join('\n');
  const v: Verification = {
    ...collectEvidence(items), requirements, unverifiedGaps: [], needsUserDecision: [],
    pendingNextTurnSupplements: dispatches.filter(d => d.deliveryMode === 'queued_next_turn' && d.receiptState === 'queued').map(d => d.userRawText),
    wickTokens: 0, externalTokens: null, read: false, followupId: null,
  };
  const api = /接口|\bapi\b/i;
  const limits = text.split(/[，,。；;\n]/).filter(line => /不要|不能|禁止|不得|别改|只允许/.test(line)
    && !api.test(line) && !line.includes('追问'));
  if (api.test(text) || limits.length) {
    const diff = await port.inspectProjectReadOnly?.(path).catch(() => null);
    if (diff?.changedFiles.length) {
      v.verifiedItems.push('git diff 变更文件 · '+diff.changedFiles.join('、'));
    }
    if (api.test(text)) {
      const inconsistent = v.verifiedItems.some(f => f.startsWith('文件变更') && !/\.(css|scss|less)$/i.test(f));
      if (diff?.changedFiles.length && diff.interfaceUnchanged && !inconsistent)
        v.verifiedItems.push('接口未改动（git diff · 当前工作区接口文件）');
      else v.unverifiedGaps.push('接口是否保持不变');
    }
    v.unverifiedGaps.push(...limits);
  }
  if (/移动端|手机|安卓|iOS|Android|mobile/i.test(text) && !v.verifiedItems.some(f => f.startsWith('移动端测试通过'))) v.unverifiedGaps.push('移动端验证记录');
  if (/测试|\btest\b/i.test(text) && !v.verifiedItems.some(f => /^(移动端)?测试通过/.test(f))) v.unverifiedGaps.push('测试通过记录');
  if (/桌面端|desktop/i.test(text)) v.unverifiedGaps.push('桌面端验证记录');
  // A successful command or file change alone cannot establish an arbitrary user outcome.
  if (!requirements.length || requirements.some(line =>
    !(line === '确认测试' && v.verifiedItems.some(f => f.startsWith('测试通过'))) &&
    !(/^(别改|不要修改)接口$/.test(line) && v.verifiedItems.some(f => f.startsWith('接口未改动'))))) v.unverifiedGaps.push('原始要求是否达成');
  if (v.unverifiedGaps.length) v.needsUserDecision.push('是否需要进一步验证');
  return v;
}
