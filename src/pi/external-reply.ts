import { cardLine, gapLabel, omittedCaution, stepFailureNotice } from '../shared/brief.ts';
import type { PeerResult } from '../core/agent-contract.ts';

export type ExternalResult = Extract<PeerResult, { kind: 'external_dispatch' | 'external_open' | 'external_status' }>;

export function externalReply(outcome: ExternalResult, question: string): string | undefined {
  if (outcome.kind === 'external_dispatch') {
    switch (outcome.receiptState) {
      case 'accepted': return 'Codex 已经收到你的要求了。';
      case 'running':
        if (outcome.deliveryMode !== 'appended_current_turn') return 'Codex 已经开始处理了。';
        return outcome.notice.includes('等待确认')
          ? 'Codex 本轮已收到补充，仍在等待确认。'
          : 'Codex 本轮已收到补充，是否生效尚未核实。';
      case 'queued': return '这条补充已排入下一轮，本轮可能还会按原要求执行。';
      case 'unknown': return '发给 Codex 的这次投递未确认，先别重发，我会再核对。';
      case 'failed': return '发给 Codex 时投递失败了。';
      case 'completed': return 'Codex 这轮已结束，结果还未核实。';
    }
  }
  if (outcome.kind === 'external_open') {
    const { result } = outcome;
    return result.target === 'manual_command'
      ? [result.message, result.projectPath, result.command].join('\n')
      : `我已请求在${result.target === 'terminal' ? '终端' : '桌面应用'}打开原始 Codex 会话。`;
  }
  const session = outcome.sessions[0];
  if (outcome.sessions.length !== 1 || !session?.latestReceipt) return;
  const { latestReceipt, lastKnownStatus, verification } = session;
  const status = {
    idle: '空闲', running: '正在执行', waiting_external: '正在等待确认', completed: '本轮已结束',
    failed: '执行失败', interrupted: '执行中断', unreachable: '连接已断开，进度未确认',
  }[lastKnownStatus];
  const lines = ['Codex ' + status + '。'];
  if (latestReceipt.receiptState === 'unknown') lines.push('最新投递未确认，请勿重发。');
  else if (latestReceipt.receiptState === 'failed' && lastKnownStatus !== 'failed' && lastKnownStatus !== 'interrupted')
    lines.push('最新投递失败。');
  else if (latestReceipt.receiptState === 'queued') lines.push('补充已排入下一轮，本轮可能未生效。');
  else if (latestReceipt.deliveryMode === 'appended_current_turn' && latestReceipt.receiptState === 'running')
    lines.push('本轮已收到补充，是否生效尚未核实。');
  if (!verification || latestReceipt.receiptState !== 'completed' || lastKnownStatus !== 'completed') {
    if (session.previousVerification) lines.push('已有简报仅对应较早轮次。');
    if (lastKnownStatus === 'completed') lines.push(latestReceipt.checkingEvidence && latestReceipt.receiptState === 'completed'
      ? 'Wick 正在核对证据，结果尚未核实。' : '本次要求尚未核实。');
    return lines.join('');
  }
  const { reportedItems, verifiedItems, unverifiedGaps, needsUserDecision } = verification;
  const checks = verifiedItems.flatMap(item => {
    const test = /^(测试|移动端测试|单元测试)通过（协议）· /.exec(item);
    if (test) return [test[1] + '通过'];
    if (item.startsWith('接口未改动（git diff · ')) return ['接口未改动（仅核对了当前工作区的接口文件）'];
    if (item.startsWith('git diff 变更文件 · ')) {
      const names = item.slice('git diff 变更文件 · '.length).split('、');
      const first = names[0]?.split('/').at(-1);
      if (first && /^[\w.\-]{1,48}$/u.test(first)) return ['当前工作区的 ' + first + (names.length > 1 ? ' 等文件' : '') + ' 有改动'];
    }
    return [];
  });
  const unresolved = new Set(unverifiedGaps.map(gapLabel));
  if (/接口|\bapi\b/iu.test(question) && !checks.some(item => item.startsWith('接口未改动'))) unresolved.add('接口是否保持不变');
  if (/手机|移动端|安卓|iOS|Android|mobile/iu.test(question) && !checks.includes('移动端测试通过')) unresolved.add('移动端');
  if (/真机/u.test(question)) unresolved.add('真机');
  const prose = reportedItems.join('\n');
  const report = cardLine(prose, '').replace(/[「」<>]/g, '');
  const caution = omittedCaution(prose, report);
  if (report) lines[0] = 'Codex 自报「' + report.replace(/。$/, '') + '」。';
  if (caution) lines.push('Codex 还提到「' + caution.replace(/。$/, '') + '」。');
  const failure = stepFailureNotice(verifiedItems);
  if (failure) lines.push(failure.text + '。');
  const facts = [...new Set(checks)].filter(item => !failure?.testedLater || item !== '测试通过');
  if (facts.length) lines.push('我核对了记录，' + facts.join('，') + '。');
  if (unresolved.delete('实际效果')) lines.push('实际效果还需验证。');
  if (unresolved.size) lines.push([...unresolved].map(item => item + '尚未核实。').join(''));
  if (verification.pendingFollowup) lines.push('正在补查执行证据。');
  else if (needsUserDecision.some(item => item !== '是否需要进一步验证')) lines.push('还有待决定的事项，详见完整报告。');
  return lines.join('\n');
}
