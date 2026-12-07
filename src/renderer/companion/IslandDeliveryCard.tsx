import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Expand, Eye, Message, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { Badge } from '../components/ui/badge.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { getCachedScreenshot, rememberScreenshot } from '../lib/screenshot-cache.ts';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-cards.css';

export interface IslandDeliveryCardProps {}

function plainSummary(text: string): string {
  return text.replace(/```[^\n]*\n?/g, ' ').replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-|: ]{3,}\s*$/gm, ' ').replace(/^\s{0,3}(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, '')
    .replace(/[|*_~`]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function IslandDeliveryCard(_props: IslandDeliveryCardProps): JSX.Element {
  const workspace = useAppStore(state => state.workspace);
  const details = useAppStore(state => state.taskDetails);
  const companionState = useAppStore(state => state.companionState);
  const refreshTask = useAppStore(state => state.refreshTask);
  const [thumbnail, setThumbnail] = useState<string | null>(null);

  const tasks = selectWorkTasks(workspace?.tasks ?? [], companionState?.homeTaskId ?? null)
    .filter(task => task.archivedAt === null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const unreadIds = companionState?.unreadTaskIds ?? [];
  const unreadTask = tasks.find(task => unreadIds.includes(task.id));
  const recentTask = tasks.find(task => task.status === 'succeeded'
    || details[task.id]?.messages.some(message => message.role === 'assistant')
    || details[task.id]?.events.some(event => event.browserAction?.screenshot));
  const task = unreadTask ?? recentTask ?? null;
  const unread = Boolean(task && unreadIds.includes(task.id));
  const detail = task ? details[task.id] : undefined;
  const reply = detail?.messages.filter(message => message.role === 'assistant').at(-1)?.text;
  const summary = plainSummary(reply ?? task?.error ?? task?.action ?? (task ? '任务已完成。' : '还没有可预览的交付。'));
  const statusMeta = task ? getTaskStatusMeta(task) : null;

  useEffect(() => {
    if (!task || detail) return;
    void refreshTask(task.id).catch(() => {});
  }, [task?.id, detail, refreshTask]);

  const artifact = task
    ? [...(detail?.events ?? [])].reverse().find(event => event.browserAction?.screenshot)
    : undefined;
  const imagePath = artifact?.browserAction?.screenshot;
  const cacheKey = task && artifact && imagePath
    ? `${task.id}:${artifact.agentId}:${artifact.id}:browser:${imagePath}`
    : null;

  useEffect(() => {
    let active = true;
    setThumbnail(null);
    if (!task || !artifact || !imagePath || !cacheKey) return () => { active = false; };
    const cached = getCachedScreenshot(cacheKey);
    if (cached !== undefined) {
      setThumbnail(cached);
      return () => { active = false; };
    }
    void getDesktopApi().getTaskScreenshot({
      taskId: task.id,
      sessionId: artifact.agentId,
      eventId: artifact.id,
      path: imagePath,
    }).then(image => {
      rememberScreenshot(cacheKey, image);
      if (active) setThumbnail(image);
    }).catch(() => {});
    return () => { active = false; };
  }, [task?.id, artifact?.id, imagePath, cacheKey]);

  const clearUnread = unread && task ? { clearUnreadTaskIds: [task.id] } : {};
  const preview = () => {
    if (!task) return;
    void getDesktopApi().setCompanionSurface({
      action: 'open_preview', taskId: task.id, focus: true, ...clearUnread,
    }).catch(() => {});
  };
  const followUp = () => {
    if (!task) return;
    void getDesktopApi().setCompanionSurface({
      action: 'open_drawer', tab: 'chat', taskId: task.id, focus: true, ...clearUnread,
    }).catch(() => {});
  };
  const openWorkbench = () => {
    void getDesktopApi().openMainWindow({ view: 'workbench', ...(task ? { taskId: task.id } : {}) }).catch(() => {});
  };
  const dismiss = useCallback(() => {
    void getDesktopApi().setCompanionSurface({
      action: 'dismiss_delivery',
      ...(unread && task?.id ? { clearUnreadTaskIds: [task.id] } : {}),
    }).catch(() => {});
  }, [task?.id, unread]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      event.preventDefault();
      dismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dismiss]);

  return (
    <section className="island-card island-delivery-card" data-testid="island-delivery-card" aria-label="任务交付">
      <header className="island-card-header">
        <div className="island-card-heading">
          <strong className="island-card-title">{task?.title ?? 'WALLA'}</strong>
          {statusMeta && <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>}
        </div>
        <button type="button" className="island-queue-button" aria-label="收起" title="收起" onClick={dismiss}>
          <X size={13} strokeWidth={1.7} aria-hidden="true" />
        </button>
      </header>

      <div className="island-card-body">
        <p className="island-card-summary" data-testid="island-delivery-summary">{summary}</p>
        {thumbnail && (
          <button type="button" className="island-delivery-thumbnail" aria-label="预览交付物" onClick={preview}>
            <img src={thumbnail} alt="交付截图" />
          </button>
        )}
      </div>

      <footer className="island-card-footer">
        <button type="button" className="island-button is-ghost" onClick={openWorkbench}>
          <Expand size={12} strokeWidth={1.6} aria-hidden="true" />
          <span>在工作台展开</span>
        </button>
        <div className="island-card-footer-group">
          {task && (
            <button type="button" className="island-button" onClick={followUp}>
              <Message size={12} strokeWidth={1.6} aria-hidden="true" />
              <span>继续追问</span>
            </button>
          )}
          {task && (
            <button type="button" className="island-button is-primary" onClick={preview}>
              <Eye size={12} strokeWidth={1.7} aria-hidden="true" />
              <span>直接预览</span>
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
