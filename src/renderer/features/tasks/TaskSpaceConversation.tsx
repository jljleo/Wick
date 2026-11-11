import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, FileCheck2, Image, MessageSquare, PanelRightClose, Send, ShieldAlert } from 'lucide-react';
import type { TaskSummary, WorkspaceSnapshot } from '../../../workspace-contract.ts';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { api } from '../../lib/api.ts';
import { useShell } from '../../stores/shell.ts';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.tsx';
import { Textarea } from '../../components/ui/textarea.tsx';
import { MessageList, PendingForms } from './TaskDetailDialog.tsx';
import { taskMessageGate } from './task-message-gate.ts';
import { formatTime } from '../../lib/format.ts';

export function TaskSpaceConversation({ task, workspace, pane, onPaneChange, onClose, onOpenDetails }: {
  task: TaskSummary;
  workspace: WorkspaceSnapshot;
  pane: 'conversation' | 'pending' | 'results';
  onPaneChange: (pane: 'conversation' | 'pending' | 'results') => void;
  onClose: () => void;
  onOpenDetails: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const queryClient = useQueryClient();
  const confirmExecution = useConfirmExecution();
  const { shouldSend } = useUiSettings();
  const drafts = useShell(state => state.drafts);
  const setDraft = useShell(state => state.setDraft);
  const [target, setTarget] = useState('');
  const [sending, setSending] = useState(false);
  const sendingLock = useRef(false);
  const [error, setError] = useState('');
  const [showPending, setShowPending] = useState(true);
  const detail = useQuery({
    queryKey: ['task', task.id],
    queryFn: () => api.getTask({ taskId: task.id }),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
    retry: false,
  });

  useEffect(() => {
    setTarget('');
    setError('');
    setShowPending(true);
  }, [task.id]);

  const participants = task.participants;
  const primaryId = participants.some(agent => agent.sessionId === task.primarySessionId) ? task.primarySessionId : participants[0]?.sessionId ?? '';
  const targetId = participants.some(agent => agent.sessionId === target) ? target : primaryId;
  const targetName = participants.find(agent => agent.sessionId === targetId)?.name ?? 'Agent';
  const draftKey = `${task.id}/${targetId}`;
  const draft = drafts[draftKey] ?? '';
  const archived = new Set(workspace.agents.filter(agent => agent.archived).map(agent => agent.id));
  const gate = taskMessageGate(task, targetId, archived, workspace.busy);
  const canSend = gate.allowed && !!detail.data && !detail.isError && !sending && !!draft.trim();

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['task', task.id] }),
      queryClient.invalidateQueries({ queryKey: ['workspace'] }),
    ]);
  }

  async function send() {
    if (!canSend || sendingLock.current) return;
    const submitted = draft.trim();
    const originalDraft = draft;
    const taskId = task.id;
    const sessionId = targetId;
    sendingLock.current = true;
    setSending(true);
    setError('');
    try {
      if (!await confirmExecution()) return;
      if (useShell.getState().taskSpaceId !== taskId || useShell.getState().page !== 'taskspace') return;
      const latestWorkspace = queryClient.getQueryData<WorkspaceSnapshot>(['workspace']) ?? workspace;
      const latestTask = latestWorkspace.tasks.find(item => item.id === taskId);
      const latestArchived = new Set(latestWorkspace.agents.filter(item => item.archived).map(item => item.id));
      const latestGate = taskMessageGate(latestTask, sessionId, latestArchived, latestWorkspace.busy);
      if (!latestGate.allowed) {
        setError(latestGate.reason);
        return;
      }
      await api.sendTaskMessage({ taskId, sessionId, text: submitted });
      if (useShell.getState().drafts[draftKey] === originalDraft) setDraft(draftKey, '');
      await refresh();
    } catch (cause) {
      if (useShell.getState().taskSpaceId === taskId) setError(`发送结果未确认，请核对任务记录后再决定是否重发：${cause instanceof Error ? cause.message : '未知错误'}`);
    } finally {
      sendingLock.current = false;
      setSending(false);
    }
  }

  return (
    <aside id="task-space-conversation" className="task-space__sidebar" aria-label="任务交互">
      <div className="task-space__sidebar-title">
        <h2>任务控制与对话</h2>
        <Button type="button" variant="ghost" size="icon" className="task-space__sidebar-close" aria-label="收起任务对话" onClick={onClose}>
          <PanelRightClose size={15} aria-hidden="true"/>
        </Button>
      </div>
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
              {showPending ? <div className="task-space__inline-pending"><PendingForms task={task} taskId={task.id} onDone={refresh} onLater={() => onPaneChange('conversation')} /></div> : null}
            </section>
          ) : <div className="task-space__quiet"><ClipboardList size={15} aria-hidden="true" /> 暂无待处理请求</div>}
        </TabsContent>
        <TabsContent value="conversation" className="task-space__context-content">
          <div className="task-space__conversation-history">
            {detail.isPending ? <p role="status">正在读取任务消息…</p> :
              detail.isError ? <div role="alert">任务消息暂时无法读取。<button type="button" onClick={() => void detail.refetch()}>重试</button></div> :
              <MessageList id="task-space-messages" messages={detail.data?.messages ?? []} />}
          </div>
        </TabsContent>
        <TabsContent value="results" className="task-space__context-content">
          <div className="task-space__results">
            {detail.isPending ? <p role="status">正在读取任务成果…</p> : detail.isError ? <p role="alert">暂时无法读取成果，请稍后重试。</p> : <>
              {detail.data?.runs.filter(run => run.status === 'succeeded' && run.result).map(run => <article className="task-space__result-item" key={run.id}>
                <h3><FileCheck2 size={14} aria-hidden="true"/> 已确认成果</h3>
                <p>{run.result}</p><small>{formatTime(run.finishedAt ?? run.startedAt)}</small>
              </article>)}
              {detail.data?.messages.filter(message => message.role === 'assistant').slice(-2).reverse().map(message => <article className="task-space__result-item" key={message.id}>
                <h3><MessageSquare size={14} aria-hidden="true"/> {message.agentName} · 最新回复</h3>
                <p>{message.text}</p><small>过程记录 · {formatTime(message.at)}</small>
              </article>)}
              {detail.data?.events.filter(event => event.browser?.screenshots.length).map(event => <article className="task-space__result-item" key={event.id}>
                <h3><Image size={14} aria-hidden="true"/> 静态证据</h3>
                <p>{event.text}</p><small>{event.browser!.screenshots.length} 张已登记截图 · {formatTime(event.at)}</small>
              </article>)}
              {!detail.data?.runs.some(run => run.status === 'succeeded' && run.result) && !detail.data.messages.some(message => message.role === 'assistant') && !detail.data.events.some(event => event.browser?.screenshots.length)
                ? <div className="task-space__quiet"><FileCheck2 size={18} aria-hidden="true"/> 暂无已确认成果或静态证据</div> : null}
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
              {participants.map(agent => <SelectItem key={agent.sessionId} value={agent.sessionId}>{agent.name}{agent.sessionId === task.primarySessionId ? '（默认）' : ''}{archived.has(agent.definitionId) ? '（已停用）' : ''}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Textarea id="task-space-message" rows={3} maxLength={20000} aria-label="当前任务消息" placeholder={`向 ${targetName} 发送要求、补充问题或调整计划…`} value={draft}
          onChange={event => setDraft(draftKey, event.target.value)}
          onKeyDown={event => { if (shouldSend(event)) { event.preventDefault(); void send(); } }} />
        <div className="task-space__compose-footer">
          <span role="status">{error || gate.reason || (detail.isError ? '读取失败，暂不可发送' : '')}</span>
          <Button type="submit" disabled={!canSend}><Send size={14} aria-hidden="true" /> {sending ? '发送中…' : '发送'}</Button>
        </div>
      </form>
    </aside>
  );
}
