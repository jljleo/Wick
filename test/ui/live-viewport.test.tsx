import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveViewEvent, LiveViewFrame } from '../../src/electron/contract.ts';
import type { AgentStoredEvent } from '../../src/agent-contract.ts';
import type { BrowserTreeSnapshot } from '../../src/browser-bridge-contract.ts';
import { LiveViewport } from '../../src/renderer/features/live/LiveViewport.tsx';
import {
  computeContainedRect,
  extractTrajectory,
  mapViewportPointToStage,
} from '../../src/renderer/features/live/trajectory.ts';
import type { TaskDetail, TaskSummary } from '../../src/workspace-contract.ts';
import { at, finishedTask, ids, waitingTask } from './data.ts';
import { mockApi } from './mock-api.ts';

const RUN_ID = '11111111-1111-4111-8111-111111111111';

function sampleFrame(overrides: Partial<LiveViewFrame> = {}): LiveViewFrame {
  return {
    taskId: ids.task,
    browserId: 'chrome-main',
    tabId: 7,
    data: 'aGVsbG8=',
    width: 1280,
    height: 720,
    viewport: { width: 1280, height: 720, offsetTop: 0, scale: 1 },
    at: 1000,
    ...overrides,
  };
}

function browserEvent(
  id: number,
  action: NonNullable<AgentStoredEvent['browserAction']>,
  overrides: Partial<AgentStoredEvent> = {},
): AgentStoredEvent {
  return {
    id,
    agentId: ids.session,
    runId: RUN_ID,
    at,
    kind: 'status',
    text: action.summary,
    exitCode: action.outcome === 'failed' ? 1 : 0,
    browserAction: action,
    ...overrides,
  };
}

function renderViewport(props: {
  task?: TaskSummary;
  detail?: TaskDetail;
  browserTree?: BrowserTreeSnapshot;
}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const task = props.task ?? {
    ...structuredClone(waitingTask),
    status: 'running',
    latestRun: {
      id: RUN_ID,
      agentId: ids.session,
      senderAgentId: null,
      status: 'running',
      text: '打开目标页',
      result: null,
      error: null,
      startedAt: at,
      finishedAt: null,
    },
  };
  return render(
    <QueryClientProvider client={client}>
      <LiveViewport task={task} detail={props.detail} browserTree={props.browserTree} />
    </QueryClientProvider>,
  );
}

describe('trajectory mapping and extraction', () => {
  it('computes contained image rects across matching, wide letterbox, and tall pillarbox stages', () => {
    expect(computeContainedRect(1280, 720, 1280, 720)).toEqual({ left: 0, top: 0, width: 1280, height: 720 });
    expect(computeContainedRect(800, 600, 1280, 720)).toEqual({ left: 0, top: 75, width: 800, height: 450 });
    expect(computeContainedRect(1200, 600, 800, 600)).toEqual({ left: 200, top: 0, width: 800, height: 600 });
    expect(computeContainedRect(0, 600, 800, 600)).toBeNull();
  });

  it('maps scaled and letterboxed viewport coordinates accurately and clamps out-of-bounds points', () => {
    const scaledFrame = sampleFrame({
      width: 1280,
      height: 720,
      viewport: { width: 1920, height: 1080, offsetTop: 0, scale: 1 },
    });
    const mapped = mapViewportPointToStage({ x: 960, y: 540 }, scaledFrame, { width: 800, height: 600 });
    expect(mapped).toEqual({
      x: 400,
      y: 300,
      normX: 0.5,
      normY: 0.5,
      rect: { left: 0, top: 75, width: 800, height: 450 },
      clamped: false,
    });

    const zoomFrame = sampleFrame({
      width: 1000,
      height: 800,
      viewport: { width: 1000, height: 800, offsetTop: 40, scale: 2 },
    });
    const zoomed = mapViewportPointToStage({ x: 200, y: 100 }, zoomFrame, { width: 500, height: 400 });
    expect(zoomed).toMatchObject({ x: 200, y: 120, clamped: false });

    const clamped = mapViewportPointToStage({ x: 3000, y: -50 }, scaledFrame, { width: 1200, height: 600 });
    expect(clamped?.clamped).toBe(true);
    expect(clamped?.normX).toBe(1);
    expect(clamped?.normY).toBe(0);
    expect(clamped?.rect.left).toBeCloseTo(66.666, 2);
  });

  it('accumulates coordinates, resets on navigate/scroll, filters foreign tabs, and surfaces failure code', () => {
    const events: AgentStoredEvent[] = [
      browserEvent(1, { name: 'fill', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '输入关键词', x: 100, y: 80 }),
      browserEvent(2, { name: 'click', browserId: 'chrome-main', tabId: 99, outcome: 'completed', summary: '别的标签', x: 999, y: 999 }),
      browserEvent(3, { name: 'navigate', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '打开结果页' }),
      browserEvent(4, { name: 'click', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '点击详情', x: 320, y: 240 }),
      browserEvent(5, { name: 'scroll', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '向下滚动' }),
    ];
    const afterScroll = extractTrajectory(events, { runId: RUN_ID, target: { browserId: 'chrome-main', tabId: 7 } });
    expect(afterScroll.points).toEqual([]);
    expect(afterScroll.fadingPoints.map(point => point.eventId)).toEqual([4]);
    expect(afterScroll.reset).toMatchObject({ eventId: 5, name: 'scroll' });

    const withFailure = extractTrajectory([
      ...events,
      browserEvent(6, {
        name: 'click',
        browserId: 'chrome-main',
        tabId: 7,
        outcome: 'failed',
        code: 'TARGET_DETACHED',
        summary: '按钮已消失',
        x: 410,
        y: 310,
      }),
    ], { runId: RUN_ID, target: { browserId: 'chrome-main', tabId: 7 } });
    expect(withFailure.points.map(point => point.eventId)).toEqual([6]);
    expect(withFailure.latestFailure).toMatchObject({ code: 'TARGET_DETACHED', summary: '按钮已消失' });

    const recovered = extractTrajectory([
      ...events,
      browserEvent(6, { name: 'click', browserId: 'chrome-main', tabId: 7, outcome: 'failed', code: 'TARGET_DETACHED', summary: '失败', x: 410, y: 310 }),
      browserEvent(7, { name: 'click', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '重试成功', x: 420, y: 320 }),
    ], { runId: RUN_ID, target: { browserId: 'chrome-main', tabId: 7 } });
    expect(recovered.latestFailure).toBeNull();
    expect(recovered.points.map(point => point.eventId)).toEqual([6, 7]);
  });
});

describe('LiveViewport component', () => {
  const OriginalResizeObserver = globalThis.ResizeObserver;
  let liveListener: ((event: LiveViewEvent) => void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    liveListener = null;
    mockApi.subscribeLiveView.mockResolvedValue({ status: 'idle' });
    mockApi.unsubscribeLiveView.mockResolvedValue(undefined);
    mockApi.focusBrowserTab.mockResolvedValue(undefined);
    mockApi.onLiveView.mockImplementation(listener => {
      liveListener = listener;
      return () => {
        if (liveListener === listener) liveListener = null;
      };
    });
  });

  afterEach(() => {
    globalThis.ResizeObserver = OriginalResizeObserver;
    vi.useRealTimers();
  });

  it('subscribes cleanly, ignores foreign tasks, renders live frame and focuses browser tab', async () => {
    const user = userEvent.setup();
    const browserTree: BrowserTreeSnapshot = {
      running: true,
      port: 37219,
      error: null,
      browsers: [{
        browserId: 'chrome-main',
        browserName: 'Chrome',
        connectedAt: 1,
        tabs: [{
          tabId: 7,
          windowId: 1,
          title: '百度一下',
          url: 'https://www.baidu.com/',
          active: true,
          pinned: false,
          debuggerAttached: true,
        }],
      }],
    };
    const { unmount } = renderViewport({ browserTree });
    await waitFor(() => expect(mockApi.subscribeLiveView).toHaveBeenCalledWith({ taskId: ids.task }));
    expect(screen.getByText('实时画面尚未接入')).toBeInTheDocument();

    act(() => {
      liveListener?.({ kind: 'frame', ...sampleFrame({ taskId: ids.task2 }) });
    });
    expect(screen.queryByRole('img', { name: '受控浏览器实时画面' })).not.toBeInTheDocument();

    act(() => {
      liveListener?.({ kind: 'frame', ...sampleFrame() });
    });
    const img = await screen.findByRole('img', { name: '受控浏览器实时画面' });
    expect(img).toHaveAttribute('src', 'data:image/jpeg;base64,aGVsbG8=');
    expect(screen.getByText('实时')).toBeInTheDocument();
    expect(screen.getByText('Chrome · https://www.baidu.com/')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '在浏览器打开' }));
    expect(mockApi.focusBrowserTab).toHaveBeenCalledWith({ browserId: 'chrome-main', tabId: 7 });

    unmount();
    expect(mockApi.unsubscribeLiveView).toHaveBeenCalledWith({ taskId: ids.task });
  });

  it('labels frozen and paused states explicitly while preserving the last frame', async () => {
    mockApi.subscribeLiveView.mockResolvedValue({
      status: 'frozen',
      browserId: 'chrome-main',
      tabId: 7,
      lastFrame: sampleFrame(),
    });
    const browserTree: BrowserTreeSnapshot = {
      running: true,
      port: 37219,
      error: null,
      browsers: [{
        browserId: 'chrome-main',
        browserName: 'Chrome',
        connectedAt: 1,
        tabs: [{
          tabId: 7,
          windowId: 1,
          title: '后台标签',
          url: 'https://example.com',
          active: false,
          pinned: false,
          debuggerAttached: false,
        }],
      }],
    };
    const { rerender } = renderViewport({
      task: { ...structuredClone(finishedTask), id: ids.task, paused: false },
      browserTree,
    });
    await screen.findByRole('img', { name: '受控浏览器实时画面' });
    expect(screen.getByText('画面已定格')).toBeInTheDocument();

    act(() => {
      liveListener?.({ kind: 'state', taskId: ids.task, status: 'live', browserId: 'chrome-main', tabId: 7 });
    });
    expect(screen.getByText('画面暂停')).toBeInTheDocument();

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport
          task={{ ...structuredClone(waitingTask), paused: true, status: 'paused' }}
          browserTree={browserTree}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText('画面暂停')).toBeInTheDocument();
  });

  it('falls back to registered PNG screenshots and rejects non-PNG image sources', async () => {
    const user = userEvent.setup();
    const detail: TaskDetail = {
      task: structuredClone(finishedTask),
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [{
        id: 42,
        agentId: ids.session,
        runId: RUN_ID,
        at,
        kind: 'change',
        text: '静态截图已保存',
        exitCode: 0,
        browserAction: {
          name: 'observe',
          browserId: 'chrome-main',
          tabId: 7,
          outcome: 'completed',
          summary: '已保存截图',
          screenshot: 'shot.png',
        },
      }],
    };
    mockApi.subscribeLiveView.mockResolvedValue({ status: 'idle' });
    mockApi.getTaskScreenshot
      .mockResolvedValueOnce('https://example.com/evil.png')
      .mockResolvedValueOnce('data:image/png;base64,iVBORw0KGgo=');

    renderViewport({
      task: { ...structuredClone(finishedTask), id: ids.task },
      detail,
    });
    const loadButton = await screen.findByRole('button', { name: '查看静态截图' });
    expect(screen.getByText('实时画面尚未接入')).toBeInTheDocument();

    await user.click(loadButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('截图格式不受支持');
    expect(screen.queryByRole('img', { name: '实际浏览器静态截图' })).not.toBeInTheDocument();

    await user.click(loadButton);
    const img = await screen.findByRole('img', { name: '实际浏览器静态截图' });
    expect(img).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
  });

  it('draws trajectory cursor, dashed path, ripple, failure code, and clears after navigate or scroll', async () => {
    globalThis.ResizeObserver = class MockResizeObserver {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        this.callback([{
          target,
          contentRect: { width: 800, height: 600, x: 0, y: 0, top: 0, left: 0, bottom: 600, right: 800 } as DOMRectReadOnly,
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        }], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    };

    mockApi.subscribeLiveView.mockResolvedValue({
      status: 'live',
      browserId: 'chrome-main',
      tabId: 7,
      lastFrame: sampleFrame({
        width: 1280,
        height: 720,
        viewport: { width: 1280, height: 720, offsetTop: 0, scale: 1 },
      }),
    });

    const baseTask: TaskSummary = {
      ...structuredClone(waitingTask),
      status: 'running',
      latestRun: {
        id: RUN_ID,
        agentId: ids.session,
        senderAgentId: null,
        status: 'running',
        text: '执行检索',
        result: null,
        error: null,
        startedAt: at,
        finishedAt: null,
      },
    };
    const detail1: TaskDetail = {
      task: baseTask,
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [
        browserEvent(1, { name: 'fill', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '输入关键词', x: 320, y: 180 }),
        browserEvent(2, {
          name: 'click',
          browserId: 'chrome-main',
          tabId: 7,
          outcome: 'failed',
          code: 'ELEMENT_OBSCURED',
          summary: '点击百度一下',
          x: 640,
          y: 360,
        }),
      ],
    };

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <LiveViewport task={baseTask} detail={detail1} />
      </QueryClientProvider>,
    );

    const overlay = await screen.findByTestId('live-trajectory-overlay');
    const cursor = screen.getByTestId('trajectory-cursor');
    expect(cursor).toHaveStyle({ left: '400px', top: '300px' });
    expect(screen.getByTestId('trajectory-ripple')).toHaveStyle({ left: '400px', top: '300px' });
    expect(within(overlay).getByText('点击 · 点击百度一下')).toBeInTheDocument();
    const polyline = overlay.querySelector('polyline');
    expect(polyline).toHaveAttribute('stroke', '#7253ec');
    expect(polyline).toHaveAttribute('stroke-dasharray', '6 4');
    expect(screen.getByTestId('live-failure-badge')).toHaveTextContent('[ELEMENT_OBSCURED]');

    vi.useFakeTimers();
    const detail2: TaskDetail = {
      ...detail1,
      events: [
        ...detail1.events,
        browserEvent(3, { name: 'navigate', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '进入结果页' }),
      ],
    };
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport task={baseTask} detail={detail2} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('live-trajectory-overlay')).toHaveClass('live-viewport__trail--fading');
    expect(screen.queryByTestId('trajectory-cursor')).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByTestId('live-trajectory-overlay')).not.toBeInTheDocument();

    // Verify reduced motion clears prior trajectory immediately without fading.
    document.documentElement.dataset.reduceMotion = 'true';
    const detail3: TaskDetail = {
      ...detail2,
      events: [
        ...detail2.events,
        browserEvent(4, { name: 'click', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '打开条目', x: 640, y: 360 }),
      ],
    };
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport task={baseTask} detail={detail3} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('trajectory-cursor')).toBeInTheDocument();

    const detail4: TaskDetail = {
      ...detail3,
      events: [
        ...detail3.events,
        browserEvent(5, { name: 'scroll', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '滚动页面' }),
      ],
    };
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport task={baseTask} detail={detail4} />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId('live-trajectory-overlay')).not.toBeInTheDocument();
  });
});
