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
  formatTrajectoryStepLabel,
  latestRegisteredScreenshot,
  mapViewportPointToStage,
} from '../../src/renderer/features/live/trajectory.ts';
import { useShell } from '../../src/renderer/stores/shell.ts';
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

  it('scopes latestRegisteredScreenshot to explicit target attribution', () => {
    const events: AgentStoredEvent[] = [
      browserEvent(1, {
        name: 'observe',
        browserId: 'chrome-main',
        tabId: 7,
        outcome: 'completed',
        summary: 'A 标签截图',
        screenshot: 'tab-a.png',
      }),
      {
        id: 2,
        agentId: ids.session,
        runId: RUN_ID,
        at,
        kind: 'browser',
        text: '旧式无归属截图',
        exitCode: 0,
        browser: {
          executionId: RUN_ID,
          workerId: ids.session,
          session: 'research',
          phase: 'finished',
          outcome: 'completed',
          screenshots: ['legacy.png'],
          truncated: false,
        },
      },
    ];

    expect(latestRegisteredScreenshot(events)?.path).toBe('legacy.png');
    expect(latestRegisteredScreenshot(events, new Set([ids.session]), { browserId: 'chrome-main', tabId: 7 })).toMatchObject({
      path: 'tab-a.png',
      browserId: 'chrome-main',
      tabId: 7,
    });
    expect(latestRegisteredScreenshot(events, new Set([ids.session]), { browserId: 'chrome-main', tabId: 99 })).toBeNull();
  });
});

describe('LiveViewport component', () => {
  const OriginalResizeObserver = globalThis.ResizeObserver;
  let liveListener: ((event: LiveViewEvent) => void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    useShell.setState({ selectedTarget: null });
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

  it('embeds injected window chrome and canvas commands without the legacy address bar', async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <LiveViewport
          task={structuredClone(waitingTask)}
          chromeLeading={<h1 id="task-space-title">统一顶栏任务</h1>}
          chromeActions={<button type="button">历史</button>}
        >
          <div data-testid="canvas-command-content" />
        </LiveViewport>
      </QueryClientProvider>,
    );

    const header = document.querySelector<HTMLElement>('.visual-workspace__header');
    expect(header).not.toBeNull();
    expect(header).toContainElement(screen.getByRole('heading', { name: '统一顶栏任务' }));
    expect(header).toContainElement(screen.getByRole('button', { name: '历史' }));
    expect(header).toContainElement(screen.getByRole('button', { name: '在浏览器打开' }));
    expect(header).toHaveTextContent('等待连接浏览器标签页');
    expect(document.querySelector('.live-viewport__bar')).toBeNull();
    expect(screen.getByTestId('canvas-command-content').closest('.live-viewport')).not.toBeNull();

    await user.dblClick(header!);
    expect(mockApi.toggleMaximize).toHaveBeenCalledOnce();
  });

  it('ignores double-clicks on interactive header buttons and only toggles maximize on empty header space', async () => {
    const user = userEvent.setup();
    const browserTree: BrowserTreeSnapshot = {
      running: true,
      port: 37219,
      error: null,
      pendingPairings: [],
      browsers: [{
        browserId: 'chrome-main',
        browserName: 'Chrome',
        connectedAt: 1,
        tabs: [{
          tabId: 7,
          windowId: 1,
          title: '目标页',
          url: 'https://example.com',
          active: true,
          pinned: false,
          debuggerAttached: false,
        }],
      }],
    };
    useShell.getState().setSelectedTarget({
      browserId: 'chrome-main',
      tabId: 7,
      browserName: 'Chrome',
      title: '目标页',
      url: 'https://example.com',
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <LiveViewport
          task={structuredClone(waitingTask)}
          browserTree={browserTree}
          chromeLeading={<h1 id="task-space-title">统一顶栏任务</h1>}
          chromeActions={<button type="button">历史</button>}
        />
      </QueryClientProvider>,
    );

    const historyBtn = screen.getByRole('button', { name: '历史' });
    const openTabBtn = screen.getByRole('button', { name: '在浏览器打开' });
    expect(openTabBtn).toBeEnabled();

    await user.dblClick(historyBtn);
    await user.dblClick(openTabBtn);
    expect(mockApi.toggleMaximize).not.toHaveBeenCalled();

    const header = document.querySelector<HTMLElement>('.visual-workspace__header')!;
    await user.dblClick(header);
    expect(mockApi.toggleMaximize).toHaveBeenCalledOnce();
  });

  it('subscribes cleanly, ignores foreign tasks, renders live frame and focuses browser tab', async () => {
    const user = userEvent.setup();
    const browserTree: BrowserTreeSnapshot = {
      running: true,
      port: 37219,
      error: null,
      pendingPairings: [],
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
      pendingPairings: [],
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

  it('clears tab A static screenshot when switching to tab B unless tab B has a confirmed screenshot', async () => {
    const user = userEvent.setup();
    const browserTree: BrowserTreeSnapshot = {
      running: true,
      port: 37219,
      error: null,
      pendingPairings: [],
      browsers: [{
        browserId: 'chrome-main',
        browserName: 'Chrome',
        connectedAt: 1,
        tabs: [
          { tabId: 7, windowId: 1, title: '标签 A', url: 'https://a.example.com/', active: true, pinned: false, debuggerAttached: false },
          { tabId: 8, windowId: 1, title: '标签 B', url: 'https://b.example.com/', active: false, pinned: false, debuggerAttached: false },
          { tabId: 9, windowId: 1, title: '标签 C', url: 'https://c.example.com/', active: false, pinned: false, debuggerAttached: false },
        ],
      }],
    };
    const detail: TaskDetail = {
      task: structuredClone(finishedTask),
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [
        browserEvent(41, {
          name: 'observe',
          browserId: 'chrome-main',
          tabId: 7,
          outcome: 'completed',
          summary: 'A 截图',
          screenshot: 'a.png',
        }),
        browserEvent(42, {
          name: 'observe',
          browserId: 'chrome-main',
          tabId: 9,
          outcome: 'completed',
          summary: 'C 截图',
          screenshot: 'c.png',
        }),
        {
          id: 43,
          agentId: ids.session,
          runId: RUN_ID,
          at,
          kind: 'browser',
          text: '未标明标签的截图',
          exitCode: 0,
          browser: {
            executionId: RUN_ID,
            workerId: ids.session,
            session: 'research',
            phase: 'finished',
            outcome: 'completed',
            screenshots: ['legacy-unknown.png'],
            truncated: false,
          },
        },
      ],
    };

    mockApi.subscribeLiveView.mockResolvedValue({ status: 'idle' });
    mockApi.getTaskScreenshot.mockImplementation(async ({ path }) =>
      path === 'a.png' ? 'data:image/png;base64,QUFB' : 'data:image/png;base64,Q0ND');

    act(() => {
      useShell.getState().setSelectedTarget({
        browserId: 'chrome-main',
        tabId: 7,
        browserName: 'Chrome',
        title: '标签 A',
        url: 'https://a.example.com/',
      });
    });

    renderViewport({
      task: { ...structuredClone(finishedTask), id: ids.task },
      detail,
      browserTree,
    });

    await user.click(await screen.findByRole('button', { name: '查看静态截图' }));
    const imgA = await screen.findByRole('img', { name: '实际浏览器静态截图' });
    expect(imgA).toHaveAttribute('src', 'data:image/png;base64,QUFB');
    expect(screen.getByText('Chrome · https://a.example.com/')).toBeInTheDocument();

    // Switch to Tab B (no confirmed screenshot): A's image must vanish immediately without falling back to legacy-unknown.
    act(() => {
      useShell.getState().setSelectedTarget({
        browserId: 'chrome-main',
        tabId: 8,
        browserName: 'Chrome',
        title: '标签 B',
        url: 'https://b.example.com/',
      });
    });

    expect(screen.getByText('Chrome · https://b.example.com/')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: '实际浏览器静态截图' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看静态截图' })).not.toBeInTheDocument();
    expect(screen.getByText('实时画面尚未接入')).toBeInTheDocument();

    // Switch to Tab C (has its own confirmed c.png): only shows explicit load trigger for c.png, not A's image.
    act(() => {
      useShell.getState().setSelectedTarget({
        browserId: 'chrome-main',
        tabId: 9,
        browserName: 'Chrome',
        title: '标签 C',
        url: 'https://c.example.com/',
      });
    });

    expect(screen.queryByRole('img', { name: '实际浏览器静态截图' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '查看静态截图' }));
    expect(mockApi.getTaskScreenshot).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'c.png' }));
    expect(await screen.findByRole('img', { name: '实际浏览器静态截图' })).toHaveAttribute('src', 'data:image/png;base64,Q0ND');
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
    expect(overlay).toHaveStyle({ left: '0px', top: '75px', width: '800px', height: '450px' });
    expect(cursor).toHaveStyle({ left: '400px', top: '225px' });
    expect(screen.getByTestId('trajectory-ripple')).toHaveStyle({ left: '400px', top: '225px' });
    expect(within(overlay).getByText('点击 · 百度一下')).toBeInTheDocument();
    const polyline = overlay.querySelector('polyline');
    expect(polyline).toHaveAttribute('stroke', '#7253ec');
    expect(polyline).toHaveAttribute('stroke-dasharray', '6 4');
    expect(polyline).toHaveAttribute('points', '200,112.5 400,225');
    expect(overlay.querySelector('circle')).toHaveAttribute('cx', '200');
    expect(overlay.querySelector('circle')).toHaveAttribute('cy', '112.5');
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
    document.documentElement.dataset.reduceMotion = 'always';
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
    delete document.documentElement.dataset.reduceMotion;
  });

  it('deduplicates verb prefixes in formatTrajectoryStepLabel and resets trajectory after submit followed by observe', () => {
    expect(formatTrajectoryStepLabel('click', '点击 e38 (403, 210)')).toBe('点击 · e38 (403, 210)');
    expect(formatTrajectoryStepLabel('click', '点击：登录按钮')).toBe('点击 · 登录按钮');
    expect(formatTrajectoryStepLabel('fill', '填写 e38 并提交 (403, 210)')).toBe('输入 · e38 并提交 (403, 210)');
    expect(formatTrajectoryStepLabel('fill', '输入关键词')).toBe('输入 · 关键词');
    expect(formatTrajectoryStepLabel('click', '搜索按钮')).toBe('点击 · 搜索按钮');
    expect(formatTrajectoryStepLabel('click', '点击')).toBe('点击');

    const afterSubmitObserve = extractTrajectory([
      browserEvent(1, { name: 'fill', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '填写 e38 并提交 (403, 210)', x: 403, y: 210 }),
      browserEvent(2, { name: 'observe', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '观察页面 · 搜索结果' }),
    ], { runId: RUN_ID, target: { browserId: 'chrome-main', tabId: 7 } });
    expect(afterSubmitObserve.points).toEqual([]);
    expect(afterSubmitObserve.fadingPoints.map(point => point.eventId)).toEqual([1]);
    expect(afterSubmitObserve.reset).toMatchObject({ eventId: 2, name: 'submit' });

    const plainClickThenObserve = extractTrajectory([
      browserEvent(1, { name: 'click', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '点击 e12 (200, 140)', x: 200, y: 140 }),
      browserEvent(2, { name: 'observe', browserId: 'chrome-main', tabId: 7, outcome: 'completed', summary: '观察页面 · 同页刷新' }),
    ], { runId: RUN_ID, target: { browserId: 'chrome-main', tabId: 7 } });
    expect(plainClickThenObserve.points.map(point => point.eventId)).toEqual([1]);
    expect(plainClickThenObserve.reset).toBeNull();
  });

  it('clears stale trajectory cursor when the active tab URL changes without an explicit navigate event', async () => {
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        callback([{
          contentRect: { width: 800, height: 600 } as DOMRectReadOnly,
          target: document.createElement('div'),
        } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      observe() {}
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
        text: '搜索天气',
        result: null,
        error: null,
        startedAt: at,
        finishedAt: null,
      },
    };
    const makeTree = (url: string): BrowserTreeSnapshot => ({
      running: true,
      port: 37219,
      error: null,
      pendingPairings: [],
      browsers: [{
        browserId: 'chrome-main',
        browserName: 'Chrome',
        connectedAt: 100,
        tabs: [{
          tabId: 7,
          windowId: 1,
          title: '百度',
          url,
          active: true,
          pinned: false,
          debuggerAttached: true,
        }],
      }],
    });
    const detail1: TaskDetail = {
      task: baseTask,
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [
        browserEvent(10, {
          name: 'fill',
          browserId: 'chrome-main',
          tabId: 7,
          outcome: 'completed',
          summary: '填写 e38 并提交 (403, 210)',
          x: 640,
          y: 360,
        }),
      ],
    };

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <LiveViewport task={baseTask} detail={detail1} browserTree={makeTree('https://www.baidu.com/')} />
      </QueryClientProvider>,
    );

    const overlay = await screen.findByTestId('live-trajectory-overlay');
    expect(within(overlay).getByText('输入 · e38 并提交 (403, 210)')).toBeInTheDocument();

    vi.useFakeTimers();
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport task={baseTask} detail={detail1} browserTree={makeTree('https://www.baidu.com/s?wd=weather')} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('live-trajectory-overlay')).toHaveClass('live-viewport__trail--fading');
    expect(screen.queryByTestId('trajectory-cursor')).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByTestId('live-trajectory-overlay')).not.toBeInTheDocument();

    const detail2: TaskDetail = {
      ...detail1,
      events: [
        ...detail1.events,
        browserEvent(11, {
          name: 'click',
          browserId: 'chrome-main',
          tabId: 7,
          outcome: 'completed',
          summary: '点击结果项',
          x: 320,
          y: 180,
        }),
      ],
    };
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport task={baseTask} detail={detail2} browserTree={makeTree('https://www.baidu.com/s?wd=weather')} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('trajectory-cursor')).toBeInTheDocument();
    expect(screen.getByText('点击 · 结果项')).toBeInTheDocument();
  });

  it('surfaces subscribeLiveView errors visibly with retry and retains last valid frame', async () => {
    const user = userEvent.setup();
    let rejectFirst!: (cause: Error) => void;
    mockApi.subscribeLiveView
      .mockRejectedValueOnce(new Error('模拟实时画面订阅失败'))
      .mockResolvedValueOnce({ status: 'idle' })
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }));

    const { rerender } = renderViewport({ task: { ...structuredClone(finishedTask), id: ids.task } });

    const errorAlert = await screen.findByTestId('live-view-error');
    expect(errorAlert).toHaveTextContent('实时画面连接失败');
    expect(errorAlert).toHaveTextContent('模拟实时画面订阅失败');
    expect(screen.getByText('连接失败')).toBeInTheDocument();
    expect(screen.queryByText('未接入')).not.toBeInTheDocument();

    // Retry clears error cleanly when subscription succeeds
    await user.click(within(errorAlert).getByRole('button', { name: '重新连接画面' }));
    await waitFor(() => expect(mockApi.subscribeLiveView).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('live-view-error')).not.toBeInTheDocument());
    expect(screen.getByText('未接入')).toBeInTheDocument();

    // If a live frame is already on screen and re-subscribe fails, keep the frame and still surface alert
    let liveListener: ((event: LiveViewEvent) => void) | undefined;
    mockApi.onLiveView.mockImplementation(listener => {
      liveListener = listener;
      return () => {};
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport task={{ ...structuredClone(waitingTask), id: ids.task2 }} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mockApi.subscribeLiveView).toHaveBeenCalledTimes(3));
    act(() => {
      liveListener?.({ kind: 'frame', ...sampleFrame({ taskId: ids.task2 }) });
    });
    expect(await screen.findByRole('img', { name: '受控浏览器实时画面' })).toBeInTheDocument();
    await act(async () => {
      rejectFirst(new Error('重连暂时超时'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.getByRole('img', { name: '受控浏览器实时画面' })).toBeInTheDocument();
    expect(screen.getByTestId('live-view-error')).toHaveTextContent('重连暂时超时');
  });

  it('keeps error alert mounted with 正在重新连接… during in-flight retry and clears when switching tasks', async () => {
    const user = userEvent.setup();
    let resolveRetry!: (value: { status: 'idle' }) => void;
    mockApi.subscribeLiveView
      .mockRejectedValueOnce(new Error('首次订阅超时'))
      .mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }))
      .mockResolvedValueOnce({ status: 'idle' });

    const { rerender } = renderViewport({ task: { ...structuredClone(finishedTask), id: ids.task } });

    const errorAlert = await screen.findByTestId('live-view-error');
    const retryBtn = within(errorAlert).getByRole('button', { name: '重新连接画面' });
    await user.click(retryBtn);

    expect(screen.getByTestId('live-view-error')).toBeInTheDocument();
    expect(screen.getByText('连接失败')).toBeInTheDocument();
    expect(screen.queryByText('未接入')).not.toBeInTheDocument();
    const busyRetryBtn = within(screen.getByTestId('live-view-error')).getByRole('button', { name: '正在重新连接…' });
    expect(busyRetryBtn).toBeDisabled();

    await act(async () => {
      resolveRetry({ status: 'idle' });
    });
    await waitFor(() => expect(screen.queryByTestId('live-view-error')).not.toBeInTheDocument());
    expect(screen.getByText('未接入')).toBeInTheDocument();

    // Switching tasks immediately clears prior task error state while subscribing new task.
    mockApi.subscribeLiveView.mockRejectedValueOnce(new Error('任务 A 错误'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <LiveViewport task={{ ...structuredClone(waitingTask), id: ids.task2 }} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.queryByTestId('live-view-error')).not.toBeInTheDocument());
  });
});
