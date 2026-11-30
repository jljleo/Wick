import { useEffect, useRef, useState, type RefObject } from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';
import { InterventionPanel } from './InterventionPanel.tsx';
import { ArtifactGallery } from './ArtifactGallery.tsx';
import { SafeMarkdown } from '../components/SafeMarkdown.tsx';
import { TaskComposer, type ComposerDraft, type PendingSubmission } from './TaskComposer.tsx';

const labels = { idle: '待命', running: '执行中', waiting: '等你点头', paused: '已暂停', succeeded: '已完成', failed: '出错', cancelled: '已停止', interrupted: '已中断' } as const;

export function TaskDetail({ task, onSelectTask, onOpenQuickLook, draft, onDraftChange, submissions }: { task: TaskSummary; onSelectTask: (id: string | null) => void; onOpenQuickLook?: (id: string) => void; draft: ComposerDraft; onDraftChange: (draft: ComposerDraft) => void; submissions: RefObject<Record<string, PendingSubmission | undefined>> }) {
  const detail = useAppStore(state => state.taskDetails[task.id]);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [title, setTitle] = useState(task.title);
  const skipBlur = useRef(false);
  const renaming = useRef(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  useEffect(() => { setTitle(task.title); }, [task.id, task.title]);
  useEffect(() => { void refreshTask(task.id).catch(caught => setError(formatUiError(caught).message)); }, [task.id, refreshTask]);
  const rename = async () => {
    if (renaming.current) return;
    const next = title.trim();
    if (!next || next.length > 160) { setError('标题需为 1 到 160 个字符。'); return; }
    if (next === task.title) { setTitle(task.title); return; }
    renaming.current = true;
    try { await getDesktopApi().renameTask({ taskId: task.id, title: next }); await refreshWorkspace(); setError(''); }
    catch (caught) { setTitle(task.title); setError(formatUiError(caught).message); }
    finally { renaming.current = false; }
  };
  const run = async (action: () => Promise<unknown>, deleted = false) => {
    if (working) return;
    setWorking(true); setError('');
    try { await action(); await refreshWorkspace(); if (deleted) onSelectTask(null); else await refreshTask(task.id); }
    catch (caught) { setError(formatUiError(caught).message); }
    finally { setWorking(false); }
  };
  const participant = task.participants.find(item => item.sessionId === task.primarySessionId);
  const canExit = participant && !['exited', 'failed', 'interrupted'].includes(participant.status);
  return <div className="task-detail">
    <button type="button" className="task-return" onClick={() => onSelectTask(null)}>← 返回 WALLA</button>
    <header className="task-header">
      <div><form onSubmit={event => { event.preventDefault(); void rename(); }}><input aria-label="任务标题" value={title} onChange={event => setTitle(event.target.value)} onBlur={() => { if (skipBlur.current) { skipBlur.current = false; return; } void rename(); }} onKeyDown={event => { if (event.key === 'Escape') { skipBlur.current = true; setTitle(task.title); setError(''); event.currentTarget.blur(); } }} /></form>
        <div className="task-meta"><span>{needsBrowserOutcomeReview(task) ? '待核对浏览器结果' : labels[task.status]}</span>{participant?.model.model && <span>{participant.model.model}</span>}</div>
      </div>
      <div className="task-actions">
        {onOpenQuickLook && <button type="button" onClick={() => onOpenQuickLook(task.id)}>直接预览</button>}
        <button type="button" disabled={working} onClick={() => void run(() => getDesktopApi().archiveTask({ taskId: task.id, archived: !task.archivedAt }))}>{task.archivedAt ? '恢复' : '归档'}</button>
        {canExit && <button type="button" disabled={working} onClick={() => void run(() => getDesktopApi().exitTask({ taskId: task.id }))}>停止后台驻留</button>}
        <AlertDialog.Root><AlertDialog.Trigger asChild><button type="button" disabled={working}>删除</button></AlertDialog.Trigger>
          <AlertDialog.Portal><AlertDialog.Overlay className="workbench-overlay" /><AlertDialog.Content className="workbench-dialog">
            <AlertDialog.Title>删除任务？</AlertDialog.Title><AlertDialog.Description>任务及其对话将被删除，历史用量记录会保留。</AlertDialog.Description>
            <div><AlertDialog.Cancel asChild><button type="button" className="btn btn-secondary">取消</button></AlertDialog.Cancel><AlertDialog.Action asChild><button type="button" className="btn btn-danger" onClick={() => void run(() => getDesktopApi().deleteTask({ taskId: task.id }), true)}>确认删除</button></AlertDialog.Action></div>
          </AlertDialog.Content></AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
    </header>
    {error && <p className="workbench-error" role="alert">{error}</p>}
    <div className="task-content">
      <InterventionPanel task={task} />
      {!detail ? <p className="workbench-muted">正在加载任务…</p> : <>
        <div className="message-stream" aria-label="对话">{detail.messages.map(message => <article key={message.id} className={`message message-${message.role}`}><strong>{message.role === 'user' ? '你' : message.role === 'assistant' ? 'WALLA' : '系统'}</strong><SafeMarkdown content={message.text} /></article>)}
          {detail.messages.length === 0 && <p className="workbench-muted">告诉 WALLA 你想完成什么。</p>}</div>
        {detail.events.length > 0 && <details className="execution-trace"><summary>执行记录</summary>{detail.events.map(event => <div key={event.id}><span>{event.kind}</span> {event.text}{event.browser && <small> {event.browser.phase} · {event.browser.outcome ?? '进行中'}</small>}</div>)}</details>}
        <ArtifactGallery detail={detail} />
      </>}
    </div>
    {detail && <TaskComposer task={task} detail={detail} onSelectTask={onSelectTask} draft={draft} onDraftChange={onDraftChange} submissions={submissions} />}
  </div>;
}
