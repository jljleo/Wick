import { createContext, useContext, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowRight, ArrowUpRight, Bot, ChevronLeft, ChevronRight, Columns2, Globe2, GripVertical, Layers3, LayoutGrid, Maximize2, MessageSquare, PanelRight, Plus, ShieldAlert, Sparkles } from 'lucide-react';
import { DockviewReact, themeLight } from 'dockview-react';
import type { DockviewReadyEvent, IDockviewPanelProps } from 'dockview-react';
import type { FunctionComponent } from 'react';
import type { ParticipantView, TaskDetail, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select.tsx';
import { api } from '../lib/api.ts';
import { TaskSpaceConversation } from '../features/tasks/TaskSpaceConversation.tsx';
import { AgentEvidencePreview, type RegisteredShot } from '../features/tasks/AgentEvidencePreview.tsx';
import { participantStatusLabels, taskStatusLabels, formatTime, roleLabels } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';
import { MessageList } from '../features/tasks/TaskDetailDialog.tsx';
import 'dockview-react/dist/styles/dockview.css';

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    if (!window.matchMedia) return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function storedOrder(taskId: string): string[] {
  try {
    const raw = localStorage.getItem(`codelead-card-order-v1:${taskId}`);
    const value: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : [];
  } catch { return []; }
}

function storedWideIds(taskId: string): string[] {
  try {
    const raw = localStorage.getItem(`codelead-card-wide-v1:${taskId}`);
    const value: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : [];
  } catch { return []; }
}

function sortedParticipants(participants: ParticipantView[], order: string[]) {
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...participants].sort((a, b) => (positions.get(a.sessionId) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.sessionId) ?? Number.MAX_SAFE_INTEGER));
}

const FocusContext = createContext<{ taskId: string; data: TaskDetail | undefined; participant: ParticipantView } | null>(null);
function BrowserPanel() {
  const context = useContext(FocusContext);
  if (!context) return null;
  const { taskId, data, participant } = context;
  const browser = participant.toolIds.includes('browser');
  const event = [...(data?.events ?? [])].reverse().find(item =>
    item.agentId === participant.sessionId && (item.browser?.screenshots.length ?? 0) > 0);
  const path = event?.browser?.screenshots.at(-1);
  const shot = path && event ? { eventId: event.id, path, at: event.at } : undefined;
  return <div className="task-space__focus-panel task-space__focus-browser" aria-label="Agent 浏览器观察">
    <div className="task-space__address"><Globe2 size={13} aria-hidden="true"/><span>{browser ? 'Browser 工具 · 静态证据与实时能力状态' : 'Pi Session · 任务会话'}</span></div>
    <AgentEvidencePreview taskId={taskId} sessionId={participant.sessionId} browser={browser} shot={shot} />
  </div>;
}
function TracePanel() {
  const context = useContext(FocusContext);
  const events = (context?.data?.events ?? []).filter(event => event.agentId === context?.participant.sessionId);
  return <section className="task-space__focus-panel" aria-label="Agent 事件"><h3>执行事件 · {events.length}</h3>
    {events.length ? <ol className="task-space__event-list">{events.slice(-30).map((event, index) => <li key={index}><small>{formatTime(event.at)} · {event.kind}</small><p>{event.text}</p></li>)}</ol> : <p className="task-space__muted">尚无该 Agent 的结构化执行事件</p>}
  </section>;
}
function ChatPanel() {
  const context = useContext(FocusContext);
  if (!context) return null;
  const messages = (context.data?.messages ?? []).filter(message => message.sessionId === context.participant.sessionId);
  return <section className="task-space__focus-panel" aria-label="Agent 对话"><h3>Agent 对话</h3>
    <MessageList id="task-space-focus-messages" messages={messages} />
  </section>;
}
function InspectorPanel() {
  const context = useContext(FocusContext);
  if (!context) return null;
  const agent = context.participant;
  return <section className="task-space__focus-panel" aria-label="Agent Inspector"><h3>Agent 信息</h3>
    <dl className="task-space__inspector">
      <dt>Agent</dt><dd>{agent.name}</dd>
      <dt>状态</dt><dd>{participantStatusLabels[agent.status]}</dd>
      <dt>模型</dt><dd>{agent.model.provider} / {agent.model.model}</dd>
      <dt>工具</dt><dd>{agent.toolIds.length ? agent.toolIds.join('、') : '无'}</dd>
      <dt>会话 ID</dt><dd title={agent.sessionId}>{agent.sessionId}</dd>
    </dl>
  </section>;
}
const panels: Record<string, FunctionComponent<IDockviewPanelProps>> = { browser: BrowserPanel, trace: TracePanel, chat: ChatPanel, inspector: InspectorPanel };

function onFocusReady(event: DockviewReadyEvent) {
  const add = (options: Parameters<typeof event.api.addPanel>[0]) => {
    if (!event.api.getPanel(options.id)) event.api.addPanel(options);
  };
  add({ id: 'browser', component: 'browser', title: 'Browser' });
  add({ id: 'trace', component: 'trace', title: '工具与日志', position: { referencePanel: 'browser', direction: 'right' } });
  add({ id: 'chat', component: 'chat', title: 'Agent 对话', inactive: true, position: { referencePanel: 'trace', direction: 'within' } });
  add({ id: 'inspector', component: 'inspector', title: '会话信息', inactive: true, position: { referencePanel: 'trace', direction: 'within' } });
  const browser = event.api.getPanel('browser');
  const trace = event.api.getPanel('trace');
  if (browser && trace) {
    if (window.innerWidth <= 550) {
      trace.group.api.moveTo({ position: 'bottom' });
      browser.group.api.setSize({ height: Math.round(event.api.height * 0.55) });
      trace.group.api.setSize({ height: Math.round(event.api.height * 0.45) });
    } else {
      browser.group.api.setSize({ width: Math.round(event.api.width * 0.608) });
      trace.group.api.setSize({ width: Math.round(event.api.width * 0.392) });
    }
  }
}

function AgentFocus({ taskId, participant, onClose, onTaskDetail }: { taskId: string; participant: ParticipantView; onClose: () => void; onTaskDetail: () => void }) {
  const detail = useQuery({ queryKey: ['task', taskId], queryFn: () => api.getTask({ taskId }), enabled: !!participant.sessionId, refetchInterval: 1500 });
  const context = useMemo(() => ({ taskId, data: detail.data, participant }), [taskId, detail.data, participant]);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent id="task-focus-dialog" aria-describedby="task-focus-description">
      <DialogHeader className="task-space__focus-heading"><span className="task-space__agent-symbol" aria-hidden="true">{participant.toolIds.includes('browser') ? <Globe2 size={16}/> : <Bot size={16}/>}</span><div><DialogTitle>{participant.name}</DialogTitle><DialogDescription id="task-focus-description">{participant.toolIds.includes('browser') ? 'Browser Agent' : roleLabels[participant.role]} · 任务空间</DialogDescription></div><Badge variant="outline" className={`task-space__agent-state ${participantTone(participant.status)}`}>{participantStatusLabels[participant.status]}</Badge></DialogHeader>
      <div className="task-space__focus">
        <div className="task-space__focus-dock"><FocusContext.Provider value={context}><DockviewReact key={participant.sessionId} components={panels} theme={themeLight} onReady={onFocusReady} className="task-space__dockview" /></FocusContext.Provider></div>
        <div className="task-space__focus-toolbar"><span>静态证据与执行记录</span><button type="button" onClick={onTaskDetail}>任务对话与审批 <ArrowUpRight size={13} aria-hidden="true"/></button></div>
      </div>
    </DialogContent>
  </Dialog>;
}

type ContextPane = 'conversation' | 'pending' | 'results';

function taskTone(status: WorkspaceSnapshot['tasks'][number]['status']) {
  if (status === 'running') return 'running';
  if (status === 'waiting') return 'waiting';
  if (status === 'paused') return 'paused';
  if (status === 'succeeded') return 'completed';
  if (status === 'failed' || status === 'interrupted') return 'failed';
  return 'neutral';
}

function participantTone(status: ParticipantView['status']) {
  if (status === 'running') return 'running';
  if (status === 'starting' || status === 'stopping') return 'waiting';
  if (status === 'failed' || status === 'interrupted') return 'failed';
  return 'completed';
}

function AddAgentDialog({ open, onOpenChange, task, workspace }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: WorkspaceSnapshot['tasks'][number];
  workspace: WorkspaceSnapshot;
}) {
  const queryClient = useQueryClient();
  const notify = useShell(state => state.notify);
  const [definitionId, setDefinitionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const available = workspace.agents.filter(agent =>
    !agent.archived && !task.participants.some(participant => participant.definitionId === agent.id));
  const availableKey = available.map(agent => agent.id).join('|');

  useEffect(() => {
    if (!open) return;
    setError('');
    setDefinitionId(current => available.some(agent => agent.id === current) ? current : available[0]?.id ?? '');
  }, [availableKey, open]);

  async function add() {
    const definition = available.find(agent => agent.id === definitionId);
    if (!definition || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.addTaskAgent({ taskId: task.id, definitionId: definition.id });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace'] }),
        queryClient.invalidateQueries({ queryKey: ['task', task.id] }),
      ]);
      onOpenChange(false);
      notify(`已将「${definition.name}」加入当前任务`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '添加 Agent 失败。');
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent id="add-agent-dialog" aria-describedby="add-agent-description">
      <DialogHeader>
        <DialogTitle>添加 Agent</DialogTitle>
        <DialogDescription id="add-agent-description">从现有 Agent 模板中加入当前任务；不会启动新的模型执行。</DialogDescription>
      </DialogHeader>
      <div className="task-space__add-agent">
        {available.length ? <>
          <label htmlFor="task-add-agent">选择 Agent</label>
          <Select value={definitionId} onValueChange={setDefinitionId}>
            <SelectTrigger id="task-add-agent" aria-label="选择 Agent">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {available.map(agent => <SelectItem value={agent.id} key={agent.id}>{agent.name} · {roleLabels[agent.role]}</SelectItem>)}
            </SelectContent>
          </Select>
          <p>{available.find(agent => agent.id === definitionId)?.instructions || '该模板没有额外说明。'}</p>
        </> : <p className="task-space__quiet">没有可继续加入的活动模板。已停用或已加入当前任务的模板不会重复创建。</p>}
        {error ? <p role="alert" className="task-space__inline-error">{error}</p> : null}
        <div className="dialog-actions">
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button disabled={!available.length || !definitionId || busy} onClick={() => void add()}>
            {busy ? '添加中…' : '添加 Agent'}
          </Button>
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}

export function TaskSpacePage({ workspace }: { workspace: WorkspaceSnapshot }) {
  const taskId = useShell(state => state.taskSpaceId);
  const openTask = useShell(state => state.openTask);
  const setNewTaskOpen = useShell(state => state.setNewTaskOpen);
  const notify = useShell(state => state.notify);
  const task = workspace.tasks.find(item => item.id === taskId);
  const [order, setOrder] = useState<string[]>([]);
  const [wideIds, setWideIds] = useState<string[]>([]);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [contextOpen, setContextOpen] = useState(true);
  const [contextPane, setContextPane] = useState<ContextPane>('conversation');
  const [addAgentOpen, setAddAgentOpen] = useState(false);
  const narrow = useMediaQuery('(max-width: 830px)');
  const canResizeCards = useMediaQuery('(min-width: 1361px)');
  const focusOriginRef = useRef<HTMLButtonElement | null>(null);
  const contextToggleRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setOrder(taskId ? storedOrder(taskId) : []);
    setWideIds(taskId ? storedWideIds(taskId) : []);
    setDraggedId(null);
    setDropTargetId(null);
    setFocusedId(null);
    setContextOpen(!narrow);
    setContextPane(task?.pending.length ? 'pending' : 'conversation');
    setAddAgentOpen(false);
    focusOriginRef.current = null;
  }, [taskId]);
  useEffect(() => {
    setContextOpen(!narrow);
  }, [narrow]);
  useEffect(() => {
    if (focusedId !== null) return;
    const origin = focusOriginRef.current;
    focusOriginRef.current = null;
    if (origin?.isConnected) origin.focus();
  }, [focusedId]);
  useEffect(() => {
    if (!contextOpen || !narrow) return;
    const sidebar = document.getElementById('task-space-conversation');
    sidebar?.querySelector<HTMLButtonElement>('.task-space__sidebar-close')?.focus();
    function containFocus(event: KeyboardEvent) {
      if (!sidebar) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (event.key === 'Escape' && document.querySelector('[data-radix-popper-content-wrapper]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setContextOpen(false);
        requestAnimationFrame(() => contextToggleRef.current?.focus());
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...sidebar.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), [tabindex="0"]')]
        .filter(element => element.getClientRects().length && element.getAttribute('aria-hidden') !== 'true');
      const first = controls[0];
      const last = controls.at(-1);
      if (!sidebar.contains(document.activeElement)) {
        event.preventDefault();
        first?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener('keydown', containFocus, true);
    return () => document.removeEventListener('keydown', containFocus, true);
  }, [contextOpen, narrow]);
  const participants = useMemo(() => sortedParticipants(task?.participants ?? [], order), [task?.participants, order]);
  const focused = participants.find(item => item.sessionId === focusedId) ?? null;
  const coordinator = participants.find(item => item.sessionId === task?.primarySessionId) ?? participants[0];
  const browserCount = participants.filter(item => item.toolIds.includes('browser')).length;
  const otherAgentCount = participants.length - browserCount;
  // Subscribe to the Task detail already fetched by TaskSpaceConversation; do not
  // create one screenshot poller per Agent or automatically download PNG bytes.
  const taskDetail = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api.getTask({ taskId: taskId! }),
    enabled: false,
  });
  const latestShots = useMemo(() => {
    const bySession = new Map<string, RegisteredShot>();
    for (const event of taskDetail.data?.events ?? []) {
      for (const path of event.browser?.screenshots ?? []) {
        bySession.set(event.agentId, { eventId: event.id, path, at: event.at });
      }
    }
    return bySession;
  }, [taskDetail.data?.events]);


  function move(sessionId: string, direction: -1 | 1) {
    if (!taskId) return;
    const ids = participants.map(participant => participant.sessionId);
    const oldIndex = ids.indexOf(sessionId);
    const newIndex = oldIndex + direction;
    if (oldIndex < 0 || newIndex < 0 || newIndex >= ids.length) return;
    [ids[oldIndex], ids[newIndex]] = [ids[newIndex]!, ids[oldIndex]!];
    setOrder(ids);
    try { localStorage.setItem(`codelead-card-order-v1:${taskId}`, JSON.stringify(ids)); } catch { /* Optional local preference. */ }
  }
  function reorder(sourceSessionId: string, targetSessionId: string) {
    if (!taskId || sourceSessionId === targetSessionId) return;
    const ids = participants.map(item => item.sessionId);
    const from = ids.indexOf(sourceSessionId);
    const to = ids.indexOf(targetSessionId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, sourceSessionId);
    setOrder(ids);
    try { localStorage.setItem(`codelead-card-order-v1:${taskId}`, JSON.stringify(ids)); } catch { /* Optional local preference. */ }
  }

  function toggleWide(sessionId: string) {
    if (!taskId) return;
    const ids = wideIds.includes(sessionId)
      ? wideIds.filter(id => id !== sessionId)
      : [...wideIds, sessionId];
    setWideIds(ids);
    try { localStorage.setItem(`codelead-card-wide-v1:${taskId}`, JSON.stringify(ids)); } catch { /* Optional local preference. */ }
  }

  function arrange() {
    if (!taskId) return;
    setOrder([]);
    setWideIds([]);
    try {
      localStorage.removeItem(`codelead-card-order-v1:${taskId}`);
      localStorage.removeItem(`codelead-card-wide-v1:${taskId}`);
    } catch { /* Optional local preference. */ }
    notify('已恢复 Agent 卡片的自动布局');
  }

  function startDrag(event: DragEvent<HTMLDivElement>, sessionId: string) {
    if ((event.target as HTMLElement).closest('button')) {
      event.preventDefault();
      return;
    }
    setDraggedId(sessionId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', sessionId);
  }

  function stopDrag() {
    setDraggedId(null);
    setDropTargetId(null);
  }

  if (!task) return <section id="page-task-space" className="task-space task-space--empty">
    <div className="task-space__empty-card">
      <span className="task-space__empty-symbol" aria-hidden="true"><Layers3 size={24}/></span>
      <span className="task-space__empty-eyebrow">YOUR AGENT WORKSPACE</span>
      <h1>从一个任务开始</h1>
      <p>创建任务后，在同一个空间查看多个 Agent 卡片、浏览器证据、对话、待办与成果。</p>
      <Button type="button" disabled={!workspace.projects.length} onClick={() => setNewTaskOpen(true)}>
        <Plus size={15} aria-hidden="true"/> 新建第一个任务
      </Button>
      <small>{workspace.projects.length ? '当前没有可恢复的任务。' : '请先在顶部添加本机项目。'}</small>
    </div>
  </section>;

  const pendingCount = task.pending.length;

  return <section id="page-task-space" className="task-space">
    <header className="task-space__header">
      <div className="task-space__heading">
        <span>TASK SPACE / {workspace.projects.find(project => project.id === task.projectId)?.name ?? '项目'}</span>
        <div className="task-space__title-row">
          <h1 id="task-space-title" tabIndex={-1}>{task.title}</h1>
          <Badge variant="outline" className={`task-status-badge ${taskTone(task.status)}`}>
            {task.status === 'running' ? <span className="task-status-badge__dot" aria-hidden="true"/> : null}
            {taskStatusLabels[task.status]}
          </Badge>
        </div>
        <p>{task.error ?? task.action ?? taskStatusLabels[task.status]} · {task.participants.length} 位参与 Agent</p>
      </div>
      <div className="task-space__header-actions">
        <Button variant="outline" type="button" onClick={() => setAddAgentOpen(true)}>
          <Plus size={14} aria-hidden="true"/> 添加 Agent
        </Button>
        <Button variant="outline" className="task-space__jump-chat" type="button" onClick={() => setContextOpen(true)}>
          <MessageSquare size={14} aria-hidden="true"/> 对话
        </Button>
        <Button ref={contextToggleRef} variant="outline" size="icon" className="task-space__context-toggle" type="button"
          aria-label={contextOpen ? '收起任务对话' : '展开任务对话'} aria-expanded={contextOpen}
          onClick={() => setContextOpen(value => !value)}>
          <PanelRight size={15} aria-hidden="true"/>
        </Button>
      </div>
    </header>
    <div className="task-space__body" data-context-open={contextOpen ? 'true' : 'false'}>
      <section className="task-space__board" aria-label="Agent 卡片空间">
        <div className="task-space__coordinator">
          <span className="task-space__coord-icon"><Sparkles size={18} aria-hidden="true"/></span>
          <span className="task-space__coord-copy">
            <strong>{coordinator ? `${coordinator.name} · 任务协调` : '任务协调 · Pi Agent'}</strong>
            <small>{browserCount} 个 Browser Agent{otherAgentCount ? ` · ${otherAgentCount} 个其他 Agent` : ''} · {pendingCount ? `${pendingCount} 项等待你处理` : `任务${taskStatusLabels[task.status]}`}</small>
          </span>
          <button type="button" className="task-space__coord-action" onClick={() => {
            setContextOpen(true);
            setContextPane(pendingCount ? 'pending' : 'conversation');
          }}>
            {pendingCount ? <ShieldAlert size={14} aria-hidden="true"/> : <MessageSquare size={14} aria-hidden="true"/>}
            {pendingCount ? '处理待办' : '查看对话'}
          </button>
        </div>
        <div className="task-space__canvas-toolbar">
          <div><Layers3 size={15} aria-hidden="true"/><b>Agent 空间</b><span>· {participants.length} 张卡片</span></div>
          <div className="task-space__toolcluster">
            <Button variant="outline" size="sm" type="button" onClick={arrange}><LayoutGrid size={13} aria-hidden="true"/> 自动整理</Button>
            <Button variant="outline" size="icon" type="button" aria-label="添加 Agent" onClick={() => setAddAgentOpen(true)}><Plus size={14} aria-hidden="true"/></Button>
          </div>
        </div>
        <div className="task-space__board-scroll">
        {participants.length ? <div className="task-space__cards">
          {participants.map((agent, index) => {
            const browser = agent.toolIds.includes('browser');
            const wide = wideIds.includes(agent.sessionId);
            return <Card key={agent.sessionId}
              className={`task-space__agent-card${wide ? ' task-space__agent-card--wide' : ''}`}
              data-agent-session-id={agent.sessionId}
              data-drop-target={dropTargetId === agent.sessionId && draggedId !== agent.sessionId ? 'true' : undefined}
              onDragOver={event => {
                if (!draggedId || draggedId === agent.sessionId) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                if (dropTargetId !== agent.sessionId) setDropTargetId(agent.sessionId);
              }}
              onDragLeave={() => { if (dropTargetId === agent.sessionId) setDropTargetId(null); }}
              onDrop={event => {
                event.preventDefault();
                if (draggedId) reorder(draggedId, agent.sessionId);
                stopDrag();
              }}>
              <CardHeader className="task-space__agent-header" draggable
                onDragStart={event => startDrag(event, agent.sessionId)}
                onDragEnd={stopDrag}>
                <GripVertical className="task-space__drag-handle" size={16} aria-hidden="true" />
                <CardTitle className="task-space__agent-title">
                  <span className="task-space__agent-symbol">{browser ? <Globe2 size={16} aria-hidden="true"/> : <Bot size={16} aria-hidden="true"/>}</span>
                  <span className="task-space__agent-identity">
                    <strong title={agent.name}>{agent.name}</strong>
                    <small>{browser ? 'Browser Agent' : roleLabels[agent.role]} · {agent.model.provider}/{agent.model.model}</small>
                  </span>
                </CardTitle>
                <div className="task-space__agent-header-actions">
                  <Badge variant="outline" className={`task-space__agent-state ${participantTone(agent.status)}`}>
                    {agent.status === 'running' ? <span className="task-status-badge__dot" aria-hidden="true"/> : null}
                    {participantStatusLabels[agent.status]}
                  </Badge>
                  <button type="button" title="聚焦 Agent" aria-label={`聚焦 Agent ${agent.name}`}
                    onClick={event => { focusOriginRef.current = event.currentTarget; setFocusedId(agent.sessionId); }}>
                    <Maximize2 size={13} aria-hidden="true"/>
                  </button>
                  <button type="button" title={!canResizeCards ? '当前为单列卡片' : wide ? '恢复卡片宽度' : '加宽卡片'} aria-label={`${wide ? '恢复卡片宽度' : '加宽卡片'} ${agent.name}`} aria-pressed={wide} disabled={!canResizeCards || participants.length < 2}
                    onClick={() => toggleWide(agent.sessionId)}><Columns2 size={14} aria-hidden="true"/></button>
                </div>
              </CardHeader>
              <CardContent className="task-space__agent-body">
                <div className="task-space__address">
                  {browser ? <Globe2 size={13} aria-hidden="true"/> : <Bot size={13} aria-hidden="true"/>}
                  <span>{browser ? 'Browser 工具 · 实时画面未接入' : 'Pi Session · 独立任务会话'}</span>
                </div>
                <AgentEvidencePreview taskId={task.id} sessionId={agent.sessionId} browser={browser}
                  shot={latestShots.get(agent.sessionId)} />
                <div className="task-space__agent-footer">
                  <p className="task-space__agent-action">
                    <Activity size={13} aria-hidden="true"/><span>{agent.error || agent.action || '暂无执行动作'}</span>
                  </p>
                  <div className="task-space__agent-controls">
                    <button type="button" className="task-space__order-button" title={`向前移动 ${agent.name}`} aria-label={`向前移动 ${agent.name}`} disabled={index === 0} onClick={() => move(agent.sessionId, -1)}><ChevronLeft size={14} aria-hidden="true"/></button>
                    <button type="button" className="task-space__order-button" title={`向后移动 ${agent.name}`} aria-label={`向后移动 ${agent.name}`} disabled={index === participants.length - 1} onClick={() => move(agent.sessionId, 1)}><ChevronRight size={14} aria-hidden="true"/></button>
                    <button type="button" className="task-space__focus-button" aria-label={`查看 Agent ${agent.name}`} onClick={event => { focusOriginRef.current = event.currentTarget; setFocusedId(agent.sessionId); }}>查看 <ArrowRight size={14} aria-hidden="true"/></button>
                  </div>
                </div>
              </CardContent>
            </Card>;
          })}
        </div> : <div className="task-space__empty"><Bot size={25} aria-hidden="true"/><p>此任务还没有参与 Agent</p><Button variant="outline" onClick={() => setAddAgentOpen(true)}><Plus size={14}/> 添加 Agent</Button></div>}
        </div>
      </section>
      <TaskSpaceConversation key={task.id} task={task} workspace={workspace} pane={contextPane}
        onPaneChange={setContextPane} onClose={() => setContextOpen(false)} onOpenDetails={event => openTask(task.id, event.currentTarget)} />
      {contextOpen ? <button type="button" className="task-space__context-backdrop" aria-label="关闭任务对话" onClick={() => setContextOpen(false)} /> : null}
    </div>
    {focused ? <AgentFocus taskId={task.id} participant={focused} onClose={() => setFocusedId(null)} onTaskDetail={() => { focusOriginRef.current = null; setFocusedId(null); openTask(task.id); }} /> : null}
    <AddAgentDialog open={addAgentOpen} onOpenChange={setAddAgentOpen} task={task} workspace={workspace} />
  </section>;
}
