import type { IslandDeliveryCard as Delivery } from '../../electron/island-projector.ts';
import type { HomeTaskRef } from '../../storage/workspace-contract.ts';
import { TASK_STATUS_META } from '../components/ai-elements/task-status.ts';
import { ArrowRight } from 'reicon-react';
import { Button } from '../components/ui/button.tsx';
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
    <div className="home-task-ref flex min-w-0 flex-wrap items-center gap-2 border-l-2 border-[var(--accent-solid)]/60 pl-4 py-1" data-dispatch-id={item.dispatchId}>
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
export function receiptLabel({ receiptState, deliveryMode }: Receipt) {
  if (receiptState === 'unknown') return '投递未确认，Wick 不会自动重发';
  if (receiptState === 'queued') return '已排入下一轮，当前执行仍可能继续';
  if (receiptState === 'failed') return '执行未完成';
  if (deliveryMode === 'appended_current_turn') return '本轮已收到';
  if (deliveryMode === 'queued_next_turn') return '已进入下一轮';
  return { accepted: '已接收', running: '已开工', completed: '本轮已结束' }[receiptState];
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

export function RetryDispatch({ externalSessionId, dispatchId, receiptState, withContext }: Pick<ExternalDispatch,
  'externalSessionId' | 'dispatchId' | 'receiptState' | 'withContext'>) {
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  if (receiptState !== 'unknown' && receiptState !== 'failed') return null;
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

export function ExternalReceiptCard({ session, receipt, superseded }: {
  superseded?: boolean;
  session: Pick<ExternalSession, 'externalSessionId' | 'title' | 'lastKnownStatus' | 'followState'> & { projectPath?: string; canOpenNative?: boolean };
  receipt: Receipt & Partial<Pick<ExternalDispatch, 'userRawText' | 'dispatchId' | 'externalTurnId' | 'withContext'>>;
}) {
  const native = useNativeSession(session.externalSessionId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const { externalSessionId } = session;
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
    <div className="home-task-ref flex min-w-0 flex-wrap items-center gap-2 border-l-2 border-[var(--accent-solid)]/60 pl-4 py-1">
      <div className="min-w-0 flex-1 basis-52">
        <div className="truncate text-[14px] font-medium" title={session.title}>Codex · {session.title}</div>
        <div className="text-[12px] text-[var(--text-secondary)]" role="status">
          {session.followState === 'stopped' ? '已停止跟进' : statusLabels[session.lastKnownStatus]}
          {' · '}<span>{superseded ? '已另行重投' : receipt.receiptState === 'failed' && !receipt.externalTurnId ? '投递失败' : receiptLabel(receipt)}</span>
        </div>
        {session.projectPath && <div className="break-all text-[12px]">{session.projectPath}</div>}
        {receipt.userRawText && <p className="whitespace-pre-wrap break-all text-[14px]">{receipt.userRawText}</p>}
      </div>
      {session.canOpenNative && <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={() => void act(true)}>打开原会话</Button>}
      {session.followState === 'following' && receipt.dispatchId && !receipt.externalTurnId && !superseded &&
        <RetryDispatch key={String(receipt.withContext)} withContext={receipt.withContext} externalSessionId={externalSessionId} dispatchId={receipt.dispatchId} receiptState={receipt.receiptState} />}
      {session.followState === 'following' && (
        <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={() => void act(false)}>停止跟进</Button>
      )}
      {receipt.verification?.read && <div className="min-w-0 basis-full"><VerificationLines value={receipt.verification} /></div>}
      {error && <span role="alert">{error}</span>}
      {native.fallback}
    </div>
  );
}

type Evidence = NonNullable<Delivery['external']>;

function VerificationLines({ value }: { value: Evidence['verification'] }) {
  const sections = [
    ['Codex 自报', value.reportedItems], ['我核对了', value.verifiedItems], ['未核实', value.unverifiedGaps],
    ['尚未在本轮生效', value.pendingNextTurnSupplements], ['待决定', value.needsUserDecision],
  ] as const;
  return <div className="grid min-w-0 gap-1 break-words text-[14px]">
    {sections.map(([title, items]) => items.length > 0 && <p key={title}>{title} · {items.join('；')}</p>)}
  </div>;
}

export function ExternalBrief({ title, external, island }: { title: string; external: Evidence; island?: boolean }) {
  const { externalSessionId, turnId, verification } = external;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const native = useNativeSession(externalSessionId);
  async function act(open: boolean) {
    setPending(true);
    setError('');
    try {
      if (open && !await native.open()) return;
      await getDesktopApi().externalSessionsAck({ externalSessionId, turnId });
    } catch (caught) { setError(formatUiError(caught).message); }
    finally { setPending(false); }
  }
  return <div className="grid min-w-0 gap-2 py-2">
    {!island && <strong className="truncate text-[14px]">{title}</strong>}
    <VerificationLines value={verification} />
    {error && <span role="alert">{error}</span>}
    {native.fallback}
    <div className="flex gap-2">
      {external.canOpenNative && <Button type="button" size="xs" className={island ? 'island-button is-primary' : undefined}
        disabled={pending} onClick={() => void act(true)}>打开原会话</Button>}
      <Button type="button" size="xs" variant="ghost" className={island ? 'island-button' : undefined}
        disabled={pending} onClick={() => void act(false)}>已读</Button>
    </div>
  </div>;
}
