import type { TaskDetail } from '../../storage/workspace-contract.ts';

export type StoredTaskEvent = TaskDetail['events'][number];

export type EventScreenshot = {
  key: string;
  sessionId: string;
  eventId: number;
  path: string;
};

const ACTION_OUTCOME_LABELS: Record<string, string> = {
  completed: '已完成',
  failed: '失败',
};

/** 汇总单条事件携带的可读取静态截图（兼容浏览器动作截图与持久化看屏附件）。 */
export function extractEventScreenshots(event: StoredTaskEvent): EventScreenshot[] {
  const items: EventScreenshot[] = [];
  const browserPath = event.browserAction?.screenshot;
  if (browserPath) {
    items.push({
      key: `${event.agentId}:${event.id}:browser:${browserPath}`,
      sessionId: event.agentId,
      eventId: event.id,
      path: browserPath,
    });
  }
  for (const attachment of event.screenAttachments ?? []) {
    if (!attachment.path) continue;
    items.push({
      key: `${event.agentId}:${event.id}:screen:${attachment.id}:${attachment.path}`,
      sessionId: event.agentId,
      eventId: event.id,
      path: attachment.path,
    });
  }
  return items;
}

/** 从按时间正序排列的事件流中取最新一张可读取截图。 */
export function findLatestEventScreenshot(events: StoredTaskEvent[]): EventScreenshot | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const screenshots = extractEventScreenshots(events[index]!);
    if (screenshots.length) return screenshots.at(-1)!;
  }
  return null;
}

export function countEventScreenshots(events: StoredTaskEvent[]): number {
  return events.reduce((count, event) => count + extractEventScreenshots(event).length, 0);
}

/** 空文本事件也可能携带动作证据或临时图片，过滤轨迹时不能只看 text。 */
export function hasRenderableEventTrace(event: StoredTaskEvent): boolean {
  return Boolean(event.text.trim() || event.browserAction || event.screenAttachments?.length);
}

/** 返回渲染在时间轴行尾的能力动作状态徽标（后续 Wave 4/5 桌面与本地能力在此扩展）。 */
export function formatEventActionBadge(event: StoredTaskEvent): string | null {
  if (event.browserAction) {
    const label = ACTION_OUTCOME_LABELS[event.browserAction.outcome] ?? event.browserAction.outcome;
    return `浏览器 · ${label}`;
  }
  return null;
}
