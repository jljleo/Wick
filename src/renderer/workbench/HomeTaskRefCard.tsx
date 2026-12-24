import { executionDetail, gapLabel, omittedCaution, stepFailureNotice } from '../../shared/brief.ts';
import type { IslandDeliveryCard as Delivery } from '../../electron/island-projector.ts';
import type { HomeTaskRef } from '../../storage/workspace-contract.ts';
import { TASK_STATUS_META } from '../components/ai-elements/task-status.ts';
import { AlertCircle, ArrowRight, Message, ShieldCheck } from 'reicon-react';
import { Button } from '../components/ui/button.tsx';
import { SafeMarkdown } from '../components/SafeMarkdown.tsx';
import { MaterialButton } from '../components/MaterialButton.tsx';
import { useState } from 'react';
import type { ExternalDispatch, ExternalSession, NativeResult } from '../../storage/external-session-contract.ts';
import { useCopyFeedback } from '../hooks/use-copy-feedback.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';

export type HomeTaskRefCardProps = {
  item: HomeTaskRef;
  onOpenTask: (taskId: string) => void;
  onPauseTask: (taskId: string) => void;
  onCancelTask: (taskId: string) => void;
  onReassignTask: (dispatchId: string) => void;
};

/** Persisted Home ↔ Task card shared by the workbench and the island drawer. */
export function HomeTaskRefCard({ item, onOpenTask, onPauseTask, onCancelTask, onReassignTask }: HomeTaskRefCardProps) {
  return (
    <div className="home-task-ref flex min-w-0 flex-wrap items-center gap-2 border-l border-[var(--border-strong)] pl-4 py-1" data-dispatch-id={item.dispatchId}>
      <div className="flex min-w-0 flex-1 basis-52 flex-col gap-2">
        {item.tasks.map(task => {
          const status = task.status === 'deleted'
            ? { label: '已删除', variant: 'idle' as const }
            : TASK_STATUS_META[task.status];
          const active = task.status === 'running';
          return (
            <div key={task.taskId} className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label={`打开任务 ${task.title}`}
                disabled={task.status === 'deleted'}
                onClick={() => { if (task.status !== 'deleted') onOpenTask(task.taskId); }}
                className="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-[14px] font-medium text-[var(--text-primary)] hover:underline"
              >
                {task.title}
              </button>
              {task.outcome !== 'accepted' && (
                <span className="text-[12px] text-[var(--text-secondary)]">
                  {task.outcome === 'failed' ? '当时未能启动' : '交办未确认'}
                </span>
              )}
              <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">{status.label}</span>
              {active && (
                <>
                  <Button type="button" variant="ghost" size="xs" onClick={() => onPauseTask(task.taskId)}>暂停</Button>
                  <Button type="button" variant="ghost" size="xs" onClick={() => onCancelTask(task.taskId)}>取消</Button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {item.canReassign && (
        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="xs" onClick={() => onReassignTask(item.dispatchId)}>
            改为新任务 <ArrowRight size={14} aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}

const statusLabels = {
  idle: '空闲', running: '执行中', waiting_external: '等待外部确认', completed: '已完成',
  failed: '执行失败', interrupted: '已中断', unreachable: '连接不可达',
};

type Receipt = Pick<ExternalDispatch, 'deliveryMode' | 'receiptState' | 'verification'>;
export function receiptLabel(
  { receiptState, deliveryMode, verification, checkingEvidence }: Receipt & { checkingEvidence?: true },
  session?: Pick<ExternalSession, 'followState' | 'lastKnownStatus'>,
) {
  if (receiptState === 'unknown') return '投递未确认，Wick 不会自动重发';
  if (receiptState === 'queued') return '已排入下一轮，当前执行仍可能继续';
  if (receiptState === 'failed') return '执行未完成';
  const checking = session
    ? session.followState === 'following' && session.lastKnownStatus === 'completed' && verification?.pendingFollowup
    : checkingEvidence;
  if (receiptState === 'completed' && checking) return '正在核对证据';
  if (deliveryMode === 'appended_current_turn') return '本轮已收到';
  if (deliveryMode === 'queued_next_turn') return '已进入下一轮';
  return { accepted: '已接收', running: '已开工', completed: '这次交办已结束' }[receiptState];
}

export function useNativeSession(externalSessionId: string) {
  const [result, setResult] = useState<NativeResult>();
  const feedback = useCopyFeedback();
  async function open() {
    setResult(undefined);
    feedback.reset();
    const next = await getDesktopApi().externalSessionsOpenNative({ externalSessionId });
    setResult(next);
    return next.target !== 'manual_command';
  }
  const fallback = result && (result.target !== 'manual_command' ? (
    <div className="min-w-0 basis-full text-[12px]" role="status">
      已请求在{result.target === 'desktop' ? ' Codex 桌面端' : '终端'}打开。
    </div>
  ) : (
    <div className="min-w-0 basis-full text-[12px]" role="status">
      {result.message}
      <code className="block select-text break-all">{result.command}</code>
      <Button type="button" variant="ghost" size="xs" onClick={() => void feedback.copy(result.command)}>
        {feedback.copied ? '已复制' : feedback.failed ? '复制失败，请重试' : '复制恢复命令'}
      </Button>
    </div>
  ));
  return { open, fallback };
}

export function RetryDispatch({ externalSessionId, dispatchId, receiptState, withContext, retryUnavailable }: Pick<ExternalDispatch,
  'externalSessionId' | 'dispatchId' | 'receiptState' | 'withContext' | 'retryUnavailable'>) {
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  if (retryUnavailable || (receiptState !== 'unknown' && receiptState !== 'failed')) return null;
  if (notice) return <span role="status">{notice}</span>;
  if (!confirm) return <Button variant="ghost" size="xs" onClick={() => setConfirm(true)}>重新投递</Button>;
  return <div className="flex basis-full flex-wrap items-center gap-2 text-[12px]">
    <p>{receiptState === 'unknown' && 'Codex 可能已收到，重投可能重复执行。'}{withContext ? '将一并重投原始现场，包括当时发送的截图或附件信息。' : '只能重投原话。如需截图或附件，请取消并重新附上后交办。'}</p>
    <p>首次交办没有可恢复的记录时，将在同一目录新建会话。</p>
    <Button size="xs" disabled={pending} onClick={async () => {
      setPending(true);
      setError('');
      try {
        const state = await getDesktopApi().externalSessionsRetry({ externalSessionId, dispatchId, receiptState, ...(withContext && { withContext }) });
        setNotice(state === 'unknown' ? '重投未确认，请勿重复发送' : state === 'failed' ? '重投失败' :
          state === 'queued' ? '已排入下一轮' : '重投已受理');
      } catch (caught) { setError(formatUiError(caught).message); }
      finally { setPending(false); }
    }}>{withContext ? '确认重投原始现场' : '仅重投原话'}</Button>
    <Button size="xs" variant="ghost" disabled={pending} onClick={() => setConfirm(false)}>取消</Button>
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function ExternalReceiptCard({ session, receipt, superseded, history = [] }: {
  history?: ExternalDispatch[];
  superseded?: boolean;
  session: Pick<ExternalSession, 'externalSessionId' | 'title' | 'lastKnownStatus' | 'followState'> & { projectPath?: string; canOpenNative?: boolean };
  receipt: Receipt & Partial<Pick<ExternalDispatch, 'userRawText' | 'dispatchId' | 'externalTurnId' | 'withContext' | 'retryUnavailable'>>;
}) {
  const native = useNativeSession(session.externalSessionId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const { externalSessionId } = session;
  const verification = receipt.verification ?? (receipt.externalTurnId
    ? history.find(item => item.externalTurnId === receipt.externalTurnId && item.verification)?.verification
    : undefined);
  const status = (item: typeof receipt, replaced?: boolean) => replaced ? '已另行重投'
    : item.receiptState === 'failed' && !item.externalTurnId ? '投递失败' : receiptLabel(item, session);
  const statuses = new Set([status({ ...receipt, verification }, superseded)]);
  for (const item of history) {
    if (!item.superseded && ['unknown', 'failed', 'queued'].includes(item.receiptState)) statuses.add(status(item));
  }
  async function act(open: boolean) {
    setPending(true);
    setError('');
    try {
      if (open) await native.open();
      else await getDesktopApi().externalSessionsSetFollow({ externalSessionId, followState: 'stopped' });
    } catch (caught) { setError(formatUiError(caught).message); }
    finally { setPending(false); }
  }
  return (
    <div className="home-task-ref flex min-w-0 flex-wrap items-center gap-2 border-l border-[var(--border-strong)] pl-4 py-1">
      <div className="min-w-0 flex-1 basis-52">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[14px] font-medium">{briefTitle(session.title, [receipt.userRawText, ...history.map(item => item.userRawText)])}</span>
          <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
            {session.followState === 'stopped' ? '已停止跟进' : '会话' + statusLabels[session.lastKnownStatus]}
          </span>
        </div>
        <div className="text-[12px] text-[var(--text-secondary)]" role="status">
          {[...statuses].join(' · ')}
        </div>
      </div>
      {session.canOpenNative && <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={() => void act(true)}>打开原会话</Button>}
      {session.followState === 'following' && receipt.dispatchId && !receipt.externalTurnId && !superseded &&
        <RetryDispatch key={String(receipt.withContext)} {...receipt} externalSessionId={externalSessionId} dispatchId={receipt.dispatchId} />}
      {session.followState === 'following' && (
        <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={() => void act(false)}>停止跟进</Button>
      )}
      {verification?.read && <div className="min-w-0 basis-full"><VerificationLines value={verification} /></div>}
      {(session.projectPath || receipt.userRawText || history.length > 0) && (
        <details className="min-w-0 basis-full wrap-anywhere text-[12px] text-[var(--text-secondary)]">
          <summary className="cursor-pointer">交办详情</summary>
          {session.projectPath && <p>{session.projectPath}</p>}
          {history.map(item => (
            <div key={item.dispatchId} className="my-2">
              <p className="whitespace-pre-wrap">{item.userRawText}</p>
              <span>{status(item, item.superseded)}</span>
              {session.followState === 'following' && !item.externalTurnId && !item.superseded &&
                <RetryDispatch key={String(item.withContext)} {...item} />}
              {item.verification?.read && item.verification !== verification && <VerificationLines value={item.verification} />}
            </div>
          ))}
          {receipt.userRawText && <p className="whitespace-pre-wrap">{receipt.userRawText}</p>}
        </details>
      )}
      {error && <span role="alert">{error}</span>}
      {native.fallback}
    </div>
  );
}

type Evidence = NonNullable<Delivery['external']>;

function shortLine(text: string) {
  const line = text.replace(/^\s*(?:#{1,6}|[-+*>]|\d+[.)、])\s+/, '').replace(/\*\*|__/g, '').trim();
  if (!line || line.length > 64 || executionDetail(line)) return '';
  if (/[\x60~*/\\|<>#$\[\]{}=]|退出码|命令记录|（协议）/.test(line)) return '';
  if (/\b(?:npm|pnpm|yarn|npx|git|node|bun|pytest|bash|zsh|curl|cd|ls|pwd|python3?|make|cargo|docker|echo|grep|cat)\b/i.test(line)) return '';
  return line;
}

function briefTitle(title: string, requests: (string | undefined)[]) {
  const parts = title.replace(/^Codex(?: \d+)? · /, '').split(' · ');
  return parts.map(shortLine).filter(part => part && !requests.includes(part)).join(' · ') || 'Codex';
}

function VerificationLines({ value, island }: { value: Evidence['verification']; island?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const report = value.reportedItems.join('\n\n').trim();
  const prose = report.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, '');
  const lead = prose.split(/[。\n]/)
    .map(shortLine).find(line => line && !/^(?:结论|摘要|结果|验证|总结)[：:]?$/.test(line) && !value.requirements.includes(line));
  const caution = omittedCaution(prose, lead ?? '');
  // 成功的测试记录也带原始命令，首屏只取核验器给出的结论。
  const isCommand = (item: string) => item.startsWith('命令记录') || item.includes(' · 退出码 ');
  const logs = value.verifiedItems.filter(isCommand);
  const facts = new Set<string>();
  for (const item of value.verifiedItems) {
    const fact = /^(?:(?:单元)?测试通过|接口未改动)(?=（|$)/.exec(item);
    if (fact) facts.add(fact[0]);
  }
  const gap = value.unverifiedGaps[0];
  const decision = value.needsUserDecision.find(item => item !== '是否需要进一步验证');
  const sections = [
    ['核验依据', value.verifiedItems.filter(item => !isCommand(item))],
    ['未核实', value.unverifiedGaps],
    ['下一轮补充', value.pendingNextTurnSupplements],
    ['待决定', value.needsUserDecision],
  ] as const;
  const lines = [
    [lead ? lead + '（Codex 自报）' : report && 'Codex 自报见完整报告', Message, 'report'],
    [caution && 'Codex 提醒 · ' + caution, AlertCircle, 'gap'],
    [[...facts].join('，'), ShieldCheck, 'verified'],
    [stepFailureNotice(value.verifiedItems)?.text, AlertCircle, 'gap'],
    [value.unverifiedGaps.length > 0 && '未核实 · ' + (gap ? gapLabel(gap) : '详见报告') +
      (value.unverifiedGaps.length > 1 ? ' 等 ' + value.unverifiedGaps.length + ' 项' : ''), AlertCircle, 'gap'],
    [value.pendingNextTurnSupplements.length > 0 && '补充已排到下一轮，本轮未生效', ArrowRight, 'queued'],
    [decision && '待决定 · ' + (shortLine(decision) || '详见报告'), AlertCircle, 'gap'],
  ] as const;
  return <div className={island ? 'island-brief-lines' : 'grid min-w-0 gap-1 wrap-anywhere text-[14px]'}>
    {lines.map(([text, Icon, tone], index) => text && (
      <p key={index} data-tone={tone} className={!island && tone === 'gap' ? 'text-[var(--status-amber)]' : undefined}>
        {island && <Icon size={15} aria-hidden="true" />}{text}
      </p>
    ))}
    {(report || logs.length > 0 || sections.some(([, items]) => items.length)) && (
      <details onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="cursor-pointer text-[var(--text-secondary)]">完整报告</summary>
        {expanded && <>
          {report && <SafeMarkdown content={report} />}
          {sections.map(([label, items]) => items.length > 0 && (
            <section key={label} className="my-2 whitespace-pre-wrap">
              <strong>{label}</strong>
              {items.map((item, index) => <p key={index}>{item}</p>)}
            </section>
          ))}
          {logs.length > 0 && <details>
            <summary className="cursor-pointer text-[var(--text-secondary)]">命令记录 · {logs.length} 条</summary>
            {logs.map((log, index) => <code className="block whitespace-pre-wrap select-text" key={index}>{log}</code>)}
          </details>}
        </>}
      </details>
    )}
  </div>;
}

export function ExternalBrief({ title, external, islandDispatchId }: {
  title: string; external: Evidence; islandDispatchId?: string;
}) {
  const island = islandDispatchId !== undefined;
  const { externalSessionId, turnId, verification } = external;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const native = useNativeSession(externalSessionId);
  async function act(open: boolean) {
    setPending(true);
    setError('');
    try {
      if (open && !await native.open()) return;
      if (!verification.read) await getDesktopApi().externalSessionsAck({ externalSessionId, turnId });
    } catch (caught) { setError(formatUiError(caught).message); }
    finally { setPending(false); }
  }
  return <div className={island ? 'island-external-brief' : 'grid min-w-0 gap-2 py-2'}>
    {!island && <strong className="truncate text-[14px]">{briefTitle(title, verification.requirements)}</strong>}
    <VerificationLines key={turnId} value={verification} island={island} />
    {error && <span role="alert">{error}</span>}
    {native.fallback}
    <div className={island ? 'island-brief-actions' : 'flex gap-2'}>
      {island && <MaterialButton source={{ kind: 'codex', externalSessionId, dispatchId: islandDispatchId }} />}
      {external.canOpenNative && <Button type="button" size="xs" className={island ? 'island-button is-primary' : undefined}
        disabled={pending} onClick={() => void act(true)}>打开原会话</Button>}
      {!verification.read && <Button type="button" size="xs" variant="ghost" className={island ? 'island-button' : undefined}
        disabled={pending} onClick={() => void act(false)}>{island ? '已读' : '标为已读'}</Button>}
    </div>
  </div>;
}
