import type { TaskDetail } from '../../storage/workspace-contract.ts';

export type StoredTaskEvent = TaskDetail['events'][number];

export type EventScreenshot = {
  key: string;
  sessionId: string;
  eventId: number;
  path: string;
};

/** One managed Artifact or modified Folder Grant file produced by a Run. */
export type EventFileArtifact = {
  key: string;
  sessionId: string;
  eventId: number;
  path: string;
  action: 'write' | 'edit' | 'move' | 'command';
  scope: 'artifact' | 'grant';
  backupId?: string;
};

const FILE_ARTIFACT_ACTIONS = new Set(['write', 'edit', 'move']);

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

/** 汇总单条事件产生的本地文件产物：受管新建文件、已修改的授权文件夹文件和截断命令日志。 */
export function extractEventFileArtifacts(event: StoredTaskEvent): EventFileArtifact[] {
  const items: EventFileArtifact[] = [];
  const action = event.localFileAction;
  if (action && action.outcome === 'completed' && FILE_ARTIFACT_ACTIONS.has(action.action)) {
    const scope = action.scope ?? 'artifact';
    const path = scope === 'grant' ? action.absolutePath : action.path;
    if (path) {
      items.push({
        key: `${event.agentId}:${event.id}:file:${action.action}:${path}:${action.backupId ?? ''}`,
        sessionId: event.agentId,
        eventId: event.id,
        path,
        action: action.action as EventFileArtifact['action'],
        scope,
        ...(action.backupId ? { backupId: action.backupId } : {}),
      });
    }
  }
  // A truncated command keeps its full output as a task-relative managed artifact. It belongs in
  // the same gallery as fs_* products so the user can reveal/preview it without opening Finder.
  const command = event.commandAction;
  if (command?.truncated && command.logPath) {
    items.push({
      key: `${event.agentId}:${event.id}:command:${command.logPath}`,
      sessionId: event.agentId,
      eventId: event.id,
      path: command.logPath,
      action: 'command',
      scope: 'artifact',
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

/** File-only Runs still need the artifact gallery even when they produced no screenshots. */
export function countEventFileArtifacts(events: StoredTaskEvent[]): number {
  return events.reduce((count, event) => count + extractEventFileArtifacts(event).length, 0);
}

/** 空文本事件也可能携带动作证据或临时图片，过滤轨迹时不能只看 text。 */
export function hasRenderableEventTrace(event: StoredTaskEvent): boolean {
  return Boolean(event.text.trim() || event.browserAction || event.screenAttachments?.length
    || event.localFileAction || event.commandAction);
}

/** 返回渲染在时间轴行尾的能力动作状态徽标。 */
export function formatEventActionBadge(event: StoredTaskEvent): string | null {
  if (event.browserAction) {
    const label = ACTION_OUTCOME_LABELS[event.browserAction.outcome] ?? event.browserAction.outcome;
    return `浏览器 · ${label}`;
  }
  if (event.commandAction) {
    return `命令 · 退出码 ${event.commandAction.exitCode ?? '无'}`;
  }
  if (event.localFileAction) {
    const label = ACTION_OUTCOME_LABELS[event.localFileAction.outcome] ?? event.localFileAction.outcome;
    return `本地文件 · ${label}`;
  }
  return null;
}
