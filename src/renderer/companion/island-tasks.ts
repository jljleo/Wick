import { cardLine } from '../../shared/brief.ts';
import type { IslandDeliveryCard, IslandProjection } from '../../electron/island-projector.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { needsOutcomeReview } from '../store/app-store.ts';
import { groupReceipts } from './island-receipts.ts';

type Receipt = NonNullable<IslandProjection['externalReceipts']>[number];
type TaskFace = { id: string; title: string; status: string; unread: boolean };
export type LocalCard = TaskFace & { kind: 'task'; task: TaskSummary };
export type CodexCard = TaskFace & {
  kind: 'codex';
  sessionId: string;
  receipts: Receipt[];
  delivery?: IslandDeliveryCard;
};
export type TaskCard = LocalCard | CodexCard;

export function taskCards(tasks: TaskSummary[], projection?: IslandProjection, unread: string[] = []): TaskCard[] {
  const external = new Map<string, CodexCard>();
  for (const { sessionId, items } of groupReceipts(projection?.externalReceipts)) {
    const active = items[0]!;
    const problem = items.find(item => item.executionFailure || item.unreachable || ['unknown', 'failed'].includes(item.receiptState));
    const status = problem?.executionFailure === 'interrupted' ? '已中断'
      : problem?.executionFailure ? '执行失败' : problem?.unreachable ? '连接断开'
      : problem?.receiptState === 'unknown' ? '投递未确认' : problem ? '投递失败'
      : items.some(item => item.checkingEvidence) ? '核对中'
      : items.some(item => item.receiptState === 'queued') ? '已排队' : '执行中';
    external.set(sessionId, {
      id: 'codex:' + sessionId, kind: 'codex', sessionId, receipts: items, status, unread: false,
      title: cardLine(active.title || active.userRawText, 'Codex 任务'),
    });
  }
  // A just-read current turn takes precedence over older unread turns of the same session.
  for (const delivery of [projection?.recentExternalDelivery, ...(projection?.groupedQueue.deliveries ?? [])]) {
    if (!delivery?.external) continue;
    const { externalSessionId: sessionId, verification } = delivery.external;
    const current = external.get(sessionId);
    if (current?.delivery) continue;
    const title = cardLine(delivery.title.replace(/^Codex(?: \d+)? · /, ''), 'Codex 任务');
    if (current) {
      current.delivery = delivery;
      current.unread = !verification.read;
    } else {
      external.set(sessionId, { id: 'codex:' + sessionId, kind: 'codex', sessionId, receipts: [], delivery, title,
        status: delivery.status === 'interrupted' ? '已中断' : delivery.status === 'failed' ? '执行失败'
          : verification.needsUserDecision.some(choice => choice !== '是否需要进一步验证') ? '待决定' : verification.read ? '已完成' : '待查看',
        unread: !verification.read });
    }
  }
  const cards: TaskCard[] = [...external.values()];
  for (const task of tasks) {
    const isUnread = unread.includes(task.id);
    const status = task.pending.length ? '待确认' : isUnread && task.status === 'succeeded' && !needsOutcomeReview(task)
      ? '待查看' : getTaskStatusMeta(task).label;
    cards.push({ kind: 'task', task, id: task.id, title: cardLine(task.title, '工作任务'), status, unread: isUnread });
  }
  for (const same of Map.groupBy(cards, item => item.title).values()) {
    if (same.length < 2) continue;
    const byProject = Map.groupBy(same, item => item.kind === 'codex'
      ? item.delivery?.external?.projectName || item.receipts[0]?.projectPath.split('/').filter(Boolean).at(-1)
      : undefined);
    for (const [project, items] of byProject) {
      for (const item of items) {
        const key = item.kind === 'codex' ? item.sessionId : item.id;
        item.title += ' · ' + (items.length === 1 && project ? project : key.slice(0, 6));
      }
    }
  }
  const rank = (item: TaskCard) => item.kind === 'codex'
    ? (item.receipts.length || item.unread ? 0 : 1)
    : item.task.pending.length || item.unread || needsOutcomeReview(item.task)
      || !['succeeded', 'cancelled', 'idle'].includes(item.task.status) ? 0 : 1;
  return cards.sort((a, b) => rank(a) - rank(b));
}

export function mobileCheckSource(card: CodexCard) {
  return card.delivery?.status === 'succeeded' && !card.receipts.length && card.delivery.external?.canVerifyMobile
    ? card.delivery.taskId : null;
}
