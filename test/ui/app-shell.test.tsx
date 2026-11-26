import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import { ConfirmExecutionProvider, LOCAL_EXECUTION_CONSENT_KEY } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { LAST_TASK_KEY, SEND_TRANSACTIONS_KEY, useShell } from '../../src/renderer/stores/shell.ts';
import { agentState, at, finishedTask, ids, waitingTask, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

type MediaChangeListener = (event: MediaQueryListEvent) => void;

const mediaQueries = new Map<string, Set<MediaChangeListener>>();

function mediaMatches(query: string, width: number) {
  const pixels = Number(query.match(/\d+/)?.[0]);
  if (!Number.isFinite(pixels)) return false;
  return query.includes('min-width') ? width >= pixels : width <= pixels;
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  for (const [query, listeners] of mediaQueries) {
    const event = { matches: mediaMatches(query, width), media: query } as MediaQueryListEvent;
    for (const listener of listeners) listener(event);
  }
}

window.matchMedia = (query: string) => {
  const listeners = mediaQueries.get(query) ?? new Set<MediaChangeListener>();
  mediaQueries.set(query, listeners);
  return {
    get matches() { return mediaMatches(query, window.innerWidth); },
    media: query,
    onchange: null,
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
      if (type === 'change' && typeof listener === 'function') listeners.add(listener as MediaChangeListener);
    },
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
      if (type === 'change' && typeof listener === 'function') listeners.delete(listener as MediaChangeListener);
    },
    addListener: (listener: MediaChangeListener | null) => { if (listener) listeners.add(listener); },
    removeListener: (listener: MediaChangeListener | null) => { if (listener) listeners.delete(listener); },
    dispatchEvent: (event: Event) => {
      for (const listener of listeners) listener(event as MediaQueryListEvent);
      return true;
    },
  } as MediaQueryList;
};

function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmActionProvider><ConfirmExecutionProvider><App /></ConfirmExecutionProvider></ConfirmActionProvider>
      </UiSettingsProvider>
    </QueryClientProvider>,
  );
  result.container.id = 'root';
  return { ...result, queryClient };
}

async function chooseSelect(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, optionName: string | RegExp) {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: optionName }));
}

async function openHistory(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '任务历史' }));
  return await screen.findByRole('dialog', { name: '任务历史' });
}

describe('React workspace shell', () => {
  beforeEach(() => {
    setViewportWidth(1500);
    useShell.setState({
      page: 'taskspace',
      taskSpaceId: null,
      settingsOpen: false,
      settingsPage: 'general',
      composeNewTask: false,
      composeFocusSeq: 0,
      taskRailOpen: false,
      railCollapsed: false,
      historyOpen: false,
      selectedTarget: null,
      drafts: {},
      draftRevisions: {},
      sendTransactions: {},
      sendOperations: {},
      answers: {},
      toast: '',
      toastSequence: 0,
    });
    localStorage.clear();
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    mockApi.getTaskSubmission.mockResolvedValue('applied');
    mockApi.getBrowserTree.mockResolvedValue({ running: false, port: null, error: null, browsers: [], pendingPairings: [] });
    mockApi.getBrowserBridgeInfo.mockResolvedValue({
      running: true,
      port: 37219,
      error: null,
      extensionPath: '/ext/chromium',
    });
    mockApi.subscribeLiveView.mockResolvedValue({ status: 'idle' });
    mockApi.unsubscribeLiveView.mockResolvedValue(undefined);
    mockApi.onLiveView.mockReturnValue(() => {});
    mockApi.focusBrowserTab.mockResolvedValue(undefined);
    mockApi.openBrowserTab.mockResolvedValue({ tabId: 99 });
    mockApi.getUsage.mockResolvedValue({
      entries: 0,
      totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      byDay: [], byTask: [], byAgent: [], byModel: [],
    });
  });

  it('opens a visual workspace for the selected task with live viewport fallback and records access', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    expect(document.querySelector('.all-work')).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '浏览器与工作区导航' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '任务历史' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agent 管理' })).not.toBeInTheDocument();
    expect(screen.queryByText('Agent 模板')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '工作台' })).not.toBeInTheDocument();
    expect(screen.getByText('实时画面尚未接入')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在浏览器打开' })).toBeDisabled();
    expect(document.querySelector('.dynamic-island #dock-trajectory')).not.toBeNull();
    expect(document.querySelector('#command-dock .command-dock__capsule')).toBeNull();
    await user.click(document.querySelector<HTMLButtonElement>('#dock-trajectory')!);
    expect(await screen.findByRole('region', { name: '任务轨迹与工作记录' })).toBeInTheDocument();
    expect(useShell.getState().taskSpaceId).toBe(ids.task);
  });

  it('keeps the last workspace visible when refresh fails and recovers from the retry action', async () => {
    let workspaceReads = 0;
    mockApi.getWorkspace.mockImplementation(async () => {
      workspaceReads += 1;
      if (workspaceReads > 1) throw new Error('读取工作区失败');
      return structuredClone(workspace);
    });
    const user = userEvent.setup();
    const { queryClient } = renderApp();
    await screen.findByRole('heading', { name: '价格调研' });

    await act(async () => { await queryClient.refetchQueries({ queryKey: ['workspace'] }); });
    const error = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('#app-error');
      expect(element?.hidden).toBe(false);
      return element!;
    });
    expect(error).toHaveTextContent('读取工作区失败');
    expect(error).toHaveTextContent(/显示上次成功读取（.+）的状态/);
    expect(screen.getByRole('heading', { name: '价格调研' })).toBeInTheDocument();

    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    await user.click(within(error).getByRole('button', { name: '重新读取' }));
    await waitFor(() => expect(document.querySelector<HTMLElement>('#app-error')?.hidden).toBe(true));
    expect(screen.getByRole('heading', { name: '价格调研' })).toBeInTheDocument();
  });

  it('shows a recoverable error when the first workspace read fails', async () => {
    let fail = true;
    mockApi.getWorkspace.mockImplementation(async () => {
      if (fail) throw new Error('首次读取工作区失败');
      return structuredClone(workspace);
    });
    const user = userEvent.setup();
    renderApp();

    const error = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('#app-error');
      expect(element?.hidden).toBe(false);
      return element!;
    });
    expect(error).toHaveTextContent('首次读取工作区失败');
    expect(screen.getByRole('button', { name: '新建任务' })).toBeDisabled();
    expect(screen.queryByRole('heading', { name: '价格调研' })).not.toBeInTheDocument();
    const popover = await openHistory(user);
    expect(popover).toHaveTextContent('任务读取失败');

    fail = false;
    await user.click(within(error).getByRole('button', { name: '重新读取' }));
    await waitFor(() => expect(document.querySelector<HTMLElement>('#app-error')?.hidden).toBe(true));
    expect(await screen.findByRole('heading', { name: '价格调研' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建任务' })).not.toBeDisabled();
  });

  it('distinguishes confirmed results, latest replies and static evidence in ResultCard and records panel', async () => {
    const task = structuredClone(workspace.tasks[1]!);
    task.latestRun = { id: ids.request, agentId: ids.session2, senderAgentId: null, status: 'succeeded', text: '完成整理', result: '已确认整理结论', error: null, startedAt: at, finishedAt: at };
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [{ id: 'message-1', agentId: ids.session2, senderAgentId: null, runId: null, role: 'assistant', text: '最新过程回复', at, sessionId: ids.session2, agentName: 'Browser Agent', senderName: null }],
      events: [{ id: 8, agentId: ids.session2, runId: null, at, kind: 'browser', text: '已登记页面证据', exitCode: 0, browser: { screenshots: ['review.png'] } }],
      runs: [task.latestRun!],
    });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const card = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('#result-card');
      expect(element).not.toBeNull();
      return element!;
    });
    expect(within(card).getByText('已确认整理结论')).toBeInTheDocument();
    expect(within(card).getByText('最新过程回复')).toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#dock-trajectory')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    expect(within(panel).getByText('已登记页面证据')).toBeInTheDocument();
  });

  it('only loads a registered screenshot for the matching task session when requested', async () => {
    const snapshot = structuredClone(workspace);
    const otherSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    snapshot.tasks[0]!.participants.push({ ...snapshot.tasks[0]!.participants[0]!, sessionId: otherSession, name: 'Browser Agent 2' });
    const event = {
      id: 42,
      agentId: otherSession,
      runId: null,
      at: snapshot.tasks[0]!.updatedAt,
      kind: 'change' as const,
      text: '浏览器截图已登记',
      exitCode: 0,
      browser: { executionId: ids.request, workerId: otherSession, session: 'research',
        phase: 'finished' as const, outcome: 'completed' as const, screenshots: ['shot.png'], truncated: false },
    };
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    mockApi.getTask.mockResolvedValue({ task: snapshot.tasks[0]!, messages: [], events: [event], runs: [] });
    mockApi.getTaskScreenshot.mockResolvedValue('data:image/png;base64,aGVsbG8=');
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const stage = document.querySelector<HTMLElement>('.live-viewport')!;
    const load = await within(stage).findByRole('button', { name: '查看静态截图' });
    expect(mockApi.getTaskScreenshot).not.toHaveBeenCalled();
    await user.click(load);
    await waitFor(() => expect(mockApi.getTaskScreenshot).toHaveBeenCalledWith({
      taskId: ids.task, sessionId: otherSession, eventId: 42, path: 'shot.png',
    }));
    expect(await within(stage).findByRole('img', { name: '实际浏览器静态截图' })).toHaveAttribute('src', 'data:image/png;base64,aGVsbG8=');
    await user.click(document.querySelector<HTMLButtonElement>('#dock-trajectory')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    expect(mockApi.getTaskScreenshot).toHaveBeenCalledTimes(1);
    await user.click(within(panel).getByRole('button', { name: /查看静态截图/ }));
    await waitFor(() => expect(mockApi.getTaskScreenshot).toHaveBeenCalledTimes(2));
  });

  it('rejects non-PNG screenshot results without inserting an arbitrary image URL', async () => {
    const snapshot = structuredClone(workspace);
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    const event = {
      id: 72, agentId: ids.session, runId: null,
      at: snapshot.tasks[0]!.updatedAt, kind: 'change' as const,
      text: '截图记录', exitCode: 0,
      browser: { executionId: ids.request, workerId: ids.session, session: 'research',
        phase: 'finished' as const, outcome: 'completed' as const, screenshots: ['shot.png'], truncated: false },
    };
    mockApi.getTask.mockResolvedValue({ task: snapshot.tasks[0]!, messages: [], events: [event], runs: [] });
    mockApi.getTaskScreenshot.mockResolvedValue('https://example.com/untrusted.png');
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const stage = document.querySelector<HTMLElement>('.live-viewport')!;
    const load = await within(stage).findByRole('button', { name: '查看静态截图' });
    await user.click(load);
    expect(await within(stage).findByRole('alert')).toHaveTextContent('截图格式不受支持');
    expect(within(stage).queryByRole('img', { name: '实际浏览器静态截图' })).not.toBeInTheDocument();
    expect(mockApi.getTaskScreenshot).toHaveBeenCalledTimes(1);
  });

  it('answers a pending request from the inline pending queue', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.respondToTaskRequest.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    const pending = await waitFor(() => {
      const region = document.querySelector<HTMLElement>('#task-pending');
      expect(region).not.toBeNull();
      return region!;
    });
    expect(within(pending).getByText('公开资料范围？')).toBeInTheDocument();
    expect(within(pending).getByRole('button', { name: '提交回答' })).toBeDisabled();
    await user.type(within(pending).getByRole('textbox', { name: '你的回答' }), '公开官网');
    await user.click(within(pending).getByRole('button', { name: '提交回答' }));
    expect(mockApi.respondToTaskRequest).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.respondToTaskRequest).toHaveBeenCalledWith({
      taskId: ids.task, sessionId: ids.session, requestId: ids.request, answer: { text: '公开官网' },
    }));
  });

  it('keeps messages scoped per task and primary session with confirmed sending', async () => {
    const snapshot = structuredClone(workspace);
    const secondTask = snapshot.tasks[1]!;
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(snapshot.tasks.find(item => item.id === taskId)!),
      messages: [], events: [], runs: [],
    }));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '任务 A 草稿');

    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    await screen.findByRole('heading', { name: secondTask.title, level: 1 });
    expect(message).toHaveValue('');
    await user.type(message, '任务 B 的确认消息');
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#send')).toBeEnabled());
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledWith({
      taskId: ids.task2,
      sessionId: secondTask.primarySessionId,
      text: '任务 B 的确认消息',
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    }));
    expect(message).toHaveValue('');

    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('任务 A 草稿');
  });

  it('searches and filters the task index without replacing the open task space', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const popover = await openHistory(user);
    const search = within(popover).getByRole('searchbox', { name: '搜索任务' });
    await user.type(search, '整理');
    expect(popover.querySelectorAll('[data-task-id]')).toHaveLength(1);
    expect(popover.querySelector('[data-task-id="' + ids.task2 + '"]')).toBeInTheDocument();
    expect(popover.querySelector('[data-task-id="' + ids.task + '"]')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '价格调研' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(popover.querySelectorAll('[data-task-id]')).toHaveLength(2);
  });

  it('opens directly into the selected task space without an overview page', async () => {
    const user = userEvent.setup();
    renderApp();
    expect(await screen.findByRole('heading', { name: '价格调研', level: 1 })).toBeInTheDocument();
    expect(document.querySelector('.all-work')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '需要你处理' })).toBeInTheDocument();
    const popover = await openHistory(user);
    expect(popover.querySelector('[data-task-id="' + ids.task + '"]')).toHaveAttribute('aria-current', 'page');
  });

  it('restores only the last valid task navigation without starting execution', async () => {
    localStorage.setItem(LAST_TASK_KEY, ids.task2);
    mockApi.getTask.mockResolvedValue({ task: structuredClone(workspace.tasks[1]!), messages: [], events: [], runs: [] });
    renderApp();
    expect(await screen.findByRole('heading', { name: '竞品价格整理' })).toBeInTheDocument();
    expect(useShell.getState().taskSpaceId).toBe(ids.task2);
    expect(localStorage.getItem(LAST_TASK_KEY)).toBe(ids.task2);
    expect(mockApi.createTask).not.toHaveBeenCalled();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    expect(mockApi.pauseTask).not.toHaveBeenCalled();
    expect(mockApi.interveneTask).not.toHaveBeenCalled();
  });

  it('falls back to the most recent valid task when the remembered task no longer exists', async () => {
    const snapshot = structuredClone(workspace);
    snapshot.tasks[1]!.updatedAt = '2026-11-04T08:00:00.000Z';
    localStorage.setItem(LAST_TASK_KEY, 'ffffffff-ffff-4fff-8fff-ffffffffffff');
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    mockApi.getTask.mockResolvedValue({ task: snapshot.tasks[1]!, messages: [], events: [], runs: [] });
    renderApp();
    expect(await screen.findByRole('heading', { name: '竞品价格整理' })).toBeInTheDocument();
    expect(useShell.getState().taskSpaceId).toBe(ids.task2);
    expect(localStorage.getItem(LAST_TASK_KEY)).toBe(ids.task2);
  });

  it('falls back safely when the open task is deleted and shows the new-task state when none remain', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    const { queryClient } = renderApp();
    expect(await screen.findByRole('heading', { name: '价格调研' })).toBeInTheDocument();
    act(() => queryClient.setQueryData(['workspace'], { ...structuredClone(workspace), tasks: [structuredClone(workspace.tasks[1]!)] }));
    expect(await screen.findByRole('heading', { name: '竞品价格整理' })).toBeInTheDocument();
    expect(localStorage.getItem(LAST_TASK_KEY)).toBe(ids.task2);

    act(() => queryClient.setQueryData(['workspace'], { ...structuredClone(workspace), tasks: [] }));
    expect(await screen.findByRole('heading', { name: '从一个任务开始' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /新建第一个任务/ })).toBeEnabled();
    expect(useShell.getState().taskSpaceId).toBeNull();
    expect(localStorage.getItem(LAST_TASK_KEY)).toBeNull();
  });

  it.each([390, 600])('closes the empty narrow navigation at %ipx before opening pairing or new task and restores the trigger', async width => {
    setViewportWidth(width);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '从一个任务开始' });
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-task-nav')!);
    const rail = document.querySelector<HTMLElement>('.browser-rail')!;
    expect(rail).toHaveAttribute('role', 'dialog');
    expect(rail).toHaveAttribute('aria-modal', 'true');

    await user.click(within(rail).getByRole('button', { name: '连接浏览器' }));
    await waitFor(() => expect(rail).toHaveAttribute('data-open', 'false'));
    expect(rail).not.toHaveAttribute('role');
    const pairingDialog = await screen.findByRole('dialog', { name: '连接日常浏览器' });
    await user.click(within(pairingDialog).getByRole('button', { name: '完成' }));
    await waitFor(() => expect(document.querySelector('#toggle-task-nav')).toHaveFocus());

    await user.click(screen.getByRole('button', { name: /新建第一个任务/ }));
    expect(screen.getByRole('form', { name: '创建新任务' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveFocus());
  });

  it('focuses the integrated task search with the standard shortcut', async () => {
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索任务' })).toHaveFocus());
  });

  it('opens the compact browser drawer with focus inside and restores the trigger on Escape', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const trigger = screen.getByRole('button', { name: '打开侧边栏' });
    await user.click(trigger);
    const rail = document.querySelector<HTMLElement>('.browser-rail')!;
    await waitFor(() => expect(rail.contains(document.activeElement)).toBe(true));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useShell.getState().taskRailOpen).toBe(false));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('exposes the compact browser navigation as a modal drawer and isolates the background', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await user.click(screen.getByRole('button', { name: '打开侧边栏' }));
    const rail = document.querySelector<HTMLElement>('.browser-rail')!;
    const shell = document.querySelector<HTMLElement>('.shell')!;

    expect(rail).toHaveAttribute('role', 'dialog');
    expect(rail).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => {
      expect(shell.inert).toBe(true);
    });
    expect(shell).toHaveAttribute('aria-hidden', 'true');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(rail).not.toHaveAttribute('role'));
    expect(rail).not.toHaveAttribute('aria-modal');
    expect(shell.inert).toBe(false);
    expect(shell).not.toHaveAttribute('aria-hidden');
  });

  it('keeps one modal when a desktop navigation state becomes a narrow drawer', async () => {
    setViewportWidth(1024);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    act(() => useShell.getState().setTaskRailOpen(true));
    screen.getByRole('heading', { name: '价格调研' }).focus();

    act(() => setViewportWidth(390));

    const rail = document.querySelector<HTMLElement>('.browser-rail')!;
    const shell = document.querySelector<HTMLElement>('.shell')!;
    await waitFor(() => expect(rail).toHaveAttribute('role', 'dialog'));
    expect([...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]).toEqual([rail]);
    expect(shell.inert).toBe(true);
    await waitFor(() => expect(rail.contains(document.activeElement)).toBe(true));

    await user.keyboard('{Escape}');

    await waitFor(() => expect(useShell.getState().taskRailOpen).toBe(false));
    expect(rail).not.toHaveAttribute('role');
    expect(shell.inert).toBe(false);
    expect(shell).not.toHaveAttribute('aria-hidden');
  });

  it('returns focus to the actual opener when the task history popover closes on Escape', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const historyTrigger = screen.getByRole('button', { name: '任务历史' });
    historyTrigger.focus();

    fireEvent.keyDown(document, { key: 'k', metaKey: true });

    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索任务' })).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useShell.getState().historyOpen).toBe(false));
    await waitFor(() => expect(historyTrigger).toHaveFocus());
  });

  it('returns focus to the task history trigger when body opened task history', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const heading = screen.getByRole('heading', { name: '价格调研' });
    heading.focus();
    heading.blur();
    const originalTabIndex = document.body.getAttribute('tabindex');
    document.body.tabIndex = -1;
    try {
      document.body.focus();
      expect(document.activeElement).toBe(document.body);

      fireEvent.keyDown(document, { key: 'k', metaKey: true });

      await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索任务' })).toHaveFocus());
      await user.keyboard('{Escape}');
      await waitFor(() => expect(useShell.getState().historyOpen).toBe(false));
      await waitFor(() => expect(document.querySelector('#toggle-task-history')).toHaveFocus());
    } finally {
      if (originalTabIndex === null) document.body.removeAttribute('tabindex');
      else document.body.setAttribute('tabindex', originalTabIndex);
    }
  });

  it.each(['CodeLead 当前任务空间', '用量'])('returns focus to the visible navigation trigger after the narrow drawer opens %s', async name => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await user.click(screen.getByRole('button', { name: '打开侧边栏' }));
    const rail = document.querySelector<HTMLElement>('.browser-rail')!;
    await user.click(within(rail).getByRole('button', { name }));

    await waitFor(() => expect(rail).toHaveAttribute('data-open', 'false'));
    await waitFor(() => expect(document.querySelector('#toggle-task-nav')).toHaveFocus());
  });

  it('keeps task search text when Escape ends IME composition', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await openHistory(user);
    const search = screen.getByRole('searchbox', { name: '搜索任务' });
    await user.type(search, '价格');

    fireEvent.keyDown(search, { key: 'Escape', isComposing: true, keyCode: 229 });

    expect(search).toHaveValue('价格');
    expect(screen.getByRole('dialog', { name: '任务历史' })).toBeInTheDocument();
  });

  it('closes the narrow navigation drawer and its keyboard scope before opening settings', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await user.click(screen.getByRole('button', { name: '打开侧边栏' }));
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    const dialog = await screen.findByRole('dialog', { name: '设置' });
    expect(document.querySelector('.browser-rail')).toHaveAttribute('data-open', 'false');
    const category = within(dialog).getByRole('button', { name: '通用', current: 'page' });
    fireEvent.keyDown(category, { key: 'Tab' });
    expect(document.querySelector('.browser-rail')).toHaveAttribute('data-open', 'false');
  });

  it.each([390, 600])('returns focus to the visible navigation trigger after closing settings from the %ipx drawer', async width => {
    setViewportWidth(width);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await user.click(screen.getByRole('button', { name: '打开侧边栏' }));
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await screen.findByRole('dialog', { name: '设置' });
    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument());
    await waitFor(() => expect(document.querySelector('#toggle-task-nav')).toHaveFocus());
  });

  it('keeps focus on the visible settings opener on desktop', async () => {
    setViewportWidth(1024);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const opener = document.querySelector<HTMLButtonElement>('#open-settings')!;
    await user.click(opener);
    await screen.findByRole('dialog', { name: '设置' });
    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('lets the task history filter consume Escape without closing the history popover', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await openHistory(user);
    const trigger = screen.getByRole('combobox', { name: '筛选任务状态' });
    await user.click(trigger);
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: '任务历史' })).toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('restores focus to the settings opener after closing a controlled dialog', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const opener = document.querySelector<HTMLButtonElement>('#open-settings')!;
    await user.click(opener);
    await screen.findByRole('dialog', { name: '设置' });
    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('filters task status and exposes archived tasks only through the archived view', async () => {
    const archived = { ...structuredClone(finishedTask), archivedAt: '2026-11-11T09:00:00.000Z' };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [structuredClone(waitingTask), archived] });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    const popover = await openHistory(user);
    expect(popover.querySelector('[data-task-id="' + ids.task2 + '"]')).not.toBeInTheDocument();

    await chooseSelect(user, within(popover).getByRole('combobox', { name: '筛选任务状态' }), '已归档');
    await waitFor(() => expect(popover.querySelector('[data-task-id="' + ids.task2 + '"]')).toBeInTheDocument());
    expect(popover.querySelector('[data-task-id="' + ids.task + '"]')).not.toBeInTheDocument();
    expect(popover.querySelector('[data-task-id="' + ids.task2 + '"]')).toHaveTextContent('已归档');
  });

  it('opens settings and saves the task-local model without touching the default', async () => {
    const user = userEvent.setup();
    mockApi.createTask.mockResolvedValue(structuredClone(waitingTask));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    expect(document.querySelector('#settings-dialog')).toHaveAttribute('role', 'dialog');
    expect(screen.getByRole('heading', { name: '设置' })).toBeInTheDocument();

    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#agent-model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-trigger')!);
    const option = document.querySelector<HTMLButtonElement>('#agent-model-select-option-0')!;
    expect(option).toBeInTheDocument();
    await user.click(option);
    await waitFor(() => expect(mockApi.selectModel).toHaveBeenCalledOnce());
    expect(mockApi.selectModel.mock.calls[0]![0].agent).toEqual({ provider: 'fixture', model: 'one', thinkingLevel: 'medium' });

    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(document.querySelector('#settings-dialog')).not.toBeInTheDocument());
  });

  it('opens settings with the standard keyboard shortcut when no dialog is open', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');

    fireEvent.keyDown(document, { key: ',', metaKey: true });
    expect(document.querySelector('#settings-dialog')).toHaveAttribute('role', 'dialog');

    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(document.querySelector('#settings-dialog')).not.toBeInTheDocument());
    fireEvent.keyDown(document, { key: ',', ctrlKey: true });
    expect(document.querySelector('#settings-dialog')).toHaveAttribute('role', 'dialog');
  });

  it('requires the local execution confirmation before creating a task', async () => {
    const user = userEvent.setup();
    mockApi.createTask.mockResolvedValue(structuredClone(waitingTask));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveFocus());
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '新任务');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    expect(document.querySelector('#local-execution-dialog')).toHaveAttribute('role', 'alertdialog');
    expect(mockApi.createTask).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({ title: '新任务' });
    expect(mockApi.sendTaskMessage).toHaveBeenCalledOnce();
  });

  it('creates from the cached model while the provider refresh runs in the background', async () => {
    const user = userEvent.setup();
    mockApi.getAgentState.mockResolvedValue({
      ...structuredClone(agentState),
      configurationLocked: true,
      backgroundRefresh: true,
    });
    mockApi.createTask.mockResolvedValue(structuredClone(waitingTask));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveFocus());
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '刷新期间创建');
    expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled();
    expect(document.querySelector<HTMLButtonElement>('#send')).not.toBeDisabled();
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({ title: '刷新期间创建' });
  });

  it('creates a task while a resident agent holds the runtime lock', async () => {
    const user = userEvent.setup();
    mockApi.getAgentState.mockResolvedValue({
      ...structuredClone(agentState),
      locked: true,
    });
    mockApi.createTask.mockResolvedValue(structuredClone(waitingTask));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveFocus());
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '驻留进程期间创建');
    expect(document.querySelector<HTMLButtonElement>('#send')).not.toBeDisabled();
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({ title: '驻留进程期间创建' });
  });

  it('keeps creation blocked while settings are being changed', async () => {
    const user = userEvent.setup();
    mockApi.getAgentState.mockResolvedValue({
      ...structuredClone(agentState),
      locked: true,
      configurationLocked: true,
    });
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveFocus());
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '设置变更期间创建');
    expect(document.querySelector<HTMLButtonElement>('#send')).toBeDisabled();
    expect(document.querySelector<HTMLButtonElement>('#model-trigger')).toBeDisabled();
    expect(document.querySelector('#new-task-busy')).toHaveTextContent('模型设置正在保存或认证中');
    expect(document.querySelector('#new-task-description')).toHaveClass('sr-only');
    expect(screen.getByRole('textbox', { name: '新任务内容' })).toHaveAttribute('rows', '1');
    expect(document.querySelector<HTMLButtonElement>('#send')).toHaveAttribute('aria-describedby', 'new-task-description new-task-busy');
  });

  it('accepts a 160-character task goal and rejects 161 characters in the dialog', async () => {
    const user = userEvent.setup();
    mockApi.createTask.mockResolvedValue(structuredClone(waitingTask));
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    const message = await screen.findByRole('textbox', { name: '新任务内容' });
    expect(message).toHaveAttribute('maxlength', '160');

    fireEvent.change(message, { target: { value: '任'.repeat(160) } });
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    expect(await screen.findByRole('alertdialog', { name: '允许本地任务执行？' })).toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#decline-local-execution')!);
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#send')).not.toBeDisabled());

    fireEvent.change(message, { target: { value: '任'.repeat(161) } });
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    expect(screen.queryByRole('alertdialog', { name: '允许本地任务执行？' })).not.toBeInTheDocument();
    expect(document.querySelector('#new-task-error')).toHaveTextContent('任务内容不能超过 160 字');
    expect(mockApi.createTask).not.toHaveBeenCalled();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
  });

  it('does not first-send when the durable transaction cannot be stored', async () => {
    const user = userEvent.setup();
    const created = {
      ...structuredClone(finishedTask),
      id: '99999999-9999-4999-8999-999999999999',
      title: '首次发送事务',
      status: 'idle' as const,
    };
    localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted');
    mockApi.createTask.mockResolvedValue(created);
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: taskId === created.id ? created : structuredClone(waitingTask),
      messages: [],
      events: [],
      runs: [],
    }));
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '持久化失败不得发送');
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('storage disabled', 'QuotaExceededError');
    });
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    expect(useShell.getState().taskSpaceId).toBe(created.id);
    expect(useShell.getState().drafts[`${created.id}/${created.primarySessionId}`]).toBe('持久化失败不得发送');
    expect(useShell.getState().sendTransactions).toEqual({});
    expect(localStorage.getItem(SEND_TRANSACTIONS_KEY)).toBeNull();
    setItem.mockRestore();
  });

  it('keeps the draft when another task starts during execution confirmation', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '保留新任务草稿');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    act(() => queryClient.setQueryData(['workspace'], { ...structuredClone(workspace), busy: true }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(document.querySelector('#new-task-error')).toHaveTextContent('另一项任务正在执行'));
    expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveValue('保留新任务草稿');
    expect(mockApi.createTask).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('[data-close="command-dock-create"]')!);
    expect(useShell.getState().composeNewTask).toBe(false);
  });

  it('exposes one records tabpanel labelled by the selected tab', async () => {
    const user = userEvent.setup();
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('#dock-trajectory')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });

    const selected = within(panel).getByRole('tab', { selected: true });
    const panels = within(panel).getAllByRole('tabpanel');
    expect(panels).toHaveLength(1);
    expect(selected).toHaveAttribute('aria-controls', panels[0]!.id);
    expect(panels[0]).toHaveAttribute('aria-labelledby', selected.id);

    await user.click(within(panel).getByRole('tab', { name: '对话历史' }));
    const conversationTab = within(panel).getByRole('tab', { selected: true });
    const conversationPanels = within(panel).getAllByRole('tabpanel');
    expect(conversationPanels).toHaveLength(1);
    expect(conversationTab).toHaveAttribute('aria-controls', conversationPanels[0]!.id);
    expect(conversationPanels[0]).toHaveAttribute('aria-labelledby', conversationTab.id);
  });

  it('wraps records tab navigation at both ends with arrow keys', async () => {
    const user = userEvent.setup();
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });
    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('#dock-trajectory')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });

    const first = within(panel).getByRole('tab', { name: '完整工作记录' });
    const last = within(panel).getByRole('tab', { name: '对话历史' });
    first.focus();
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(last).toHaveFocus());
    expect(last).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(first).toHaveFocus());
    expect(first).toHaveAttribute('aria-selected', 'true');
  });

  it.each([true, false])('submits a confirmation pending action (%s)', async accepted => {
    const user = userEvent.setup();
    const task = structuredClone(waitingTask);
    task.pending = [{
      sessionId: ids.session,
      agentName: 'Browser Agent',
      request: { requestId: ids.request, kind: 'confirmation', prompt: '允许提交整理结果？', options: [] },
      plan: null,
    }];
    const snapshot = structuredClone(workspace);
    snapshot.tasks[0] = structuredClone(task);
    mockApi.getWorkspace.mockImplementation(async () => structuredClone(snapshot));
    let answered = false;
    mockApi.getTask.mockImplementation(async () => ({ task: answered ? { ...structuredClone(task), pending: [] } : structuredClone(task), messages: [], events: [], runs: [] }));
    mockApi.respondToTaskRequest.mockImplementation(async () => { answered = true; snapshot.tasks[0]!.pending = []; });
    localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted');
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const pending = await waitFor(() => {
      const form = document.querySelector<HTMLFormElement>('#task-pending form');
      expect(form).not.toBeNull();
      return form!;
    });
    fireEvent.submit(pending);
    expect(mockApi.respondToTaskRequest).not.toHaveBeenCalled();
    await user.click(within(pending).getByRole('button', { name: accepted ? '确认' : '拒绝' }));

    await waitFor(() => expect(mockApi.respondToTaskRequest).toHaveBeenCalledOnce());
    expect(mockApi.respondToTaskRequest.mock.calls[0]![0]).toMatchObject({
      taskId: ids.task,
      sessionId: ids.session,
      requestId: ids.request,
      answer: { confirmed: accepted },
    });
    await waitFor(() => expect(document.querySelector('#task-pending form')).not.toBeInTheDocument());
  });

  it.each([true, false])('submits a plan action only from its explicit button (%s)', async accepted => {
    const user = userEvent.setup();
    const task = structuredClone(waitingTask);
    const plan = {
      planId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      revision: 1,
      change: 'initial' as const,
      summary: '先核对公开页面',
      details: '读取页面后再整理结果。',
      reason: '需要先确认执行范围',
      basis: '用户目标',
      phase: 'proposed' as const,
    };
    task.pending = [{ sessionId: ids.session, agentName: 'Browser Agent', request: null, plan }];
    const snapshot = structuredClone(workspace);
    snapshot.tasks[0] = structuredClone(task);
    mockApi.getWorkspace.mockImplementation(async () => structuredClone(snapshot));
    let answered = false;
    mockApi.getTask.mockImplementation(async () => ({ task: answered ? { ...structuredClone(task), pending: [] } : structuredClone(task), messages: [], events: [], runs: [] }));
    mockApi.respondToTaskPlan.mockImplementation(async () => { answered = true; snapshot.tasks[0]!.pending = []; });
    localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted');
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const pending = await waitFor(() => {
      const form = document.querySelector<HTMLFormElement>('#task-pending form');
      expect(form).not.toBeNull();
      return form!;
    });
    fireEvent.submit(pending);
    expect(mockApi.respondToTaskPlan).not.toHaveBeenCalled();
    await user.click(within(pending).getByRole('button', { name: accepted ? '确认方案' : '拒绝方案' }));

    await waitFor(() => expect(mockApi.respondToTaskPlan).toHaveBeenCalledOnce());
    expect(mockApi.respondToTaskPlan.mock.calls[0]![0]).toEqual({
      taskId: ids.task,
      sessionId: ids.session,
      planId: plan.planId,
      revision: plan.revision,
      accepted,
    });
    await waitFor(() => expect(document.querySelector('#task-pending form')).not.toBeInTheDocument());
  });

  it('enforces single-flight pending submission before consent and shows 提交中 feedback', async () => {
    const user = userEvent.setup();
    let resolveAnswer!: () => void;
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.respondToTaskRequest.mockImplementation(() => new Promise<void>(resolve => { resolveAnswer = resolve; }));
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    const form = document.querySelector<HTMLFormElement>('#task-pending form')!;
    const textarea = within(form).getByRole('textbox', { name: '你的回答' });
    await user.type(textarea, '快速双击待办回答');

    const submit = within(form).getByRole('button', { name: '提交回答' });
    fireEvent.click(submit);
    fireEvent.submit(form);
    fireEvent.click(submit);

    expect(await screen.findByRole('alertdialog', { name: '允许本地任务执行？' })).toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(mockApi.respondToTaskRequest).toHaveBeenCalledTimes(1));
    expect(form).toHaveAttribute('aria-busy', 'true');
    expect(submit).toBeDisabled();
    expect(submit).toHaveTextContent('提交中…');

    resolveAnswer();
    await waitFor(() => expect(form).toHaveAttribute('aria-busy', 'false'));
  });

  it('shows keyboard-discoverable title expansion in header and TaskHistory when title is truncated', async () => {
    const user = userEvent.setup();
    const longTitle = '极长任务标题'.repeat(16);
    const longTask = { ...structuredClone(waitingTask), title: longTitle };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [longTask] });
    mockApi.getTask.mockResolvedValue({ task: longTask, messages: [], events: [], runs: [] });

    const originalScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get() { return this.id === 'task-space-title' ? 500 : 0; },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() { return this.id === 'task-space-title' ? 180 : 0; },
    });
    try {
      renderApp();
      await screen.findByRole('heading', { name: longTitle, level: 1 });
      const expand = await screen.findByRole('button', { name: '查看完整标题' });
      await user.click(expand);
      expect(await screen.findByRole('dialog', { name: '完整任务标题' })).toHaveTextContent(longTitle);

      await openHistory(user);
      const history = document.querySelector<HTMLElement>('#task-history-popover')!;
      const rowToggle = within(history).getByRole('button', { name: `查看完整标题 ${longTitle}` });
      await user.click(rowToggle);
      expect(rowToggle).toHaveAttribute('aria-expanded', 'true');
      expect(history.querySelector('.task-history__row--expanded')).not.toBeNull();
    } finally {
      if (originalScrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', originalScrollWidth);
      else delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
      if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  });
});
