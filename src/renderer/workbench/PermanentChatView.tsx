import { useEffect, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { SafeMarkdown } from '../components/SafeMarkdown.tsx';
import type { TaskDetail, TaskSummary } from '../../storage/workspace-contract.ts';

const statusLabels: Record<TaskSummary['status'], string> = { idle: '待命', running: '进行中', waiting: '等待处理', paused: '已暂停', succeeded: '已完成', failed: '失败', cancelled: '已停止', interrupted: '已中断' };

function WorkTaskCard({ task, detail, onSelectTask, onOpenQuickLook }: { task: TaskSummary; detail?: TaskDetail; onSelectTask: (id: string | null) => void; onOpenQuickLook?: (id: string) => void }) {
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const screenshot = detail?.events.findLast(event => event.browser?.screenshots.length);
  const path = screenshot?.browser?.screenshots.at(-1);
  useEffect(() => {
    let active = true;
    setThumbnail(null);
    if (screenshot && path) void getDesktopApi().getTaskScreenshot({ taskId: task.id, sessionId: screenshot.agentId, eventId: screenshot.id, path }).then(image => { if (active) setThumbnail(image); }).catch(() => {});
    return () => { active = false; };
  }, [task.id, screenshot?.id, path]);
  const question = detail?.messages.findLast(message => message.role === 'user');
  const reply = detail?.messages.findLast(message => message.role === 'assistant');
  const steps = detail?.events.filter(event => event.text.trim()).slice(-3) ?? [];
  return <article className="permanent-card"><strong>{task.title}</strong><span>{statusLabels[task.status]}</span>
    {steps.length > 0 && <><progress aria-label="任务进度" max={1} value={task.status === 'succeeded' ? 1 : undefined} /><ul>{steps.map(step => <li key={step.id}>{step.text}</li>)}</ul></>}
    {question && <div><strong>你</strong><SafeMarkdown content={question.text} /></div>}
    {reply && <div><strong>WALLA</strong><SafeMarkdown content={reply.text} /></div>}
    {thumbnail && <button type="button" className="permanent-thumbnail" aria-label="预览任务截图" onClick={() => onOpenQuickLook?.(task.id)}><img src={thumbnail} alt="任务截图" /></button>}
    <div className="permanent-card-actions"><button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenQuickLook?.(task.id)}>直接预览</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => onSelectTask(task.id)}>完整报告与对话</button></div></article>;
}

export function PermanentChatView({ onSelectTask, onOpenQuickLook, onCreateStarter }: { onSelectTask: (id: string | null) => void; onOpenQuickLook?: (id: string) => void; onCreateStarter: (title: string, text: string) => void }) {
  const workspace = useAppStore(state => state.workspace);
  const homeTaskId = useAppStore(state => state.companionState?.homeTaskId ?? null);
  const details = useAppStore(state => state.taskDetails);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [text, setText] = useState('');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [todo, setTodo] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [suggestion, setSuggestion] = useState(true);
  const operation = useRef<{ operationId: string; requestId: string; text: string; taskId?: string } | null>(null);
  const mentionPosition = useRef<number | null>(null);
  const tasks = workspace?.tasks ?? [];
  const workTasks = selectWorkTasks(tasks, homeTaskId).filter(task => !task.archivedAt);
  const target = workTasks.find(task => task.id === targetId);
  const home = tasks.find(task => task.id === homeTaskId && !task.archivedAt);
  const ids = [home?.id, ...workTasks.map(task => task.id)].filter((id): id is string => Boolean(id));
  const fingerprint = ids.join(',');
  const stream = [
    ...(home ? (details[home.id]?.messages ?? []).map(message => ({ at: message.at, key: message.id, node: <article key={message.id} className={`message message-${message.role}`}><strong>{message.role === 'user' ? '你' : 'WALLA'}</strong><SafeMarkdown content={message.text} /></article> })) : []),
    ...workTasks.map(task => ({ at: task.updatedAt, key: task.id, node: <WorkTaskCard key={task.id} task={task} detail={details[task.id]} onSelectTask={onSelectTask} onOpenQuickLook={onOpenQuickLook} /> })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
  useEffect(() => { for (const id of ids) if (!details[id]) void refreshTask(id).catch(() => {}); }, [fingerprint, refreshTask]);
  const choose = (id: string) => { const position = mentionPosition.current; setTargetId(id); setTodo(false); setText(value => position !== null && value[position] === '@' ? value.slice(0, position) + value.slice(position + 1) : value); mentionPosition.current = null; setPickerOpen(false); setIndex(0); operation.current = null; };
  const send = async () => {
    const isTodo = todo || text.startsWith('/task ');
    const content = (text.startsWith('/task ') ? text.slice(6) : text).trim();
    if (!content || sending || workspace?.busy) return;
    if (targetId && !target) { setError('所选任务已不可用，请重新选择。'); return; }
    if (targetId && text.startsWith('/task ')) { setError('已指定任务，请移除 /task 命令或取消指定任务。'); return; }
    const existing = target ?? (!isTodo ? home : undefined);
    if (existing?.status === 'paused' && content.length > 4000) { setError('介入内容不能超过 4000 字。'); return; }
    if (existing && (existing.archivedAt || existing.status === 'running' || existing.pending.length || needsBrowserOutcomeReview(existing))) { setError('请先处理任务当前状态。'); return; }
    const pending = operation.current ?? { operationId: crypto.randomUUID(), requestId: crypto.randomUUID(), text: content };
    operation.current = pending; setSending(true); setError('');
    try {
      let destination = existing;
      if (!destination) {
        if (pending.taskId) destination = (await getDesktopApi().getTask({ taskId: pending.taskId })).task;
        else {
          destination = await getDesktopApi().createTask({ title: isTodo ? content.slice(0, 160) : 'WALLA 常驻对话', operationId: pending.operationId });
          pending.taskId = destination.id;
        }
        if (!isTodo) await getDesktopApi().setAppPreferences({ homeTaskId: destination.id });
      }
      const input = { taskId: destination.id, text: pending.text, requestId: pending.requestId };
      if (destination.status === 'paused') await getDesktopApi().interveneTask(input);
      else await getDesktopApi().sendTaskMessage(input);
      setText(''); setTargetId(null); setTodo(false); operation.current = null;
      await refreshWorkspace(); await refreshTask(destination.id);
    } catch (caught) { setError(formatUiError(caught).message); }
    finally { setSending(false); }
  };
  return <div className="permanent-chat walla-dot-canvas">
    <div className="permanent-stream">
      <h1>有什么可以帮你？</h1>
      {!tasks.length && <div className="workbench-starters"><button type="button" className="btn btn-secondary btn-sm" onClick={() => onCreateStarter('整理信息', '请帮我整理以下信息：')}>整理信息</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => onCreateStarter('调研网页', '请帮我调研：')}>调研网页</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => onCreateStarter('梳理计划', '请帮我梳理计划：')}>梳理计划</button></div>}
      {stream.map(item => item.node)}
      {suggestion && <div className="permanent-suggestion"><span>有需要持续跟进的事情？</span><button type="button" className="btn btn-secondary btn-sm" onClick={() => { setTodo(true); setTargetId(null); setSuggestion(false); }}>转为任务执行</button><button type="button" className="btn btn-secondary btn-sm" aria-label="关闭建议" onClick={() => setSuggestion(false)}>×</button></div>}
    </div>
    <form className="permanent-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
      {target && <button type="button" className="mention-chip" onClick={() => setTargetId(null)}>@{target.title} ×</button>}
      <textarea aria-label="WALLA 消息" placeholder="告诉 WALLA 你想做什么…" value={text} onChange={event => { const value = event.target.value; const cursor = event.target.selectionStart; setText(value); operation.current = null; if (cursor > 0 && value[cursor - 1] === '@') { mentionPosition.current = cursor - 1; setIndex(0); setPickerOpen(true); } }} onKeyDown={event => {
        if (pickerOpen && event.key === 'ArrowDown') { event.preventDefault(); setIndex(value => Math.min(value + 1, Math.max(0, workTasks.length - 1))); }
        else if (pickerOpen && event.key === 'ArrowUp') { event.preventDefault(); setIndex(value => Math.max(0, value - 1)); }
        else if (pickerOpen && event.key === 'Escape') { event.preventDefault(); setPickerOpen(false); }
        else if (pickerOpen && event.key === 'Enter' && workTasks[index]) { event.preventDefault(); choose(workTasks[index].id); }
        else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
      }} />
      <div className="permanent-actions"><Popover.Root open={pickerOpen} onOpenChange={setPickerOpen}><Popover.Trigger asChild><button type="button" className="btn btn-secondary btn-sm" onClick={() => { mentionPosition.current = text.endsWith('@') ? text.length - 1 : null; }}>@ 指定任务</button></Popover.Trigger><Popover.Portal><Popover.Content className="mention-picker" onOpenAutoFocus={event => event.preventDefault()}><div role="listbox" aria-label="选择任务">{workTasks.map((task, i) => <button role="option" aria-selected={i === index} type="button" key={task.id} onClick={() => choose(task.id)}>{task.title}</button>)}{!workTasks.length && <p>暂无任务</p>}</div></Popover.Content></Popover.Portal></Popover.Root>
        <button type="button" className="btn btn-secondary btn-sm" aria-pressed={todo} onClick={() => { setTodo(value => !value); setTargetId(null); }}>新建任务 Todo</button><button type="submit" className="workbench-primary" disabled={sending || workspace?.busy || !text.trim()}>发送</button></div>
      {error && <p role="alert" className="workbench-error">{error}</p>}
    </form>
  </div>;
}
