import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, FileCheck2, Image, MessageSquare, PanelRightClose, Send, ShieldAlert } from 'lucide-react';
import type { TaskDetail, TaskSummary, WorkspaceSnapshot } from '../../../workspace-contract.ts';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { api } from '../../lib/api.ts';
import { useShell, type SendTransaction } from '../../stores/shell.ts';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.tsx';
import { Textarea } from '../../components/ui/textarea.tsx';
import { MessageList, ModelFailureRecovery, PendingForms } from './TaskDetailDialog.tsx';
import { taskMessageGate, taskMessageSubmission } from './task-message-gate.ts';
import { formatTime } from '../../lib/format.ts';

export function TaskSpaceConversation({ task, workspace, pane, overlay, visible, onPaneChange, onClose, onOpenDetails, onInspect }: {
  task: TaskSummary;
  workspace: WorkspaceSnapshot;
  pane: 'conversation' | 'pending' | 'results';
  overlay: boolean;
  visible: boolean;
  onPaneChange: (pane: 'conversation' | 'pending' | 'results') => void;
  onClose: () => void;
  onOpenDetails: (event: MouseEvent<HTMLButtonElement>) => void;
  onInspect: (opener: HTMLElement | null) => void;
}) {
  const queryClient = useQueryClient();
  const confirmExecution = useConfirmExecution();
  const { shouldSend } = useUiSettings();
  const drafts = useShell(state => state.drafts);
  const sendTransactions = useShell(state => state.sendTransactions);
  const sendOperations = useShell(state => state.sendOperations);
  const setDraft = useShell(state => state.setDraft);
  const clearDraftIfUnchanged = useShell(state => state.clearDraftIfUnchanged);
  const beginSend = useShell(state => state.beginSend);
  const beginSendOperation = useShell(state => state.beginSendOperation);
  const endSendOperation = useShell(state => state.endSendOperation);
  const updateSend = useShell(state => state.updateSend);
  const clearSend = useShell(state => state.clearSend);
  const [target, setTarget] = useState('');
  const [sending, setSending] = useState(false);
  const [checkingSend, setCheckingSend] = useState(false);
  const [freshTaskId, setFreshTaskId] = useState<string | null>(null);
  const sendingLock = useRef(false);
  const mounted = useRef(true);
  const detailGeneration = useRef(0);
  const [error, setError] = useState('');
  const [showPending, setShowPending] = useState(true);
  const detail = useQuery({
    queryKey: ['task', task.id],
    queryFn: () => api.getTask({ taskId: task.id }),
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
    retry: false,
  });

  useEffect(() => {
    setTarget('');
    setError('');
    setShowPending(true);
  }, [task.id]);

  useEffect(() => {
    const generation = ++detailGeneration.current;
    mounted.current = true;
    setFreshTaskId(null);
    const unsubscribe = queryClient.getQueryCache().subscribe(event => {
      if (event.type === 'updated' && event.action.type === 'success' && !event.action.manual
        && event.query.queryKey[0] === 'task' && event.query.queryKey[1] === task.id) {
        acceptFreshDetail(queryClient.getQueryData<TaskDetail>(['task', task.id]), generation);
      }
    });
    void refreshDetail(generation).catch(() => {});
    return () => {
      unsubscribe();
      mounted.current = false;
      detailGeneration.current++;
    };
  }, [task.id]);

  const participants = task.participants;
  const primaryId = participants.some(agent => agent.sessionId === task.primarySessionId) ? task.primarySessionId : participants[0]?.sessionId ?? '';
  const targetId = participants.some(agent => agent.sessionId === target) ? target : primaryId;
  const targetName = participants.find(agent => agent.sessionId === targetId)?.name ?? 'Agent';
  const draftKey = `${task.id}/${targetId}`;
  const draft = drafts[draftKey] ?? '';
  const transaction = sendTransactions[draftKey];
  const operation = transaction ? sendOperations[transaction.requestId] : undefined;
  const gate = taskMessageGate(task, targetId, workspace.busy);
  const recoveryTask = detail.data?.task ?? task;
  const outcomeRunId = recoveryTask.browserOutcomeUncertain ? recoveryTask.latestRun?.id ?? null : null;
  const browserUncertain = recoveryTask.browserOutcomeUncertain;
  const browserUncertainBlocked = browserUncertain && recoveryTask.browserOutcomeReviewedRunId !== outcomeRunId;
  const fresh = freshTaskId === task.id;
  const canSend = gate.allowed && fresh && !!detail.data && !detail.isError && !sending && !transaction
    && !browserUncertainBlocked && !!draft.trim();
  const isCurrent = () => mounted.current
    && useShell.getState().page === 'taskspace'
    && useShell.getState().taskSpaceId === task.id;

  function acceptFreshDetail(result: TaskDetail | undefined, generation: number) {
    if (mounted.current
      && generation === detailGeneration.current
      && isCurrent()
      && result?.task.id === task.id) setFreshTaskId(task.id);
  }

  async function refreshDetail(generation = detailGeneration.current) {
    const result = await detail.refetch({ cancelRefetch: true });
    if (!result.isError) acceptFreshDetail(result.data, generation);
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['task', task.id] }),
      queryClient.invalidateQueries({ queryKey: ['workspace'] }),
    ]);
  }

  async function reviewBrowserOutcome() {
    const reviewed = await api.reviewBrowserOutcome({ taskId: task.id });
    queryClient.setQueryData<TaskDetail>(['task', task.id], current =>
      current ? { ...current, task: reviewed } : current);
    queryClient.setQueryData<WorkspaceSnapshot>(['workspace'], current => current
      ? { ...current, tasks: current.tasks.map(item => item.id === reviewed.id ? reviewed : item) }
      : current);
  }

  async function reconcileSend(check: SendTransaction) {
    return taskMessageSubmission(check);
  }

  async function settleSend(check: SendTransaction, source: 'send' | 'check', cause?: unknown, draftRevision?: number) {
    const outcome = await reconcileSend(check);
    const failure = cause instanceof Error ? `：${cause.message}` : '';
    if (outcome === 'applied') {
      if (!clearSend(check.draftKey, check.requestId)) {
        if (isCurrent()) setError('消息已确认提交，但本地发送事务无法清除。请保持当前窗口并稍后核对。');
        return;
      }
      if (draftRevision !== undefined) clearDraftIfUnchanged(check.draftKey, check.originalDraft, draftRevision);
      if (isCurrent()) setError(cause ? '发送响应丢失；任务记录已确认消息提交成功。' : source === 'check' ? '任务记录已确认消息提交成功。' : '');
      void refresh().catch(() => {});
      return;
    }
    if (outcome === 'not-applied' && (cause || source === 'check')) {
      if (!clearSend(check.draftKey, check.requestId)) {
        if (isCurrent()) setError('任务记录未发现本次消息，但本地发送事务无法清除。请保持当前窗口并稍后核对。');
        return;
      }
      if (isCurrent()) setError(`任务记录未发现本次消息，发送未生效${failure}；可再次发送。`);
      return;
    }
    const message = outcome === 'not-applied'
      ? `宿主返回成功，但任务记录未发现本次消息，不能确认结果${failure}`
      : outcome === 'ambiguous'
        ? `发送结果未确认：任务记录中的证据与本次请求不一致${failure}`
        : `发送结果未确认，请稍后再次核对${failure}`;
    const persisted = updateSend(check.draftKey, check.requestId, { phase: 'uncertain', error: message });
    if (isCurrent()) setError(persisted ? message : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
  }

  async function checkUncertainSend() {
    if (!transaction || checkingSend || sending || !beginSendOperation(transaction.requestId, 'checking')) return;
    const check = transaction;
    setCheckingSend(true);
    try {
      await settleSend(check, 'check', undefined, useShell.getState().draftRevisions[check.draftKey] ?? 0);
    } finally {
      endSendOperation(check.requestId);
      if (mounted.current) setCheckingSend(false);
    }
  }

  async function send() {
    if (!canSend || transaction || sendingLock.current) return;
    const submitted = draft.trim();
    const originalDraft = draft;
    const taskId = task.id;
    const sessionId = targetId;
    const check = {
      taskId,
      draftKey,
      text: submitted,
      messageBaseline: detail.data?.messageCursor ?? 0,
    };
    let next: SendTransaction | null = null;
    try {
      if (!await confirmExecution()) return;
      if (!isCurrent()) return;
      const latestWorkspace = queryClient.getQueryData<WorkspaceSnapshot>(['workspace']) ?? workspace;
      const latestTask = latestWorkspace.tasks.find(item => item.id === taskId);
      const latestGate = taskMessageGate(latestTask, sessionId, latestWorkspace.busy);
      if (!latestGate.allowed) {
        setError(latestGate.reason);
        return;
      }
      next = {
        ...check,
        kind: 'message',
        requestId: crypto.randomUUID(),
        sessionId,
        originalDraft,
        phase: 'sending' as const,
        error: '',
      };
      if (!beginSend(next)) {
        if (isCurrent()) setError('无法保存发送事务，本次消息未发送。');
        return;
      }
      beginSendOperation(next.requestId, 'sending');
      sendingLock.current = true;
      setSending(true);
      setError('');
      const draftRevision = useShell.getState().draftRevisions[draftKey] ?? 0;
      try {
        await api.sendTaskMessage({ taskId, sessionId, text: submitted, requestId: next.requestId });
        await settleSend(next, 'send', undefined, draftRevision);
      } catch (cause) {
        await settleSend(next, 'send', cause, draftRevision);
      }
    } catch (cause) {
      if (!next) {
        if (isCurrent()) setError(cause instanceof Error ? cause.message : '发送失败。');
      }
    } finally {
      if (next) endSendOperation(next.requestId);
      sendingLock.current = false;
      if (mounted.current) setSending(false);
    }
  }

  return (
    <aside id="task-space-conversation" className="task-space__sidebar" aria-label="任务交互"
      role={overlay && visible ? 'dialog' : undefined} aria-modal={overlay && visible || undefined} data-pane={pane}>
      <div className="task-space__sidebar-title">
        <h2>任务控制与对话</h2>
        <Button type="button" variant="ghost" size="icon" className="task-space__sidebar-close" aria-label="收起任务对话" onClick={onClose}>
          <PanelRightClose size={15} aria-hidden="true"/>
        </Button>
      </div>
      <ModelFailureRecovery task={recoveryTask} draftKey={draftKey} composerId="task-space-message"
        browserOutcomeUnknown={browserUncertain} browserOutcomeReviewed={recoveryTask.browserOutcomeReviewedRunId === outcomeRunId}
        onInspect={onInspect} onReviewOutcome={reviewBrowserOutcome} />
      <Tabs value={pane} onValueChange={value => {
        if (value === 'conversation' || value === 'pending' || value === 'results') onPaneChange(value);
      }} className="task-space__context-layout">
        <TabsList className="task-space__context-tabs" aria-label="任务右侧视图">
          <TabsTrigger value="conversation">对话</TabsTrigger>
          <TabsTrigger value="pending">待办{task.pending.length ? ` · ${task.pending.length}` : ''}</TabsTrigger>
          <TabsTrigger value="results">成果</TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="task-space__context-content">
          {task.pending.length ? (
            <section className="task-space__pending-section" aria-label="任务待办">
              <button type="button" className="task-space__pending-toggle" aria-expanded={showPending} onClick={() => setShowPending(value => !value)}>
                <ShieldAlert size={17} aria-hidden="true" /> {task.pending.length} 项需要你处理 · {showPending ? '收起' : '展开'}
              </button>
              {showPending ? task.archivedAt
                ? <div className="task-space__quiet">请先取消归档，再处理待办。</div>
                : <div className="task-space__inline-pending"><PendingForms task={task} taskId={task.id} blocked={browserUncertainBlocked} onDone={refresh} onLater={() => onPaneChange('conversation')} /></div> : null}
            </section>
          ) : <div className="task-space__quiet"><ClipboardList size={15} aria-hidden="true" /> 暂无待处理请求</div>}
        </TabsContent>
        <TabsContent value="conversation" className="task-space__context-content">
          {detail.isError ? <div className="task-space__conversation-error" role="alert">
            任务消息暂时无法读取{detail.data && detail.dataUpdatedAt ? `；显示上次成功读取（${formatTime(new Date(detail.dataUpdatedAt).toISOString())}）的内容` : ''}。
            <button type="button" onClick={() => void refreshDetail()}>重试</button>
          </div> : null}
          <div className="task-space__conversation-history">
            {detail.isPending && !detail.data ? <p role="status">正在读取任务消息…</p> : <>
              {!detail.isError || detail.data
                ? <MessageList id="task-space-messages" messages={detail.data?.messages ?? []} active={pane === 'conversation' && visible} />
                : null}
            </>}
          </div>
        </TabsContent>
        <TabsContent value="results" className="task-space__context-content">
          <div className="task-space__results">
            {detail.isPending && !detail.data ? <p role="status">正在读取任务成果…</p> : <>
              {detail.isError ? <p role="alert">暂时无法更新成果{detail.data && detail.dataUpdatedAt ? `；显示上次成功读取（${formatTime(new Date(detail.dataUpdatedAt).toISOString())}）的内容` : ''}。<button type="button" className="text-button" onClick={() => void refreshDetail()}>重试</button></p> : null}
              {detail.data ? <>
                {detail.data.runs.filter(run => run.status === 'succeeded' && run.result).map(run => <article className="task-space__result-item" key={run.id}>
                  <h3><FileCheck2 size={14} aria-hidden="true"/> 已确认成果</h3>
                  <p>{run.result}</p><small>{formatTime(run.finishedAt ?? run.startedAt)}</small>
                </article>)}
                {detail.data.messages.filter(message => message.role === 'assistant').slice(-2).reverse().map(message => <article className="task-space__result-item" key={message.id}>
                  <h3><MessageSquare size={14} aria-hidden="true"/> {message.agentName} · 最新回复</h3>
                  <p>{message.text}</p><small>过程记录 · {formatTime(message.at)}</small>
                </article>)}
                {detail.data.events.filter(event => event.browser?.screenshots.length).map(event => <article className="task-space__result-item" key={event.id}>
                  <h3><Image size={14} aria-hidden="true"/> 静态证据</h3>
                  <p>{event.text}</p><small>{event.browser!.screenshots.length} 张已登记截图 · {formatTime(event.at)}</small>
                </article>)}
                {!detail.data.runs.some(run => run.status === 'succeeded' && run.result) && !detail.data.messages.some(message => message.role === 'assistant') && !detail.data.events.some(event => event.browser?.screenshots.length)
                  ? <div className="task-space__quiet"><FileCheck2 size={18} aria-hidden="true"/> 暂无已确认成果或静态证据</div> : null}
              </> : null}
            </>}
            <Button type="button" variant="secondary" size="sm" className="task-space__details" aria-label="完整记录与成果" onClick={onOpenDetails}>查看完整工作记录与静态截图</Button>
          </div>
        </TabsContent>
      </Tabs>
      <form className="task-space__compose" aria-label="任务空间消息输入" onSubmit={event => { event.preventDefault(); void send(); }}>
        <div className="task-space__compose-recipient"><label htmlFor="task-space-target">发送给</label>
          <Select value={targetId} onValueChange={setTarget}>
            <SelectTrigger id="task-space-target" className="task-space__target-select" aria-label="发送给"><SelectValue /></SelectTrigger>
            <SelectContent>
              {participants.map(agent => <SelectItem key={agent.sessionId} value={agent.sessionId}>{agent.name}{agent.sessionId === task.primarySessionId ? '（默认）' : ''}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Textarea id="task-space-message" rows={3} maxLength={20000} aria-label="当前任务消息" placeholder={`向 ${targetName} 发送要求、补充问题或调整计划…`} value={draft}
          onChange={event => setDraft(draftKey, event.target.value)}
          onKeyDown={event => { if (shouldSend(event)) { event.preventDefault(); void send(); } }} />
        <div className="task-space__compose-footer">
          <span role="status">{error || transaction?.error || (operation === 'checking' ? '正在核对发送结果…' : operation === 'sending' ? '正在发送，等待任务记录确认' : transaction ? '发送结果未确认，请先核对任务记录' : '') || (detail.isError ? '读取失败，暂不可发送' : '') || (browserUncertainBlocked ? '浏览器动作结果待核对；先查看工作记录与截图，确认后才能继续' : '') || (!fresh ? '任务记录读取中，暂不可发送' : '') || gate.reason}</span>
          {transaction && !sending && !operation ? <Button type="button" variant="secondary" size="sm" disabled={checkingSend} onClick={() => void checkUncertainSend()}>{checkingSend ? '核对中…' : '核对发送结果'}</Button> : null}
          <Button type="submit" disabled={!canSend}><Send size={14} aria-hidden="true" /> {sending || operation === 'sending' || transaction?.phase === 'sending' ? '发送中…' : '发送'}</Button>
        </div>
      </form>
    </aside>
  );
}
