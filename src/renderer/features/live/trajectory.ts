import type { AgentStoredEvent } from '../../../agent-contract.ts';
import type { BrowserTarget, LiveViewFrame } from '../../../electron/contract.ts';

export type BrowserActionInfo = NonNullable<AgentStoredEvent['browserAction']>;

export interface StageSize {
  width: number;
  height: number;
}

export interface ContainedRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MappedPoint {
  x: number;
  y: number;
  normX: number;
  normY: number;
  rect: ContainedRect;
  clamped: boolean;
}

export interface TrajectoryPoint {
  eventId: number;
  name: BrowserActionInfo['name'];
  outcome: 'completed' | 'failed';
  code: string | null;
  summary: string;
  x: number;
  y: number;
  at: string;
  isClick: boolean;
}

export interface TrajectoryFailure {
  eventId: number;
  name: BrowserActionInfo['name'];
  code: string;
  summary: string;
  at: string;
}

export interface TrajectoryReset {
  eventId: number;
  name: 'navigate' | 'scroll' | 'submit';
  at: string;
}

export interface TrajectoryState {
  points: TrajectoryPoint[];
  fadingPoints: TrajectoryPoint[];
  reset: TrajectoryReset | null;
  latestAction: (BrowserActionInfo & { eventId: number; at: string }) | null;
  latestFailure: TrajectoryFailure | null;
}

export interface RegisteredScreenshot {
  sessionId: string;
  eventId: number;
  path: string;
  at: string;
  browserId?: string;
  tabId?: number;
}

export const browserActionLabels: Record<BrowserActionInfo['name'], string> = {
  list_tabs: '查看标签',
  open_tab: '新开标签',
  focus_tab: '切换标签',
  navigate: '导航',
  observe: '观察页面',
  click: '点击',
  fill: '输入',
  press: '按键',
  scroll: '滚动',
  wait_for: '等待',
};

const ACTION_VERB_PREFIXES: Partial<Record<BrowserActionInfo['name'], readonly string[]>> = {
  fill: ['输入', '填写'],
};

/**
 * Formats the step pill beside the cursor without repeating the action verb prefix.
 */
export function formatTrajectoryStepLabel(name: BrowserActionInfo['name'], summary: string): string {
  const label = browserActionLabels[name];
  let stripped = summary.trim();
  const candidates = ACTION_VERB_PREFIXES[name] ?? [label];
  for (const prefix of candidates) {
    if (stripped.startsWith(prefix)) {
      stripped = stripped.slice(prefix.length).replace(/^[\s·:：-]+/, '').trim();
      break;
    }
  }
  return stripped ? `${label} · ${stripped}` : label;
}

const DEFAULT_MAX_POINTS = 8;

function positiveFinite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Computes the rendered rectangle for `object-fit: contain` content inside a stage.
 */
export function computeContainedRect(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number,
  imageHeight: number,
): ContainedRect | null {
  if (!positiveFinite(stageWidth) || !positiveFinite(stageHeight)
    || !positiveFinite(imageWidth) || !positiveFinite(imageHeight)) {
    return null;
  }
  const stageAspect = stageWidth / stageHeight;
  const imageAspect = imageWidth / imageHeight;
  if (imageAspect > stageAspect) {
    const height = stageWidth / imageAspect;
    return {
      left: 0,
      top: (stageHeight - height) / 2,
      width: stageWidth,
      height,
    };
  }
  const width = stageHeight * imageAspect;
  return {
    left: (stageWidth - width) / 2,
    top: 0,
    width,
    height: stageHeight,
  };
}

/**
 * Maps browser viewport coordinates into rendered stage pixels, accounting for frame scaling and letterboxing.
 */
export function mapViewportPointToStage(
  point: { x: number; y: number },
  frame: Pick<LiveViewFrame, 'width' | 'height' | 'viewport'>,
  stage: StageSize,
): MappedPoint | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const imgW = positiveFinite(frame.width) ? frame.width : frame.viewport.width;
  const imgH = positiveFinite(frame.height) ? frame.height : frame.viewport.height;
  const vpW = positiveFinite(frame.viewport.width) ? frame.viewport.width : imgW;
  const vpH = positiveFinite(frame.viewport.height) ? frame.viewport.height : imgH;
  if (!positiveFinite(vpW) || !positiveFinite(vpH)) return null;

  const rect = computeContainedRect(stage.width, stage.height, imgW, imgH);
  if (!rect) return null;

  const pageScale = positiveFinite(frame.viewport.scale) ? frame.viewport.scale : 1;
  const offsetTop = Number.isFinite(frame.viewport.offsetTop) ? frame.viewport.offsetTop : 0;
  const scaledX = point.x * pageScale;
  const scaledY = point.y * pageScale + offsetTop;
  const normX = Math.min(1, Math.max(0, scaledX / vpW));
  const normY = Math.min(1, Math.max(0, scaledY / vpH));
  const clamped = scaledX < 0 || scaledX > vpW || scaledY < 0 || scaledY > vpH;

  return {
    x: rect.left + normX * rect.width,
    y: rect.top + normY * rect.height,
    normX,
    normY,
    rect,
    clamped,
  };
}

/**
 * Extracts spatial cursor trajectory points and the latest failure status from stored events.
 */
export function extractTrajectory(
  events: readonly AgentStoredEvent[],
  options?: { runId?: string | null; target?: BrowserTarget | null; maxPoints?: number },
): TrajectoryState {
  if (!events.length) {
    return { points: [], fadingPoints: [], reset: null, latestAction: null, latestFailure: null };
  }
  const sorted = [...events].sort((a, b) => a.id - b.id);
  const requestedRunId = options?.runId ?? null;

  let activeRunId: string | null = null;
  if (requestedRunId && sorted.some(event => event.runId === requestedRunId)) {
    activeRunId = requestedRunId;
  } else {
    for (let index = sorted.length - 1; index >= 0; index -= 1) {
      const candidate = sorted[index]!;
      if (candidate.browserAction && candidate.runId) {
        activeRunId = candidate.runId;
        break;
      }
    }
  }

  const scoped = activeRunId ? sorted.filter(event => event.runId === activeRunId) : sorted;
  const target = options?.target ?? null;
  const maxPoints = options?.maxPoints && options.maxPoints > 0 ? options.maxPoints : DEFAULT_MAX_POINTS;

  let points: TrajectoryPoint[] = [];
  let fadingPoints: TrajectoryPoint[] = [];
  let reset: TrajectoryReset | null = null;
  let latestAction: (BrowserActionInfo & { eventId: number; at: string }) | null = null;
  let latestFailure: TrajectoryFailure | null = null;
  let pendingSubmitNavigation = false;

  for (const event of scoped) {
    const action = event.browserAction;
    if (!action) continue;
    if (target && action.browserId !== undefined && action.tabId !== undefined
      && (action.browserId !== target.browserId || action.tabId !== target.tabId)) {
      continue;
    }

    latestAction = { ...action, eventId: event.id, at: event.at };

    if (action.outcome === 'failed') {
      latestFailure = {
        eventId: event.id,
        name: action.name,
        code: action.code?.trim() || 'ACTION_FAILED',
        summary: action.summary,
        at: event.at,
      };
    } else if (action.outcome === 'completed') {
      latestFailure = null;
    }

    if (action.name === 'navigate' || action.name === 'scroll') {
      pendingSubmitNavigation = false;
      if (points.length > 0) {
        fadingPoints = points;
        points = [];
        reset = { eventId: event.id, name: action.name, at: event.at };
      }
    } else if (action.name === 'observe' && pendingSubmitNavigation) {
      pendingSubmitNavigation = false;
      if (points.length > 0) {
        fadingPoints = points;
        points = [];
        reset = { eventId: event.id, name: 'submit', at: event.at };
      }
    }

    if (typeof action.x === 'number' && Number.isFinite(action.x)
      && typeof action.y === 'number' && Number.isFinite(action.y)) {
      fadingPoints = [];
      reset = null;
      pendingSubmitNavigation = action.outcome === 'completed'
        && action.name === 'fill'
        && /(?:并提交|submit)/i.test(action.summary);
      points.push({
        eventId: event.id,
        name: action.name,
        outcome: action.outcome,
        code: action.code ?? null,
        summary: action.summary,
        x: action.x,
        y: action.y,
        at: event.at,
        isClick: action.name === 'click' || action.name === 'fill',
      });
      if (points.length > maxPoints) {
        points = points.slice(-maxPoints);
      }
    } else if (
      action.outcome === 'completed'
      && action.name === 'press'
      && /\benter\b/i.test(action.summary)
      && points.length > 0
    ) {
      pendingSubmitNavigation = true;
    }
  }

  return { points, fadingPoints, reset, latestAction, latestFailure };
}

/**
 * Returns the latest registered static screenshot metadata from task events.
 * When `target` is specified, only screenshots explicitly attributed to that browser tab match.
 */
export function latestRegisteredScreenshot(
  events: readonly AgentStoredEvent[],
  sessionIds?: ReadonlySet<string>,
  target?: BrowserTarget | null,
): RegisteredScreenshot | null {
  const sorted = [...events].sort((a, b) => a.id - b.id);
  const pickFrom = (list: readonly AgentStoredEvent[]): RegisteredScreenshot | null => {
    let latest: RegisteredScreenshot | null = null;
    for (const event of list) {
      if (event.browserAction?.screenshot) {
        const { browserId, tabId } = event.browserAction;
        if (!target || (browserId === target.browserId && tabId === target.tabId)) {
          latest = {
            sessionId: event.agentId,
            eventId: event.id,
            path: event.browserAction.screenshot,
            at: event.at,
            ...(browserId ? { browserId } : {}),
            ...(tabId !== undefined ? { tabId } : {}),
          };
        }
      }
      if (!target) {
        for (const path of event.browser?.screenshots ?? []) {
          latest = {
            sessionId: event.agentId,
            eventId: event.id,
            path,
            at: event.at,
          };
        }
      }
    }
    return latest;
  };

  if (sessionIds && sessionIds.size > 0) {
    const matched = pickFrom(sorted.filter(event => sessionIds.has(event.agentId)));
    if (matched) return matched;
  }
  return pickFrom(sorted);
}

/**
 * Returns the most recent browser target referenced by stored browser actions.
 */
export function latestActionTarget(events: readonly AgentStoredEvent[]): BrowserTarget | null {
  const sorted = [...events].sort((a, b) => a.id - b.id);
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const action = sorted[index]!.browserAction;
    if (action?.browserId && action.tabId !== undefined) {
      return { browserId: action.browserId, tabId: action.tabId };
    }
  }
  return null;
}
