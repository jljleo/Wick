import { redact } from '../pi/model-failure.ts';
import { z } from 'zod';
import type { ExternalDispatch, Verification } from '../storage/external-session-contract.ts';
import type { CodexPort } from './codex-port.ts';

const id = z.string().min(1).optional();
export const evidence = z.discriminatedUnion('type', [
  z.object({ id, type: z.literal('agentMessage'), text: z.string(), phase: z.literal('final_answer').nullish() }),
  z.object({ id, type: z.literal('commandExecution'), command: z.string(), status: z.enum(['completed','failed']), exitCode: z.number().int() }),
  z.object({ id, type: z.literal('fileChange'), changes: z.array(z.object({ path: z.string() })), status: z.literal('completed') }),
]);

function testScope(raw: string) {
  const command = /^\/bin\/(?:zsh|bash|sh) -l?c (['"])([\w :\-]+)\1$/.exec(raw)?.[2] ?? raw;
  if (/^(?:npm test|npm run test|pnpm test|yarn test|node --test|pytest)$/.test(command)) return '测试';
  if (/^(?:npm run|pnpm|yarn) test:mobile$/.test(command)) return '移动端测试';
  if (/^(?:npm run|pnpm|yarn) test:unit$/.test(command)) return '单元测试';
}

export function collectEvidence(items: unknown[]) {
  const seen = new Set<string>();
  const latestPassIndexByScope = new Map<string, number>();
  const facts: string[] = [];
  let report = '';
  for (const raw of items) {
    const item = evidence.safeParse(raw).data;
    if (!item || (item.id && seen.has(item.id))) continue;
    if (item.id) seen.add(item.id);
    if (item.type === 'agentMessage') report = redact(item.text.trim()).slice(0, 4000);
    if (item.type === 'fileChange' && item.changes.length) {
      latestPassIndexByScope.clear();
      for (const { path } of item.changes) facts.push('文件变更（协议）· ' + redact(path));
    }
    if (item.type === 'commandExecution') {
      const scope = testScope(item.command);
      if (scope) {
        if (item.status === 'completed' && item.exitCode === 0) latestPassIndexByScope.set(scope, facts.length);
        else latestPassIndexByScope.delete(scope);
      }
      facts.push('命令记录（协议）· ' + redact(item.command).slice(0, 600) + ' · 退出码 ' + item.exitCode);
    }
  }
  for (const [scope, index] of latestPassIndexByScope) facts[index] = facts[index]!.replace(/^命令记录/, scope + '通过');
  return { verifiedItems: facts, reportedItems: report ? [report] : [] };
}

export const noFollowup = /(?:不要|不许|禁止|别|无需|不得|不用|不必|不需要)[^，,。；;！？!?\n]{0,18}(?:追问|问(?:一下)?(?:执行者|对方|codex))/i;
const apiLimit = /(?:不要|不能|不许|禁止|不得|别|不允许|不)[^，。]{0,8}(?:动|改|碰|调整|变更|重写).{0,8}(?:接口|api)|(?:接口|api).{0,6}(?:保持不变|不变|别动|别改|不要动|不能改|不要修改)/i;
const mobile = /移动端|手机|安卓|iOS|Android|mobile/i;
const skipped = /(?:不用|不必|不要|不需要|无需|别|跳过|取消)(?:再|做|跑|执行|验证|检查|测|确认|这次|本次|移动端|手机|安卓|桌面端|单元|iOS|Android|mobile|desktop|\s)*(?:测|验证|检查|确认)|(?:跳过|取消)(?:移动端|手机|桌面端|单元)?测试/i;
const testOnly = /^(?:请|帮我|再|还是要|需要|确认|执行|跑|验证|测试|检查|移动端|手机|安卓|iOS|Android|mobile|单元|test|通过|一下|结果|是否|\s)+$/i;

function clauses(requirements: string[]) {
  return requirements.flatMap(text => text
    .replace(/测试(?=(?:不用|不必|无需|不需要|不要|别|跳过|取消).{0,4}(?:手机|移动端|桌面端|单元)|(?:手机|移动端|桌面端|单元)(?:不用|不必|无需|不需要|不要|别))/gu, '测试，')
    .replace(/(测试?|验证|检查|移动端|手机|桌面端)(?=(?:再|要|请)?(?:跑|执行|做)(?:一下)?(?:单元|移动端|手机|桌面端))/gu, '$1，')
    .split(/[，,。；;！？!?\n]|(?:但是|但|同时)(?=要|需要|跑|不|请|测试)/u)).map(s => s.trim()).filter(Boolean);
}

export async function verifyTurn(port: CodexPort, path: string, items: unknown[], dispatches: ExternalDispatch[], turn: string) {
  const requirements = dispatches.filter(d => d.externalTurnId === turn && d.kind !== 'evidence_followup'
    && ['running','accepted'].includes(d.receiptState)).map(d => d.userRawText);
  const v: Verification = {
    ...collectEvidence(items), requirements, unverifiedGaps: [], needsUserDecision: [],
    pendingNextTurnSupplements: dispatches.filter(d => d.deliveryMode === 'queued_next_turn' && d.receiptState === 'queued').map(d => d.userRawText),
    wickTokens: 0, externalTokens: null, read: false, followupId: null,
  };
  const lines = clauses(requirements);
  if (lines.some(line => apiLimit.test(line))) {
    const diff = await port.inspectProjectReadOnly?.(path).catch(() => null);
    if (diff?.changedFiles.length) v.verifiedItems.push('git diff 变更文件 · ' + diff.changedFiles.join('、'));
    const inconsistent = v.verifiedItems.some(f => f.startsWith('文件变更') && !/\.(css|scss|less)$/i.test(f));
    if (diff?.changedFiles.length && diff.interfaceUnchanged && !inconsistent)
      v.verifiedItems.push('接口未改动（git diff · 当前工作区接口文件）');
  }
  return assessRequirements(v, lines);
}

export function canVerifyMobile(report: Verification) {
  return !report.pendingFollowup && !report.pendingNextTurnSupplements.length
    && report.needsUserDecision.every(choice => choice === '是否需要进一步验证')
    && report.unverifiedGaps.includes('移动端验证记录')
    && !report.verifiedItems.some(fact => fact.startsWith('移动端测试通过'));
}

export function assessRequirements(v: Verification, lines = clauses(v.requirements)) {
  const limits = new Set<string>();
  let checkApi = false, checkMobile = false, checkUnit = false, checkTests = false, checkDesktop = false;
  let otherOutcome = !lines.length;
  for (const line of lines) {
    const api = apiLimit.test(line);
    if (api) checkApi = true;
    const test = /测试|\btest\b/i.test(line);
    const skip = skipped.test(line);
    const isMobile = mobile.test(line), unit = line.includes('单元测试'), desktop = /桌面端|desktop/i.test(line);
    if (isMobile) checkMobile = !skip;
    if (unit) checkUnit = !skip;
    if (desktop) checkDesktop = !skip;
    if (!isMobile && !unit && !desktop && test) checkTests = !skip;
    if (!api && !skip && !noFollowup.test(line) && /不要|不能|禁止|不得|别改|只允许|不许/.test(line)) limits.add(line);
    if (api && /^(?:请)?(?:别|不要|禁止|不能|不得)(?:修改|改动?|动|碰)(?:后端)?(?:接口|api)$/i.test(line)) continue;
    if ((test || isMobile) && testOnly.test(line)) continue;
    if (skip && /^(?:请|这次|本次|移动端|手机|桌面端|单元|再|做|跑|执行|验证|检查|确认|测试?|不用|不必|不要|不需要|无需|别|跳过|取消|\s)+$/u.test(line)) continue;
    if (noFollowup.test(line) && /^(?:请|不要|不许|禁止|别|无需|不得|不用|不必|不需要|再|自动|向|追问|问|一下|执行者|对方|codex|了|\s)+$/i.test(line)) continue;
    otherOutcome = true;
  }
  if (checkApi && !v.verifiedItems.some(f => f.startsWith('接口未改动（git diff · '))) v.unverifiedGaps.push('接口是否保持不变');
  v.unverifiedGaps.push(...limits);
  if (checkMobile && !v.verifiedItems.some(f => f.startsWith('移动端测试通过'))) v.unverifiedGaps.push('移动端验证记录');
  if (checkUnit && !v.verifiedItems.some(f => f.startsWith('单元测试通过'))) v.unverifiedGaps.push('单元测试通过记录');
  if (checkTests && !v.verifiedItems.some(f => f.startsWith('测试通过'))) v.unverifiedGaps.push('测试通过记录');
  if (checkDesktop) v.unverifiedGaps.push('桌面端验证记录');
  if (otherOutcome) v.unverifiedGaps.push('原始要求是否达成');
  if (v.unverifiedGaps.length) v.needsUserDecision.push('是否需要进一步验证');
  return v;
}
