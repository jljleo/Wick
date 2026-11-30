import { useEffect, useRef, useState, type JSX } from 'react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';
import { SafeMarkdown } from './SafeMarkdown.tsx';
import { ArtifactGallery } from '../workbench/ArtifactGallery.tsx';

export interface QuickLookViewProps {
  taskId: string;
  onClose: () => void;
  onOpenInWorkbench?: (taskId: string) => void;
  onDraftDirtyChange?: (dirty: boolean) => void;
  showCloseButton?: boolean;
}

export function QuickLookView({ taskId, onClose, onOpenInWorkbench, onDraftDirtyChange, showCloseButton = true }: QuickLookViewProps): JSX.Element {
  const task = useAppStore(state => state.workspace?.tasks.find(item => item.id === taskId));
  const detail = useAppStore(state => state.taskDetails[taskId]);
  const workspaceBusy = useAppStore(state => state.workspace?.busy ?? false);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const requestId = useRef<string | null>(null);
  const dirtyCallback = useRef(onDraftDirtyChange);
  dirtyCallback.current = onDraftDirtyChange;
  useEffect(() => { setDraft(''); setCopied(false); setError(''); requestId.current = null; dirtyCallback.current?.(false); }, [taskId]);
  useEffect(() => { let active = true; void refreshTask(taskId).catch(caught => { if (active) setError(formatUiError(caught).message); }); return () => { active = false; }; }, [taskId, refreshTask]);
  const reply = detail?.messages.findLast(message => message.role === 'assistant')?.text ?? task?.action ?? '';
  const status = task ? { idle: '待命', running: '进行中', waiting: '等待处理', paused: '已暂停', succeeded: '已完成', failed: '失败', cancelled: '已停止', interrupted: '已中断' }[task.status] : '';
  const blocked = !task || Boolean(task.archivedAt) || needsBrowserOutcomeReview(task) || task.pending.length > 0 || task.status === 'running' || workspaceBusy;
  const updateDraft = (value: string) => { setDraft(value); requestId.current = null; onDraftDirtyChange?.(Boolean(value)); };
  const send = async () => {
    const text = draft.trim();
    if (!task || !text || blocked || busy) return;
    const id = requestId.current ?? crypto.randomUUID(); requestId.current = id;
    setBusy(true); setError('');
    try {
      const input = { taskId, text, requestId: id };
      if (task.status === 'paused') await getDesktopApi().interveneTask(input);
      else await getDesktopApi().sendTaskMessage(input);
      updateDraft('');
      await Promise.all([refreshWorkspace(), refreshTask(taskId)]);
    } catch (caught) { setError(formatUiError(caught).message); }
    finally { setBusy(false); }
  };
  return <section className="quick-look" aria-label="任务预览">
    <header className="quick-look-header"><div><h2>{task?.title ?? '任务不可用'}</h2>{task && <span className={`status-pill ${task.status === 'succeeded' ? 'pill-done' : task.status === 'running' ? 'pill-run' : task.status === 'waiting' ? 'pill-wait' : task.status === 'failed' ? 'pill-error' : 'pill-idle'}`}>{status}</span>}</div>
      {showCloseButton && <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="关闭预览">关闭</button>}</header>
    <div className="quick-look-actions"><button type="button" className="btn btn-secondary" disabled={!reply} onClick={() => void navigator.clipboard.writeText(reply).then(() => setCopied(true)).catch(() => setError('复制失败，请重试。'))}>{copied ? '已复制' : '复制摘要'}</button>
      {onOpenInWorkbench && <button type="button" className="btn btn-secondary" onClick={() => onOpenInWorkbench(taskId)}>在工作台展开</button>}</div>
    <div className="quick-look-body">{reply ? <SafeMarkdown content={reply} /> : <p>暂时没有可预览的内容。</p>}{detail && <ArtifactGallery detail={detail} />}</div>
    {error && <p role="alert">{error}</p>}
    <form className="quick-look-composer" onSubmit={event => { event.preventDefault(); void send(); }}><input aria-label="继续微调" placeholder="继续微调…" value={draft} disabled={busy || blocked} onChange={event => updateDraft(event.target.value)} /><button className="btn btn-primary" type="submit" disabled={busy || blocked || !draft.trim()}>发送</button></form>
  </section>;
}
