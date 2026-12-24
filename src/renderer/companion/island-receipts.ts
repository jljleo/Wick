import type { IslandProjection } from '../../electron/island-projector.ts';

export function groupReceipts(receipts: IslandProjection['externalReceipts'] = []) {
  const groups = Map.groupBy(receipts, item => item.externalSessionId);
  return Array.from(groups, ([sessionId, items], index) => {
    const { executor, sessionNumber } = items[0]!;
    const number = sessionNumber ?? (groups.size > 1 ? index + 1 : null);
    return { sessionId, items, label: number ? `${executor} ${number}` : executor };
  });
}
