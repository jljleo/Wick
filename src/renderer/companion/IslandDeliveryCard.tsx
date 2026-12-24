import { taskBrief } from './task-brief.tsx';
import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { cardLine } from '../../shared/brief.ts';
import { Check, ChevronDown, ChevronUp, Eye, Layout, Message } from 'reicon-react';
import { MaterialButton } from '../components/MaterialButton.tsx';
import { ExternalBrief } from '../workbench/HomeTaskRefCard.tsx';
import { latestAnswer, splitSuggestions } from '../components/TaskReply.tsx';
import { getDesktopApi } from '../lib/bridge.ts';
import { selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { Badge } from '../components/ui/badge.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { getCachedScreenshot, rememberScreenshot } from '../lib/screenshot-cache.ts';
import { findLatestEventScreenshot } from '../lib/event-artifacts.ts';
import { WickMark } from './WickMark.tsx';
import type { IslandDeliveryCard as IslandDeliveryProjection } from '../../electron/island-projector.ts';
import { IslandQueueFooter } from './IslandQueue.tsx';
import { IslandOfferActions } from './IslandOfferCard.tsx';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-cards.css';

export interface IslandDeliveryCardProps {
  /** Projection focus card; when present it is the single source for the rendered task and merge. */
  card?: IslandDeliveryProjection | null;
  overflowCount?: number;
  onOpenQueue?: () => void;
  onOpenTask?: (id: string) => void;
}

export function IslandDeliveryCard({ card, overflowCount = 0, onOpenQueue, onOpenTask }: IslandDeliveryCardProps): JSX.Element {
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
  const answer = latestAnswer(task, detail);
  const reply = answer ? splitSuggestions(answer.text).body : card?.summary;
  const { summary, report, pair, caveat } = taskBrief(task, reply);
  const sessionId = card?.external?.externalSessionId;
  const title = cardLine(task?.title ?? card?.title.replace(/^Codex(?: \d+)? · /, '') ?? 'Wick', sessionId ? 'Codex 任务' : '工作任务');
  const statusMeta = task ? getTaskStatusMeta(task) : null;

  useEffect(() => {
    if (!task || detail) return;
    void refreshTask(task.id).catch(() => {});
  }, [task?.id, detail, refreshTask]);

  const run = task?.latestRun;
  const events = detail?.events ?? [];
  const artifact = task ? findLatestEventScreenshot(run
    ? events.filter(event => event.runId === run.id && event.agentId === run.agentId) : events) : null;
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
  const collapse = useCallback(() => {
    void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      event.preventDefault();
      collapse();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [collapse]);

  return (
    <section className="island-card island-delivery-card" data-testid="island-delivery-card" aria-label="任务交付">
      <header className="island-card-header">
        <div className="island-card-heading">
          <WickMark />
          {sessionId && onOpenTask ? (
            <button className="island-task-trigger" type="button" aria-label={'查看任务 ' + title}
              onClick={() => onOpenTask('codex:' + sessionId)}>
              <strong className="island-card-title">{title}</strong><ChevronDown size={14} aria-hidden="true" />
            </button>
          ) : <strong className="island-card-title" title={title}>{title}</strong>}
          {statusMeta && <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>}
        </div>
        <div className="island-queue-nav">
          {!card?.external && (
            <button type="button" className="island-queue-button" aria-label="在工作台展开" title="在工作台展开" onClick={openWorkbench}>
              <Layout size={15} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
          {!card?.external && unread && task && (
            <button type="button" className="island-queue-button" aria-label="标为已读" title="标为已读"
              onClick={() => void getDesktopApi().setCompanionSurface({ action: 'dismiss_delivery', clearUnreadTaskIds: [task.id] }).catch(() => {})}>
              <Check size={15} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="island-queue-button" aria-label="收起" title="收起，保留未读" onClick={collapse}>
            <ChevronUp size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="island-card-body">
        {card?.external ? <ExternalBrief key={card.taskId} title={title} external={card.external} islandDispatchId={card.taskId} /> :
          <>
            <p className="island-card-summary" data-testid="island-delivery-summary">{summary}</p>
            {pair}
            {caveat && <p className="island-card-detail">{caveat}</p>}
          </>}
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

      {!card?.external && task && <footer className="island-card-footer">
        <div className="flex flex-wrap items-center gap-1">
          {answer?.text && <MaterialButton source={{ kind: 'message', taskId: task.id, messageId: answer.id }} />}
          {thumbnail && artifact && <MaterialButton source={{ kind: 'image', taskId: task.id,
            sessionId: artifact.sessionId, eventId: artifact.eventId, path: artifact.path }} />}
        </div>
        <div className="island-card-footer-group">
          <button type="button" className="island-button" onClick={followUp}>
            <Message size={12} strokeWidth={1.6} aria-hidden="true" />
            <span>继续追问</span>
          </button>
          <button type="button" className="island-button is-primary" onClick={preview}>
            <Eye size={12} strokeWidth={1.7} aria-hidden="true" />
            <span>{report ? '完整报告' : '直接预览'}</span>
          </button>
        </div>
      </footer>}
      {overflowCount > 0 && onOpenQueue && <IslandQueueFooter count={overflowCount} onOpen={onOpenQueue} />}
    </section>
  );
}
