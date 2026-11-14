import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import { ConfirmExecutionProvider } from '../../src/renderer/hooks/use-confirm-execution.tsx';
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

describe('React workspace shell', () => {
  beforeEach(() => {
    setViewportWidth(1500);
    useShell.setState({
      page: 'taskspace',
      taskId: null,
      taskSpaceId: null,
      taskOrigin: null,
      settingsOpen: false,
      settingsPage: 'general',
      newTaskOpen: false,
      taskRailOpen: false,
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
    mockApi.getUsage.mockResolvedValue({
      entries: 0,
      totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      byDay: [], byTask: [], byAgent: [], byModel: [],
    });
  });

  it('opens a task space with its real browser-capable Agent and preserves the task conversation', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    expect(document.querySelector('.all-work')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜索任务' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agent 管理' })).not.toBeInTheDocument();
    expect(screen.queryByText('Agent 模板')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '工作台' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '价格调研' })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-agent-session-id]')).toHaveLength(1);
    expect(screen.getByText('实时画面尚未接入')).toBeInTheDocument();
    const panel = screen.getByRole('complementary', { name: '任务交互' });
    await user.click(within(panel).getByRole('tab', { name: '成果' }));
    await user.click(within(panel).getByRole('button', { name: '完整记录与成果' }));
    expect(useShell.getState().taskId).toBe(ids.task);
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
    expect(document.querySelector('.rail-task-groups')).toHaveTextContent('任务读取失败');
    expect(screen.getByRole('button', { name: '新建任务' })).toBeDisabled();
    expect(screen.queryByRole('heading', { name: '价格调研' })).not.toBeInTheDocument();

    fail = false;
    await user.click(within(error).getByRole('button', { name: '重新读取' }));
    await waitFor(() => expect(document.querySelector<HTMLElement>('#app-error')?.hidden).toBe(true));
    expect(await screen.findByRole('heading', { name: '价格调研' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建任务' })).not.toBeDisabled();
  });

  it('keeps the multi-session card container while showing Browser Agents for one task', async () => {
    const extraSession = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const snapshot = structuredClone(workspace);
    snapshot.tasks[0]!.participants.push({ ...snapshot.tasks[0]!.participants[0]!, sessionId: extraSession, name: 'Browser Agent 2', action: '正在检索' });
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    mockApi.getTask.mockResolvedValue({ task: snapshot.tasks[0]!, messages: [], events: [], runs: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    expect(document.querySelectorAll('[data-agent-session-id]')).toHaveLength(2);
    expect(document.querySelector('[data-agent-session-id]')).toHaveAttribute('data-agent-session-id', ids.session);
    await user.click(screen.getByRole('button', { name: '向前移动 Browser Agent 2' }));
    expect(document.querySelector('[data-agent-session-id]')).toHaveAttribute('data-agent-session-id', extraSession);
    expect(JSON.parse(localStorage.getItem('codelead-card-order-v1:' + ids.task)!)[0]).toBe(extraSession);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await waitFor(() => expect(document.querySelector('[data-agent-session-id]')).toHaveAttribute('data-agent-session-id', extraSession));
    await user.click(screen.getAllByRole('button', { name: /查看 Agent/ })[0]!);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Browser Agent 2' })).toBeInTheDocument();
  });


  it('restores focus to the same Agent card after closing its Dockview inspection', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const card = document.querySelector<HTMLElement>('[data-agent-session-id="' + ids.session + '"]')!;
    const inspect = within(card).getByRole('button', { name: /查看 Agent/ });
    await user.click(inspect);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(inspect).toHaveFocus();
    expect(useShell.getState().taskSpaceId).toBe(ids.task);
  });

  it('navigates task coordination tabs by keyboard and keeps the message composer mounted', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(workspace.tasks[1]!), messages: [], events: [], runs: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const panel = screen.getByRole('complementary', { name: '任务交互' });
    const tablist = within(panel).getByRole('tablist', { name: '任务右侧视图' });
    const dialogue = within(tablist).getByRole('tab', { name: '对话' });
    const pending = within(tablist).getByRole('tab', { name: '待办' });
    const results = within(tablist).getByRole('tab', { name: '成果' });
    expect(dialogue).toHaveAttribute('aria-selected', 'true');
    const composer = within(panel).getByRole('textbox', { name: '当前任务消息' });
    await user.type(composer, '保留这个草稿');
    await user.click(pending);
    expect(panel).toHaveAttribute('data-pane', 'pending');
    expect(within(panel).getByRole('tabpanel', { name: '待办' })).toBeInTheDocument();
    expect(composer).toBeInTheDocument();
    pending.focus();
    await user.keyboard('{ArrowRight}');
    expect(results).toHaveAttribute('aria-selected', 'true');
    expect(within(panel).getByRole('tabpanel', { name: '成果' })).toBeInTheDocument();
    expect(composer).toHaveValue('保留这个草稿');
  });

  it('distinguishes confirmed results, latest replies and static evidence in the results tab', async () => {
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
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const panel = screen.getByRole('complementary', { name: '任务交互' });
    await user.click(within(panel).getByRole('tab', { name: '成果' }));
    expect(await within(panel).findByText('已确认整理结论')).toBeInTheDocument();
    expect(within(panel).getByText('最新过程回复')).toBeInTheDocument();
    expect(within(panel).getByText('已登记页面证据')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: '完整记录与成果' })).toBeInTheDocument();
  });

  it('reorders Agent cards by dragging and saves per-task card width without changing sessions', async () => {
    const snapshot = structuredClone(workspace);
    const secondSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    snapshot.tasks[0]!.participants.push({
      ...snapshot.tasks[0]!.participants[0]!, sessionId: secondSession, name: 'Browser Agent 2',
    });
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    mockApi.getTask.mockResolvedValue({ task: snapshot.tasks[0]!, messages: [], events: [], runs: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);

    const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-agent-session-id]'));
    expect(cards().map(card => card.dataset.agentSessionId)).toEqual([ids.session, secondSession]);
    const source = cards()[1]!;
    const target = cards()[0]!;
    const dataTransfer = { setData: () => {}, effectAllowed: 'move' };
    fireEvent.dragStart(source.querySelector('.task-space__agent-header')!, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    fireEvent.dragEnd(source.querySelector('.task-space__agent-header')!, { dataTransfer });
    expect(cards().map(card => card.dataset.agentSessionId)).toEqual([secondSession, ids.session]);
    expect(JSON.parse(localStorage.getItem('codelead-card-order-v1:' + ids.task)!)[0]).toBe(secondSession);

    await user.click(screen.getByRole('button', { name: '加宽卡片 Browser Agent 2' }));
    expect(cards()[0]).toHaveClass('task-space__agent-card--wide');
    expect(screen.getByRole('button', { name: '恢复卡片宽度 Browser Agent 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem('codelead-card-wide-v1:' + ids.task)!)).toContain(secondSession);

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await waitFor(() => expect(cards()[0]).toHaveClass('task-space__agent-card--wide'));
    expect(cards()[0]?.dataset.agentSessionId).toBe(secondSession);
    await user.click(screen.getByRole('button', { name: '恢复卡片宽度 Browser Agent 2' }));
    expect(cards()[0]).not.toHaveClass('task-space__agent-card--wide');
  });


  it('only loads a registered screenshot for the matching Browser Agent when requested', async () => {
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
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-agent-session-id]'));
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).queryByRole('button', { name: '查看静态截图' })).not.toBeInTheDocument();
    const load = await within(cards[1]!).findByRole('button', { name: '查看静态截图' });
    expect(mockApi.getTaskScreenshot).not.toHaveBeenCalled();
    await user.click(load);
    await waitFor(() => expect(mockApi.getTaskScreenshot).toHaveBeenCalledWith({
      taskId: ids.task, sessionId: otherSession, eventId: 42, path: 'shot.png',
    }));
    expect(await within(cards[1]!).findByRole('img', { name: '实际浏览器静态截图' })).toHaveAttribute('src', 'data:image/png;base64,aGVsbG8=');
    await user.click(within(cards[1]!).getByRole('button', { name: /查看 Agent/ }));
    const focus = await screen.findByRole('dialog');
    expect(await within(focus).findByRole('button', { name: '查看静态截图' })).toBeInTheDocument();
    expect(mockApi.getTaskScreenshot).toHaveBeenCalledTimes(1);
    await user.click(within(focus).getByRole('button', { name: '查看静态截图' }));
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
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const card = document.querySelector<HTMLElement>('[data-agent-session-id="' + ids.session + '"]')!;
    const load = await within(card).findByRole('button', { name: '查看静态截图' });
    await user.click(load);
    expect(await within(card).findByRole('alert')).toHaveTextContent('截图格式不受支持');
    expect(within(card).queryByRole('img', { name: '实际浏览器静态截图' })).not.toBeInTheDocument();
    expect(mockApi.getTaskScreenshot).toHaveBeenCalledTimes(1);
  });

  it('answers a pending request inline in Task Space without opening task details', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.respondToTaskRequest.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);

    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    expect(within(panel).getByText('公开资料范围？')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: '提交回答' })).toBeDisabled();
    await user.type(within(panel).getByRole('textbox', { name: '你的回答' }), '公开官网');
    await user.click(within(panel).getByRole('button', { name: '提交回答' }));
    expect(mockApi.respondToTaskRequest).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.respondToTaskRequest).toHaveBeenCalledWith({
      taskId: ids.task, sessionId: ids.session, requestId: ids.request, answer: { text: '公开官网' },
    }));
    expect(useShell.getState().taskId).toBeNull();
  });

  it('keeps inline messages scoped per task and participant with confirmed sending', async () => {
    const snapshot = structuredClone(workspace);
    const task = snapshot.tasks[1]!;
    const anotherSession = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    task.participants.push({ ...task.participants[0]!, sessionId: anotherSession, name: 'Browser Agent 2' });
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(snapshot.tasks.find(item => item.id === taskId)!),
      messages: [], events: [], runs: [],
    }));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    const message = within(panel).getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, 'A Agent 草稿');
    await chooseSelect(user, within(panel).getByRole('combobox', { name: '发送给' }), 'Browser Agent 2');
    expect(message).toHaveValue('');
    await user.type(message, '第二个 Browser Agent 的消息');
    await user.click(within(panel).getByRole('button', { name: '发送' }));
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledWith({
      taskId: ids.task2,
      sessionId: anotherSession,
      text: '第二个 Browser Agent 的消息',
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    }));
    expect(message).toHaveValue('');
    await chooseSelect(user, within(panel).getByRole('combobox', { name: '发送给' }), /^Browser Agent(?:（默认）)?$/);
    expect(message).toHaveValue('A Agent 草稿');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    expect(await screen.findByRole('textbox', { name: '当前任务消息' })).toHaveValue('A Agent 草稿');
  });

  it('searches and filters the task index without replacing the open task space', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    const sidebar = screen.getByRole('complementary', { name: '任务空间导航' });
    const search = screen.getByRole('searchbox', { name: '搜索任务' });
    await user.type(search, '整理');
    expect(sidebar.querySelectorAll('[data-task-id]')).toHaveLength(1);
    expect(within(sidebar).getByRole('button', { name: /竞品价格整理/ })).toBeInTheDocument();
    expect(within(sidebar).queryByRole('button', { name: /价格调研/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '价格调研' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(sidebar.querySelectorAll('[data-task-id]')).toHaveLength(2);
  });

  it('preserves the inline message draft when IPC sending is uncertain, with no automatic retry', async () => {
    let sendAttempted = false;
    const detail = { task: structuredClone(workspace.tasks[1]!), messages: [], events: [], runs: [] };
    mockApi.getTask.mockImplementation(async () => {
      if (sendAttempted) throw new Error('temporary read failure');
      return detail;
    });
    mockApi.sendTaskMessage.mockImplementation(async () => {
      sendAttempted = true;
      throw new Error('stream disconnected');
    });
    mockApi.getTaskSubmission.mockRejectedValueOnce(new Error('temporary evidence failure'));
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const panel = screen.getByRole('complementary', { name: '任务交互' });
    const message = within(panel).getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '不要重复执行');
    await user.click(within(panel).getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(within(panel).getByRole('status', { name: '' })).toHaveTextContent('发送结果未确认'));
    expect(message).toHaveValue('不要重复执行');
    expect(within(panel).getByRole('button', { name: '发送' })).toBeDisabled();
    expect(within(panel).getByRole('button', { name: '核对发送结果' })).toBeEnabled();
    expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1);

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const reopened = await screen.findByRole('complementary', { name: '任务交互' });
    expect(within(reopened).getByRole('textbox', { name: '当前任务消息' })).toHaveValue('不要重复执行');
    expect(within(reopened).getByRole('button', { name: '发送' })).toBeDisabled();
    expect(within(reopened).getByRole('button', { name: '核对发送结果' })).toBeEnabled();
  });

  it('waits for a fresh inline task detail before enabling send', async () => {
    const task2 = structuredClone(finishedTask);
    const first = { task: task2, messages: [], events: [], runs: [] };
    let task2Reads = 0;
    const heldReads: Array<(value: typeof first) => void> = [];
    localStorage.setItem(LAST_TASK_KEY, ids.task2);
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getTask.mockImplementation(async ({ taskId }) => {
      if (taskId !== ids.task2) {
        return { task: structuredClone(waitingTask), messages: [], events: [], runs: [] };
      }
      task2Reads++;
      if (task2Reads === 1) return first;
      return new Promise(resolve => { heldReads.push(resolve); });
    });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText(task2.title);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    await waitFor(() => expect(heldReads.length).toBeGreaterThan(0));
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    const message = within(panel).getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '等新读取完成');

    expect(within(panel).getByRole('button', { name: '发送' })).toBeDisabled();
    expect(within(panel).getByRole('status')).toHaveTextContent('任务记录读取中');
    heldReads.shift()!(structuredClone(first));
    await waitFor(() => expect(within(panel).getByRole('button', { name: '发送' })).toBeEnabled());
  });

  it.each(['retry', 'poll'] as const)('enables inline sending after an initially failed task read recovers via %s', async recovery => {
    const task = structuredClone(finishedTask);
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockRejectedValue(new Error('initial read failure'));
    const user = userEvent.setup();
    const { queryClient } = renderApp();
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    await within(panel).findByRole('alert');
    const message = within(panel).getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '读取恢复后发送');
    expect(within(panel).getByRole('button', { name: '发送' })).toBeDisabled();
    if (recovery === 'poll') {
      act(() => queryClient.setQueryData(['task', task.id], { task, messages: [], events: [], runs: [] }));
      expect(within(panel).getByRole('button', { name: '发送' })).toBeDisabled();
    }

    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [], messageCursor: 23 });
    if (recovery === 'retry') await user.click(within(panel).getByRole('button', { name: '重试' }));
    else await act(async () => { await queryClient.refetchQueries({ queryKey: ['task', task.id] }); });

    await waitFor(() => expect(within(panel).getByRole('button', { name: '发送' })).toBeEnabled());
    expect(message).toHaveValue('读取恢复后发送');
    expect(within(panel).queryByText('任务记录读取中，暂不可发送')).not.toBeInTheDocument();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
  });

  it('does not let a late inline retry unlock a different task', async () => {
    const first = structuredClone(finishedTask);
    const second = { ...structuredClone(finishedTask), id: ids.task, title: '新选择的任务' };
    const firstDetail = { task: first, messages: [], events: [], runs: [] };
    const secondDetail = { task: second, messages: [], events: [], runs: [] };
    let finishRetry!: (value: typeof firstDetail) => void;
    let finishSecond!: (value: typeof secondDetail) => void;
    localStorage.setItem(LAST_TASK_KEY, first.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [first, second] });
    mockApi.getTask.mockRejectedValue(new Error('initial read failure'));
    const user = userEvent.setup();
    renderApp();
    const firstPanel = await screen.findByRole('complementary', { name: '任务交互' });
    await within(firstPanel).findByRole('alert');
    mockApi.getTask.mockImplementation(({ taskId }) => taskId === first.id
      ? new Promise(resolve => { finishRetry = resolve; })
      : new Promise(resolve => { finishSecond = resolve; }));
    await user.click(within(firstPanel).getByRole('button', { name: '重试' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + second.id + '"]')!);
    const secondPanel = await screen.findByRole('complementary', { name: '任务交互' });
    await user.type(within(secondPanel).getByRole('textbox', { name: '当前任务消息' }), '新任务草稿');

    await act(async () => { finishRetry(firstDetail); });

    expect(within(secondPanel).getByRole('button', { name: '发送' })).toBeDisabled();
    expect(within(secondPanel).getByRole('textbox', { name: '当前任务消息' })).toHaveValue('新任务草稿');
    await act(async () => { finishSecond(secondDetail); });
    await waitFor(() => expect(within(secondPanel).getByRole('button', { name: '发送' })).toBeEnabled());
  });

  it('does not let a late inline send clear a draft entered after returning', async () => {
    const task2 = structuredClone(finishedTask);
    const detail = { task: task2, messages: [], events: [], runs: [] };
    let finishSend!: () => void;
    const sendPending = new Promise<{ runId: string }>(resolve => {
      finishSend = () => resolve({ runId: ids.request });
    });
    localStorage.setItem(LAST_TASK_KEY, ids.task2);
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getTask.mockImplementation(async ({ taskId }) => taskId === ids.task2
      ? detail
      : { task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.sendTaskMessage.mockImplementation(async () => sendPending);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText(task2.title);
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    const message = within(panel).getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '同一草稿');
    await user.click(within(panel).getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1));

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const returned = await screen.findByRole('complementary', { name: '任务交互' });
    const returnedMessage = within(returned).getByRole('textbox', { name: '当前任务消息' });
    await user.clear(returnedMessage);
    await user.type(returnedMessage, '同一草稿');

    await act(async () => {
      finishSend();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(returnedMessage).toHaveValue('同一草稿');
  });

  it('unlocks an inline message when exact evidence says it was not applied', async () => {
    const task = structuredClone(finishedTask);
    const draftKey = `${task.id}/${task.primarySessionId}`;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    mockApi.getTaskSubmission.mockResolvedValue('not-applied');
    useShell.getState().setDraft(draftKey, '可安全重新发送');
    useShell.getState().beginSend({
      kind: 'message',
      requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      taskId: task.id,
      sessionId: task.primarySessionId,
      draftKey,
      text: '可安全重新发送',
      originalDraft: '可安全重新发送',
      messageBaseline: 0,
      phase: 'uncertain',
      error: '发送结果未确认',
    });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText(task.title);
    const panel = await screen.findByRole('complementary', { name: '任务交互' });

    await user.click(within(panel).getByRole('button', { name: '核对发送结果' }));

    await waitFor(() => expect(within(panel).getByRole('button', { name: '发送' })).toBeEnabled());
    expect(within(panel).getByRole('textbox', { name: '当前任务消息' })).toHaveValue('可安全重新发送');
    expect(within(panel).getByRole('status')).toHaveTextContent('任务记录未发现本次消息，发送未生效');
  });

  it('opens directly into the selected task space without an overview page', async () => {
    const user = userEvent.setup();
    renderApp();
    expect((await screen.findAllByText('价格调研')).length).toBeGreaterThan(0);
    expect(await screen.findByRole('heading', { name: '价格调研' })).toBeInTheDocument();
    expect(document.querySelector('.all-work')).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '任务交互' })).toHaveTextContent('公开资料范围？');
    expect(document.querySelector('[data-task-id="' + ids.task + '"]')).toHaveAttribute('aria-current', 'page');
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

  it.each([390, 600])('closes the empty narrow navigation at %ipx before opening a new task and restores the visible trigger', async width => {
    setViewportWidth(width);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '从一个任务开始' });
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-task-nav')!);
    const rail = document.querySelector<HTMLElement>('.rail')!;
    const emptyCreate = rail.querySelector<HTMLButtonElement>('.rail-empty button')!;
    expect(emptyCreate).toHaveTextContent('新建任务');

    await user.click(emptyCreate);

    await waitFor(() => expect(rail).toHaveAttribute('data-open', 'false'));
    expect(rail).not.toHaveAttribute('role');
    expect(screen.getByRole('dialog', { name: '创建新任务' })).toBeInTheDocument();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    await user.click(document.querySelector<HTMLButtonElement>('[data-close="new-task-dialog"]')!);
    await waitFor(() => expect(document.querySelector('#toggle-task-nav')).toHaveFocus());
  });

  it('focuses the integrated task search with the standard shortcut', async () => {
    renderApp();
    await screen.findAllByText('价格调研');
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索任务' })).toHaveFocus());
  });

  it('opens the compact task drawer with focus in search and restores the trigger on Escape', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    const trigger = screen.getByRole('button', { name: '打开任务导航' });
    await user.click(trigger);
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索任务' })).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useShell.getState().taskRailOpen).toBe(false));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('exposes the compact task navigation as a modal drawer and isolates the background', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    const rail = document.querySelector<HTMLElement>('.rail')!;
    const topbar = document.querySelector<HTMLElement>('.topbar')!;
    const shell = document.querySelector<HTMLElement>('.shell')!;

    expect(rail).toHaveAttribute('role', 'dialog');
    expect(rail).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => {
      expect(topbar.inert).toBe(true);
      expect(shell.inert).toBe(true);
    });
    expect(topbar).toHaveAttribute('aria-hidden', 'true');
    expect(shell).toHaveAttribute('aria-hidden', 'true');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(rail).not.toHaveAttribute('role'));
    expect(rail).not.toHaveAttribute('aria-modal');
    expect(topbar.inert).toBe(false);
    expect(shell.inert).toBe(false);
    expect(topbar).not.toHaveAttribute('aria-hidden');
    expect(shell).not.toHaveAttribute('aria-hidden');
  });

  it('keeps one modal when a desktop navigation state becomes a narrow drawer', async () => {
    setViewportWidth(1024);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    screen.getByRole('heading', { name: '价格调研' }).focus();

    act(() => setViewportWidth(390));

    const rail = document.querySelector<HTMLElement>('.rail')!;
    const topbar = document.querySelector<HTMLElement>('.topbar')!;
    const shell = document.querySelector<HTMLElement>('.shell')!;
    await waitFor(() => expect(rail).toHaveAttribute('role', 'dialog'));
    await waitFor(() => expect(document.querySelector('.task-space__body')).toHaveAttribute('data-context-open', 'false'));
    expect(screen.queryByRole('dialog', { name: '任务交互' })).not.toBeInTheDocument();
    expect([...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]).toEqual([rail]);
    expect(topbar.inert).toBe(true);
    expect(shell.inert).toBe(true);
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索任务' })).toHaveFocus());

    await user.keyboard('{Escape}');

    await waitFor(() => expect(useShell.getState().taskRailOpen).toBe(false));
    expect(rail).not.toHaveAttribute('role');
    expect(topbar.inert).toBe(false);
    expect(shell.inert).toBe(false);
    expect(topbar).not.toHaveAttribute('aria-hidden');
    expect(shell).not.toHaveAttribute('aria-hidden');
    expect(document.querySelector('.task-space__body')).toHaveAttribute('data-context-open', 'false');
  });

  it('returns focus to the actual opener when the narrow navigation closes', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    const heading = screen.getByRole('heading', { name: '价格调研' });
    heading.focus();

    fireEvent.keyDown(document, { key: 'k', metaKey: true });

    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索任务' })).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useShell.getState().taskRailOpen).toBe(false));
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('returns focus to the visible navigation trigger when body opened the narrow navigation', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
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
      await waitFor(() => expect(useShell.getState().taskRailOpen).toBe(false));
      await waitFor(() => expect(document.querySelector('#toggle-task-nav')).toHaveFocus());
    } finally {
      if (originalTabIndex === null) document.body.removeAttribute('tabindex');
      else document.body.setAttribute('tabindex', originalTabIndex);
    }
  });

  it.each(['CodeLead 当前任务空间', '用量'])('returns focus to the visible navigation trigger after the narrow drawer opens %s', async name => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    const rail = document.querySelector<HTMLElement>('.rail')!;
    await user.click(within(rail).getByRole('button', { name }));

    await waitFor(() => expect(rail).toHaveAttribute('data-open', 'false'));
    await waitFor(() => expect(document.querySelector('#toggle-task-nav')).toHaveFocus());
  });

  it('moves focus out of a conversation that becomes a narrow overlay and closes', async () => {
    setViewportWidth(1024);
    renderApp();
    await screen.findAllByText('价格调研');
    const composer = screen.getByRole('textbox', { name: '当前任务消息' });
    composer.focus();

    act(() => setViewportWidth(390));

    await waitFor(() => expect(document.querySelector('.task-space__body')).toHaveAttribute('data-context-open', 'false'));
    expect(screen.queryByRole('dialog', { name: '任务交互' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '展开任务对话' })).toHaveFocus());
  });

  it('returns focus to the visible conversation toggle when a resize drops focus', async () => {
    setViewportWidth(1024);
    renderApp();
    await screen.findAllByText('价格调研');
    const composer = screen.getByRole('textbox', { name: '当前任务消息' });
    composer.focus();
    composer.blur();
    expect(document.activeElement).toBe(document.body);

    act(() => setViewportWidth(390));

    await waitFor(() => expect(document.querySelector('.task-space__body')).toHaveAttribute('data-context-open', 'false'));
    expect(screen.queryByRole('dialog', { name: '任务交互' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '展开任务对话' })).toHaveFocus());
  });

  it('keeps task search text when Escape ends IME composition', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    const search = screen.getByRole('searchbox', { name: '搜索任务' });
    await user.type(search, '价格');

    fireEvent.keyDown(search, { key: 'Escape', isComposing: true, keyCode: 229 });

    expect(search).toHaveValue('价格');
    expect(document.querySelector('.rail')).toHaveAttribute('data-open', 'true');
  });

  it('closes the narrow task navigation and its keyboard scope before opening settings', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    const dialog = await screen.findByRole('dialog', { name: '设置' });
    expect(document.querySelector('.rail')).toHaveAttribute('data-open', 'false');
    const category = within(dialog).getByRole('button', { name: '通用', current: 'page' });
    fireEvent.keyDown(category, { key: 'Tab' });
    expect(document.querySelector('.rail')).toHaveAttribute('data-open', 'false');
  });

  it('returns focus to the visible navigation trigger after closing settings from the compact drawer', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await screen.findByRole('dialog', { name: '设置' });
    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument());
    await waitFor(() => expect(document.querySelector('#toggle-task-nav')).toHaveFocus());
  });

  it('keeps focus on the visible settings opener in the compact icon rail', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    const opener = document.querySelector<HTMLButtonElement>('#open-settings')!;
    await user.click(opener);
    await screen.findByRole('dialog', { name: '设置' });
    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('lets a narrow navigation filter consume Escape without closing the navigation', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    const trigger = screen.getByRole('combobox', { name: '筛选任务状态' });
    await user.click(trigger);
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(document.querySelector('.rail')).toHaveAttribute('data-open', 'true');
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('keeps the narrow task conversation open when its recipient list consumes Escape', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '展开任务对话' }));
    const panel = await screen.findByRole('dialog', { name: '任务交互' });
    const trigger = within(panel).getByRole('combobox', { name: '发送给' });
    await user.click(trigger);
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(document.querySelector('.task-space__body')).toHaveAttribute('data-context-open', 'true');
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('restores focus to the settings opener after closing a controlled dialog', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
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
    await screen.findAllByText('价格调研');
    const sidebar = screen.getByRole('complementary', { name: '任务空间导航' });
    expect(sidebar.querySelector('[data-task-id="' + ids.task2 + '"]')).not.toBeInTheDocument();

    await chooseSelect(user, screen.getByRole('combobox', { name: '筛选任务状态' }), '已归档');
    await waitFor(() => expect(sidebar.querySelector('[data-task-id="' + ids.task2 + '"]')).toBeInTheDocument());
    expect(sidebar.querySelector('[data-task-id="' + ids.task + '"]')).not.toBeInTheDocument();
    expect(sidebar.querySelector('[data-task-id="' + ids.task2 + '"]')).toHaveTextContent('已归档');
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
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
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
    expect(useShell.getState().taskId).toBe(created.id);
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
    await user.click(document.querySelector<HTMLButtonElement>('[data-close="new-task-dialog"]')!);
  });

  it('keeps a task draft isolated when switching tasks and opens pending answers', async () => {
    const user = userEvent.setup();
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: taskId === ids.task ? structuredClone(waitingTask) : structuredClone(workspace.tasks[1]!),
      messages: [],
      events: [],
      runs: [],
    }));
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    await waitFor(() => expect(within(panel).getByText('公开资料范围？')).toBeInTheDocument());
    const answer = within(panel).getByRole('textbox', { name: '你的回答' });
    const submit = document.querySelector<HTMLButtonElement>('[data-answer-submit]')!;
    expect(submit).toBeDisabled();
    await user.type(answer, '   ');
    expect(submit).toBeDisabled();
    await user.type(answer, '官方网站');
    expect(submit).not.toBeDisabled();
    await user.click(within(panel).getByRole('tab', { name: '对话' }));
    await user.type(within(panel).getByRole('textbox', { name: '当前任务消息' }), 'A 任务草稿');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    expect(await screen.findByRole('heading', { name: '竞品价格整理' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    expect(await screen.findByRole('textbox', { name: '当前任务消息' })).toHaveValue('A 任务草稿');
  });

  it('keeps Task Space send reconciliation single-flight after switching tasks and back', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    const detail = { task: structuredClone(task), messages: [], events: [], runs: [] };
    let finishCheck!: (value: 'applied') => void;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [waitingTask, task] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => taskId === task.id
      ? structuredClone(detail)
      : { task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    mockApi.getTaskSubmission.mockImplementation(() => new Promise<'applied'>(resolve => {
      finishCheck = resolve;
    }));
    renderApp();

    await screen.findByRole('heading', { name: task.title, level: 1 });
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    await user.type(within(panel).getByRole('textbox', { name: '当前任务消息' }), '等待自动核对');
    const send = within(panel).getByRole('button', { name: '发送' });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(mockApi.getTaskSubmission).toHaveBeenCalledOnce());

    await user.click(document.querySelector<HTMLButtonElement>(`[data-space-id="${ids.task}"]`)!);
    await screen.findByRole('heading', { name: waitingTask.title, level: 1 });
    await user.click(document.querySelector<HTMLButtonElement>(`[data-space-id="${ids.task2}"]`)!);
    await screen.findByRole('heading', { name: task.title, level: 1 });
    const returned = screen.getByRole('complementary', { name: '任务交互' });

    expect(within(returned).queryByRole('button', { name: '核对发送结果' })).not.toBeInTheDocument();
    expect(within(returned).getByText('正在发送，等待任务记录确认')).toBeInTheDocument();
    expect(mockApi.getTaskSubmission).toHaveBeenCalledOnce();

    await act(async () => {
      finishCheck('applied');
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(useShell.getState().sendTransactions).toEqual({}));
    expect(mockApi.getTaskSubmission).toHaveBeenCalledOnce();
  });

  it('exposes one task detail tabpanel labelled by the selected tab', async () => {
    const user = userEvent.setup();
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    await user.click(within(panel).getByRole('tab', { name: '成果' }));
    await user.click(within(panel).getByRole('button', { name: '完整记录与成果' }));
    await waitFor(() => expect(document.querySelector('#task-dialog')).toBeInTheDocument());
    const dialog = document.querySelector<HTMLElement>('#task-dialog')!;

    const selected = within(dialog).getByRole('tab', { selected: true });
    const panels = within(dialog).getAllByRole('tabpanel');
    expect(panels).toHaveLength(1);
    expect(selected).toHaveAttribute('aria-controls', panels[0]!.id);
    expect(panels[0]).toHaveAttribute('aria-labelledby', selected.id);

    await user.click(within(dialog).getByRole('tab', { name: '任务对话' }));
    const conversationTab = within(dialog).getByRole('tab', { selected: true });
    const conversationPanels = within(dialog).getAllByRole('tabpanel');
    expect(conversationPanels).toHaveLength(1);
    expect(conversationTab).toHaveAttribute('aria-controls', conversationPanels[0]!.id);
    expect(conversationPanels[0]).toHaveAttribute('aria-labelledby', conversationTab.id);
  });

  it('wraps task detail tab navigation at both ends with arrow keys', async () => {
    const user = userEvent.setup();
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    await user.click(within(panel).getByRole('tab', { name: '成果' }));
    await user.click(within(panel).getByRole('button', { name: '完整记录与成果' }));
    await waitFor(() => expect(document.querySelector('#task-dialog')).toBeInTheDocument());
    const dialog = document.querySelector<HTMLElement>('#task-dialog')!;
    await waitFor(() => expect(document.querySelector('#task-title')).toHaveFocus());

    const first = within(dialog).getByRole('tab', { name: '当前状态' });
    const last = within(dialog).getByRole('tab', { name: '完整工作记录' });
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
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const pending = await waitFor(() => {
      const form = document.querySelector<HTMLFormElement>('.task-space__inline-pending form');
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
    await waitFor(() => expect(document.querySelector('.task-space__inline-pending form')).not.toBeInTheDocument());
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
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    const pending = await waitFor(() => {
      const form = document.querySelector<HTMLFormElement>('.task-space__inline-pending form');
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
    await waitFor(() => expect(document.querySelector('.task-space__inline-pending form')).not.toBeInTheDocument());
  });

});
