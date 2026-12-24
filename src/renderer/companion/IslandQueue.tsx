import { useState } from 'react';
import { ChevronDown, ChevronRight, Layout } from 'reicon-react';
import type { IslandFocusCard, IslandGroupedQueue, IslandProjection } from '../../electron/island-projector.ts';
import { useAppStore } from '../store/app-store.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';

function queueItems({ approvals, deliveries, offers }: IslandGroupedQueue): IslandFocusCard[] {
  return [...approvals, ...deliveries, ...offers.map(offer => ({ kind: 'offer' as const, offer }))];
}

function itemKey(item: IslandFocusCard) {
  return item.kind === 'approval' ? item.interventionKey : item.kind === 'offer' ? item.offer.offerId : item.taskId;
}

function entryTitle(item: IslandFocusCard) {
  return item.kind === 'offer' ? item.offer.title : item.title;
}

function QueueButton({ item, compact = false }: { item: IslandFocusCard; compact?: boolean }) {
  const [error, setError] = useState('');
  const label = { approval: '处理待办', delivery: '查看结果', offer: '查看提醒' }[item.kind];
  const title = entryTitle(item);
  const open = async () => {
    try {
      const state = await getDesktopApi().setCompanionSurface({ action: 'show_item', kind: item.kind, key: itemKey(item) });
      const card = state.projection.focusCard;
      if (card?.kind !== item.kind || itemKey(card) !== itemKey(item)) setError('事项已更新，请重新选择');
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };
  return (
    <button type="button" className={compact ? 'island-next-item' : 'island-grouped-item'}
      aria-label={label + ' · ' + title} onClick={() => void open()}>
      {compact && <span>{label}</span>}
      <strong className="island-grouped-item-title">{title}</strong>
      {!compact && !error && <span className="island-grouped-item-summary">{item.kind === 'offer' ? item.offer.reason : item.summary}</span>}
      {!compact && item.kind === 'delivery' && item.mergedOffer && <span className="island-grouped-item-flag">含请缨</span>}
      {error && <span role="alert">{error}</span>}
      {compact && <ChevronRight size={14} aria-hidden="true" />}
    </button>
  );
}

export function IslandQueueFooter({ count, onOpen }: { count: number; onOpen: () => void }) {
  const projection = useAppStore(state => state.companionState?.projection);
  const current = projection?.focusCard;
  const next = projection && current && count === 1 ? queueItems(projection.groupedQueue)
    .find(item => item.kind !== current.kind || itemKey(item) !== itemKey(current)) : undefined;
  return (
    <div className="island-queue-footer">
      {next && <QueueButton item={next} compact />}
      <button
        type="button" data-testid="island-overflow-badge" className="island-overflow-badge"
        aria-label={`工作简报，还有 ${count} 项待看`} onClick={onOpen}
      >
        {!next && <span>工作简报</span>}
        <span>+{count} 项</span>
      </button>
    </div>
  );
}

export function IslandGroupedQueue({ projection, onOpenTask, onOpenDelivery }: {
  projection: IslandProjection | null;
  onOpenTask: (taskId: string | null) => void;
  onOpenDelivery: (taskId: string | null) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  if (!projection) return null;
  const items = queueItems(projection.groupedQueue);
  if (!items.length) return null;
  const { approvals, deliveries, offers } = projection.groupedQueue;
  const summary = [
    approvals.length && `${approvals.length} 项待决定`,
    deliveries.length && `${deliveries.length} 份结果`,
    offers.length && `${offers.length} 条提醒`,
  ].filter(Boolean).join(' · ');
  const openSource = (item: IslandFocusCard) => {
    if (item.kind === 'offer') onOpenTask(item.offer.taskId);
    else if (item.kind === 'delivery' || item.external) onOpenDelivery(item.external ? null : item.taskId);
    else onOpenTask(item.taskId);
  };
  return (
    <section className="island-grouped-queue" data-testid="island-grouped-queue" aria-label="待看队列">
      <button type="button" className="island-grouped-queue-toggle" aria-expanded={!collapsed}
        aria-label={`工作简报，待看队列，${items.length} 项，${summary}`} onClick={() => setCollapsed(!collapsed)}>
        <strong>工作简报</strong>
        <span className="island-grouped-queue-count">{summary}</span>
        <ChevronDown size={12} className={`island-grouped-queue-chevron${collapsed ? ' is-collapsed' : ''}`} aria-hidden="true" />
      </button>
      {!collapsed && (
        <div className="island-grouped-queue-body">
          {([['approval', '审批', '等你决定'], ['delivery', '交付', '结果'], ['offer', '请缨', '提醒']] as const)
            .map(([kind, name, heading]) => {
              const group = items.filter(item => item.kind === kind);
              return group.length > 0 && (
                <div key={kind} className="island-grouped-group" role="group" aria-label={name}>
                  <div className="island-grouped-group-head">{heading}</div>
                  {group.map(item => (
                    <div className="island-grouped-row" key={itemKey(item)}>
                      <QueueButton item={item} />
                      <button type="button" className="island-queue-button" aria-label={entryTitle(item) + '：在工作台打开'}
                        title="在工作台打开" onClick={() => openSource(item)}>
                        <Layout size={13} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              );
            })}
        </div>
      )}
    </section>
  );
}
