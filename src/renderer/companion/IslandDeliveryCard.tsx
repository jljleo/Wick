import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Expand, Eye, Message, X } from 'reicon-react';
import { ExternalBrief } from '../workbench/HomeTaskRefCard.tsx';
import { getDesktopApi } from '../lib/bridge.ts';
import { selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { Badge } from '../components/ui/badge.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { getCachedScreenshot, rememberScreenshot } from '../lib/screenshot-cache.ts';
import { findLatestEventScreenshot } from '../lib/event-artifacts.ts';
import type { IslandDeliveryCard as IslandDeliveryProjection } from '../../electron/island-projector.ts';
import { IslandOfferActions, IslandOverflowBadge } from './IslandOfferCard.tsx';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-cards.css';

export interface IslandDeliveryCardProps {
  /** Projection focus card; when present it is the single source for the rendered task and merge. */
  card?: IslandDeliveryProjection | null;
  overflowCount?: number;
  onOpenQueue?: () => void;
}

function plainSummary(text: string): string {
  return text.replace(/```[^\n]*\n?/g, ' ').replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-|: ]{3,}\s*$/gm, ' ').replace(/^\s{0,3}(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, '')
    .replace(/[|*_~`]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function IslandDeliveryCard({ card, overflowCount = 0, onOpenQueue }: IslandDeliveryCardProps): JSX.Element {
  const workspace = useAppStore(state => state.workspace);
  const details = useAppStore(state => state.taskDetails);
  const companionState = useAppStore(state => state.companionState);
  const refreshTask = useAppStore(state => state.refreshTask);
  const ackDelivery = useAppStore(state => state.ackDelivery);
  const [thumbnail, setThumbnail] = useState<string | null>(null);

  const tasks = selectWorkTasks(workspace?.tasks ?? [], companionState?.homeTaskId ?? null)
    .filter(task => task.archivedAt === null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const unreadIds = companionState?.unreadTaskIds ?? [];
  const unreadTask = tasks.find(task => unreadIds.includes(task.id));
  const recentTask = tasks.find(task => task.status === 'succeeded'
    || details[task.id]?.messages.some(message => message.role === 'assistant')
    || Boolean(findLatestEventScreenshot(details[task.id]?.events ?? [])));
  const projectedTask = card ? tasks.find(task => task.id === card.taskId) : undefined;
  // A projected card wins over the local newest-unread heuristic; if its task vanished, its snapshot
  // still carries a title/summary, so never silently swap in a different delivery.
  const task = card ? (projectedTask ?? null) : (unreadTask ?? recentTask ?? null);
  const unread = Boolean(task && unreadIds.includes(task.id));
  const detail = task ? details[task.id] : undefined;
  const reply = detail?.messages.filter(message => message.role === 'assistant').at(-1)?.text;
  const summary = plainSummary(
    reply ?? card?.summary ?? task?.error ?? task?.action ?? (task ? '任务已完成。' : '还没有可预览的交付。'),
  );
  const title = task?.title ?? card?.title ?? 'Wick';
  const statusMeta = task ? getTaskStatusMeta(task) : null;

  useEffect(() => {
    if (!task || detail) return;
    void refreshTask(task.id).catch(() => {});
  }, [task?.id, detail, refreshTask]);

  const artifact = task ? findLatestEventScreenshot(detail?.events ?? []) : null;
  const cacheKey = task && artifact ? `${task.id}:${artifact.key}` : null;

  useEffect(() => {
    let active = true;
    setThumbnail(null);
    if (!task || !artifact || !cacheKey) return () => { active = false; };
    const cached = getCachedScreenshot(cacheKey);
    if (cached !== undefined) {
      setThumbnail(cached);
      return () => { active = false; };
    }
    void getDesktopApi().getTaskScreenshot({
      taskId: task.id,
      sessionId: artifact.sessionId,
      eventId: artifact.eventId,
      path: artifact.path,
    }).then(image => {
      rememberScreenshot(cacheKey, image);
      if (active) setThumbnail(image);
    }).catch(() => {});
    return () => { active = false; };
  }, [task?.id, artifact?.eventId, artifact?.path, cacheKey]);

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
    // Per-item read: opening this delivery in the workbench consumes only this task's unread mark.
    if (task && unread) void ackDelivery(task.id).catch(() => {});
    void getDesktopApi().openMainWindow({ view: 'workbench', ...(task ? { taskId: task.id } : {}) }).catch(() => {});
  };
  const dismiss = useCallback(() => {
    if (card?.external) {
      const { externalSessionId, turnId } = card.external;
      void getDesktopApi().externalSessionsAck({ externalSessionId, turnId }).catch(() => {});
      return;
    }
    void getDesktopApi().setCompanionSurface({
      action: 'dismiss_delivery',
      ...(unread && task?.id ? { clearUnreadTaskIds: [task.id] } : {}),
    }).catch(() => {});
  }, [task?.id, unread, card?.external]);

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
          <strong className="island-card-title">{title}</strong>
          {statusMeta && <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>}
        </div>
        <div className="island-queue-nav">
          {overflowCount > 0 && onOpenQueue && <IslandOverflowBadge count={overflowCount} onOpen={onOpenQueue} />}
          <button type="button" className="island-queue-button" aria-label="收起" title="收起" onClick={dismiss}>
            <X size={13} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="island-card-body">
        {card?.external ? <ExternalBrief key={card.taskId} title={title} external={card.external} island /> :
          <p className="island-card-summary" data-testid="island-delivery-summary">{summary}</p>}
        {thumbnail && (
          <button type="button" className="island-delivery-thumbnail" aria-label="预览交付物" onClick={preview}>
            <img src={thumbnail} alt="交付截图" />
          </button>
        )}
        {card?.mergedOffer && (
          <div className="island-delivery-merged-offer" data-testid="island-delivery-merged-offer">
            <div className="island-delivery-merged-head">
              <span className="island-card-status">请缨</span>
              <strong className="island-delivery-merged-title">{card.mergedOffer.title}</strong>
            </div>
            <p className="island-offer-reason">{card.mergedOffer.reason}</p>
            {card.mergedOffer.preview.trim() && (
              <p className="island-offer-preview">{card.mergedOffer.preview}</p>
            )}
            <IslandOfferActions offer={card.mergedOffer} compact />
          </div>
        )}
      </div>

      {!card?.external && <footer className="island-card-footer">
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
      </footer>}
    </section>
  );
}
