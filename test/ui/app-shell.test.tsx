import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import { ConfirmExecutionProvider } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { DEFAULT_UI_SETTINGS, loadUiSettings, saveUiSettings, UI_SETTINGS_KEY } from '../../src/renderer/lib/ui-settings.ts';
import { LAST_PROJECT_KEY, LAST_TASK_KEY, resetSelectedProjectId, useShell } from '../../src/renderer/stores/shell.ts';
import { agentState, at, ids, waitingTask, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.matchMedia = (query: string) => ({
    matches: /\d/.test(query) ? query.includes('min-width') ? width >= Number(query.match(/\d+/)![0]) : width <= Number(query.match(/\d+/)![0]) : false,
    media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }) as MediaQueryList;
}

function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmActionProvider><ConfirmExecutionProvider><App /></ConfirmExecutionProvider></ConfirmActionProvider>
      </UiSettingsProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

async function chooseSelect(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, optionName: string | RegExp) {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: optionName }));
}

async function projectOptionIds(user: ReturnType<typeof userEvent.setup>) {
  if (document.querySelector<HTMLElement>('#project-menu')?.hasAttribute('hidden') !== false) {
    await user.click(document.querySelector<HTMLButtonElement>('#project-trigger')!);
    await waitFor(() => expect(document.querySelector('#project-menu')).not.toHaveAttribute('hidden'));
  }
  const ids = [...document.querySelectorAll<HTMLElement>('#project-menu [data-project-option]')]
    .map(option => option.dataset.projectOption);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(!document.querySelector('#project-menu') || document.querySelector('#project-menu')!.hasAttribute('hidden')).toBe(true));
  return ids;
}

describe('React workspace shell', () => {
  beforeEach(() => {
    setViewportWidth(1500);
    useShell.setState({
      page: 'taskspace',
      selectedProjectId: '',
      taskId: null,
      taskSpaceId: null,
      taskOrigin: null,
      settingsOpen: false,
      settingsPage: 'general',
      newTaskOpen: false,
      taskRailOpen: false,
      definitionId: null,
      drafts: {},
      answers: {},
      toast: '',
      toastSequence: 0,
    });
    localStorage.clear();
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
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
    expect(screen.getByRole('button', { name: 'Agent 管理' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '工作台' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '价格调研' })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-agent-session-id]')).toHaveLength(1);
    expect(screen.getByText('实时画面尚未接入')).toBeInTheDocument();
    const panel = screen.getByRole('complementary', { name: '任务交互' });
    await user.click(within(panel).getByRole('tab', { name: '成果' }));
    await user.click(within(panel).getByRole('button', { name: '完整记录与成果' }));
    expect(useShell.getState().taskId).toBe(ids.task);
  });

  it('shows multiple same-definition Browser Agents within one task and preserves card order', async () => {
    const extraSession = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const snapshot = structuredClone(workspace);
    snapshot.tasks[0]!.participants.push({ ...snapshot.tasks[0]!.participants[0]!, sessionId: extraSession, name: 'Research', action: '正在检索' });
    mockApi.getWorkspace.mockResolvedValue(snapshot);
    mockApi.getTask.mockResolvedValue({ task: snapshot.tasks[0]!, messages: [], events: [], runs: [] });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    expect(document.querySelectorAll('[data-agent-session-id]')).toHaveLength(2);
    expect(document.querySelector('[data-agent-session-id]')).toHaveAttribute('data-agent-session-id', ids.session);
    await user.click(screen.getByRole('button', { name: '向前移动 Research' }));
    expect(document.querySelector('[data-agent-session-id]')).toHaveAttribute('data-agent-session-id', extraSession);
    expect(JSON.parse(localStorage.getItem('codelead-card-order-v1:' + ids.task)!)[0]).toBe(extraSession);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await waitFor(() => expect(document.querySelector('[data-agent-session-id]')).toHaveAttribute('data-agent-session-id', extraSession));
    await user.click(screen.getAllByRole('button', { name: /查看 Agent/ })[0]!);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Research' })).toBeInTheDocument();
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
    expect(within(panel).getByRole('tabpanel', { name: '待办' })).toBeInTheDocument();
    pending.focus();
    await user.keyboard('{ArrowRight}');
    expect(results).toHaveAttribute('aria-selected', 'true');
    expect(within(panel).getByRole('tabpanel', { name: '成果' })).toBeInTheDocument();
    expect(composer).toHaveValue('保留这个草稿');
  });

  it('distinguishes confirmed results, latest replies and static evidence in the results tab', async () => {
    const task = structuredClone(workspace.tasks[1]!);
    task.latestRun = { id: ids.request, agentId: ids.session2, projectId: ids.project2, senderAgentId: null, status: 'succeeded', text: '完成审阅', result: '已确认审阅结论', error: null, startedAt: at, finishedAt: at };
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [{ id: 'message-1', agentId: ids.session2, senderAgentId: null, runId: null, role: 'assistant', text: '最新过程回复', at, sessionId: ids.session2, agentName: '通用 Agent', senderName: null }],
      events: [{ id: 8, projectId: ids.project2, agentId: ids.session2, runId: null, at, kind: 'browser', text: '已登记页面证据', exitCode: 0, browser: { screenshots: ['review.png'] } }],
      runs: [task.latestRun!],
    });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const panel = screen.getByRole('complementary', { name: '任务交互' });
    await user.click(within(panel).getByRole('tab', { name: '成果' }));
    expect(await within(panel).findByText('已确认审阅结论')).toBeInTheDocument();
    expect(within(panel).getByText('最新过程回复')).toBeInTheDocument();
    expect(within(panel).getByText('已登记页面证据')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: '完整记录与成果' })).toBeInTheDocument();
  });

  it('reorders Agent cards by dragging and saves per-task card width without changing sessions', async () => {
    const snapshot = structuredClone(workspace);
    const secondSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    snapshot.tasks[0]!.participants.push({
      ...snapshot.tasks[0]!.participants[0]!, sessionId: secondSession, name: 'Browser Research',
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

    await user.click(screen.getByRole('button', { name: '加宽卡片 Browser Research' }));
    expect(cards()[0]).toHaveClass('task-space__agent-card--wide');
    expect(screen.getByRole('button', { name: '恢复卡片宽度 Browser Research' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem('codelead-card-wide-v1:' + ids.task)!)).toContain(secondSession);

    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    await waitFor(() => expect(cards()[0]).toHaveClass('task-space__agent-card--wide'));
    expect(cards()[0]?.dataset.agentSessionId).toBe(secondSession);
    await user.click(screen.getByRole('button', { name: '恢复卡片宽度 Browser Research' }));
    expect(cards()[0]).not.toHaveClass('task-space__agent-card--wide');
  });


  it('only loads a registered screenshot for the matching Browser Agent when requested', async () => {
    const snapshot = structuredClone(workspace);
    const otherSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    snapshot.tasks[0]!.participants.push({ ...snapshot.tasks[0]!.participants[0]!, sessionId: otherSession, name: 'Browser Research' });
    const event = {
      id: 42,
      projectId: ids.project,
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
      id: 72, projectId: ids.project, agentId: ids.session, runId: null,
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
    task.participants.push({ ...task.participants[0]!, sessionId: anotherSession, name: 'Research' });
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
    await chooseSelect(user, within(panel).getByRole('combobox', { name: '发送给' }), 'Research');
    expect(message).toHaveValue('');
    await user.type(message, 'Research 的消息');
    await user.click(within(panel).getByRole('button', { name: '发送' }));
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledWith({
      taskId: ids.task2, sessionId: anotherSession, text: 'Research 的消息',
    }));
    expect(message).toHaveValue('');
    await chooseSelect(user, within(panel).getByRole('combobox', { name: '发送给' }), /通用 Agent/);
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
    await user.type(search, '代码');
    expect(sidebar.querySelectorAll('[data-task-id]')).toHaveLength(1);
    expect(within(sidebar).getByRole('button', { name: /代码审阅/ })).toBeInTheDocument();
    expect(within(sidebar).queryByRole('button', { name: /价格调研/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '价格调研' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(sidebar.querySelectorAll('[data-task-id]')).toHaveLength(2);
  });

  it('preserves the inline message draft when IPC sending is uncertain, with no automatic retry', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(workspace.tasks[1]!), messages: [], events: [], runs: [] });
    mockApi.sendTaskMessage.mockRejectedValueOnce(new Error('stream disconnected'));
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
    expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1);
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
    expect(await screen.findByRole('heading', { name: '代码审阅' })).toBeInTheDocument();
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
    expect(await screen.findByRole('heading', { name: '代码审阅' })).toBeInTheDocument();
    expect(useShell.getState().taskSpaceId).toBe(ids.task2);
    expect(localStorage.getItem(LAST_TASK_KEY)).toBe(ids.task2);
  });

  it('falls back safely when the open task is deleted and shows the new-task state when none remain', async () => {
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    const { queryClient } = renderApp();
    expect(await screen.findByRole('heading', { name: '价格调研' })).toBeInTheDocument();
    act(() => queryClient.setQueryData(['workspace'], { ...structuredClone(workspace), tasks: [structuredClone(workspace.tasks[1]!)] }));
    expect(await screen.findByRole('heading', { name: '代码审阅' })).toBeInTheDocument();
    expect(localStorage.getItem(LAST_TASK_KEY)).toBe(ids.task2);

    act(() => queryClient.setQueryData(['workspace'], { ...structuredClone(workspace), tasks: [] }));
    expect(await screen.findByRole('heading', { name: '从一个任务开始' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /新建第一个任务/ })).toBeEnabled();
    expect(useShell.getState().taskSpaceId).toBeNull();
    expect(localStorage.getItem(LAST_TASK_KEY)).toBeNull();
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

  it('lets a narrow navigation filter consume Escape without closing the navigation', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '打开任务导航' }));
    const trigger = screen.getByRole('combobox', { name: '筛选项目' });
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
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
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

  it('filters by project and returns focus from the project listbox', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderApp();
    await screen.findAllByText('价格调研');

    const trigger = document.querySelector<HTMLButtonElement>('#project-trigger')!;
    await user.click(trigger);
    const menu = document.querySelector<HTMLElement>('#project-menu')!;
    expect(menu).not.toHaveAttribute('hidden');
    expect(within(menu).getAllByRole('option')).toHaveLength(3);
    await user.click(within(menu).getByRole('option', { name: /CodeLead/ }));

    await waitFor(() => expect(document.querySelector('[data-task-id="' + ids.task + '"]')).not.toBeInTheDocument());
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('CodeLead');
    expect(menu).toHaveAttribute('hidden');

    expect(document.querySelector('[data-task-id="' + ids.task2 + '"]')).toHaveTextContent('代码审阅');

    await user.click(trigger);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(menu).toHaveAttribute('hidden'));
    expect(document.activeElement).toBe(trigger);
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

  it('shows a valid thinking option for a new agent without a saved model', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(screen.getByRole('button', { name: 'Agent 管理' }));
    await user.click(await screen.findByRole('button', { name: '新建 Agent' }));
    const thinking = screen.getByRole('combobox', { name: '思考等级' });
    expect(thinking).toBeDisabled();
    expect(thinking).toHaveTextContent('跟随新任务默认模型');
  });

  it('supports thinking levels for model IDs containing a slash', async () => {
    const user = userEvent.setup();
    const state = structuredClone(agentState);
    state.catalog.push({
      id: 'openrouter',
      name: 'OpenRouter',
      configured: true,
      authTypes: ['api_key'],
      models: [{ id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4', thinkingLevels: ['low', 'medium', 'high'] }],
    });
    mockApi.getAgentState.mockResolvedValue(state);
    mockApi.saveAgentDefinition.mockResolvedValue(undefined);
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(screen.getByRole('button', { name: 'Agent 管理' }));
    await user.click(await screen.findByRole('button', { name: '新建 Agent' }));
    await user.type(document.querySelector<HTMLInputElement>('#definition-name')!, '斜杠模型 Agent');
    await chooseSelect(user, screen.getByRole('combobox', { name: '模型' }), 'OpenRouter · Claude Sonnet 4');
    const thinking = screen.getByRole('combobox', { name: '思考等级' });
    expect(thinking).toBeEnabled();
    expect(thinking).toHaveTextContent('中');
    await user.click(thinking);
    expect(await screen.findByRole('option', { name: '低' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '中' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '高' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(document.querySelector<HTMLButtonElement>('#definition-save')!);
    await waitFor(() => expect(mockApi.saveAgentDefinition).toHaveBeenCalledOnce());
    expect(mockApi.saveAgentDefinition.mock.calls[0]![0]).toMatchObject({
      name: '斜杠模型 Agent',
      model: { provider: 'openrouter', model: 'anthropic/claude-sonnet-4', thinkingLevel: 'medium' },
    });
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
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({ projectId: ids.project, title: '新任务' });
    expect(mockApi.sendTaskMessage).toHaveBeenCalledOnce();
  });

  it('keeps the draft and reports an invalid project when it is removed during execution confirmation', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '保留新任务草稿');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    queryClient.setQueryData(['workspace'], {
      ...structuredClone(workspace),
      projects: [structuredClone(workspace.projects[1]!)],
      tasks: [structuredClone(workspace.tasks[1]!)],
    });
    await waitFor(() => expect(screen.queryByText('价格调研')).not.toBeInTheDocument());
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(document.querySelector('#new-task-error')).toHaveTextContent('所选项目已不存在，请重新选择后再创建'));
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
    expect(await screen.findByRole('heading', { name: '代码审阅' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task + '"]')!);
    expect(await screen.findByRole('textbox', { name: '当前任务消息' })).toHaveValue('A 任务草稿');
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

    await user.click(within(dialog).getByRole('tab', { name: '任务群聊' }));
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

  it('blocks sending to archived task participants and enables their saved draft after reactivation', async () => {
    const user = userEvent.setup();
    const researchId = '10000000-0000-4000-8000-000000000003';
    const researchSessionId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const currentWorkspace = structuredClone(workspace);
    const task = currentWorkspace.tasks.find(item => item.id === ids.task2)!;
    task.participants.push({
      ...task.participants[0]!, sessionId: researchSessionId, definitionId: researchId, name: 'Research', role: 'specialist',
    });
    currentWorkspace.agents.push({
      ...currentWorkspace.agents[0]!, id: researchId, name: 'Research', role: 'specialist', archived: true,
    });
    mockApi.getWorkspace.mockResolvedValue(structuredClone(currentWorkspace));
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });

    const { queryClient } = renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + ids.task2 + '"]')!);
    const panel = await screen.findByRole('complementary', { name: '任务交互' });
    const recipient = within(panel).getByRole('combobox', { name: '发送给' });
    await user.click(recipient);
    expect(await screen.findByRole('option', { name: /Research.*已停用/ })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Research.*已停用/ }));
    const draft = within(panel).getByRole('textbox', { name: '当前任务消息' });
    await user.type(draft, '继续调研');
    const send = within(panel).getByRole('button', { name: '发送' });
    expect(send).toBeDisabled();
    expect(panel.querySelector('.task-space__compose-footer [role="status"]')).toHaveTextContent('已停用');
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();

    act(() => queryClient.setQueryData(['workspace'], {
      ...currentWorkspace,
      agents: currentWorkspace.agents.map(agent => agent.id === researchId ? { ...agent, archived: false } : agent),
    }));
    await waitFor(() => expect(send).not.toBeDisabled());
    expect(draft).toHaveValue('继续调研');
    expect(panel.querySelector('.task-space__compose-footer [role="status"]')).not.toHaveTextContent('已停用');
  });

  it.each([true, false])('submits a confirmation pending action (%s)', async accepted => {
    const user = userEvent.setup();
    const task = structuredClone(waitingTask);
    task.pending = [{
      sessionId: ids.session,
      agentName: '通用 Agent',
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
    task.pending = [{ sessionId: ids.session, agentName: '通用 Agent', request: null, plan }];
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

  it('refreshes after deleting the selected project and restores an existing project on restart', async () => {
    const user = userEvent.setup();
    mockApi.deleteProject.mockResolvedValue(undefined);
    mockApi.getWorkspace.mockResolvedValueOnce(structuredClone(workspace)).mockResolvedValue({
      ...structuredClone(workspace),
      projects: [structuredClone(workspace.projects[1]!)],
      tasks: [structuredClone(workspace.tasks[1]!)],
    });
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#project-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-option="' + ids.project2 + '"]')!);
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('CodeLead'));
    await user.click(document.querySelector<HTMLButtonElement>('#project-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-option="' + ids.project + '"]')!);
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('市场调研'));
    await user.click(document.querySelector<HTMLButtonElement>('#project-delete')!);
    await user.click(document.querySelector<HTMLButtonElement>('#confirm-action-confirm')!);
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('全部项目'));
    expect(mockApi.getWorkspace.mock.calls.length).toBeGreaterThan(1);

    localStorage.setItem(LAST_PROJECT_KEY, ids.project2);
    act(() => resetSelectedProjectId());
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('CodeLead');
    saveUiSettings({ ...DEFAULT_UI_SETTINGS, restoreLastProject: false });
    act(() => resetSelectedProjectId());
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('全部项目');
  });

  it('migrates a legacy bare project ID without treating settings JSON as a project', () => {
    localStorage.setItem(UI_SETTINGS_KEY, ids.project2);
    localStorage.removeItem(LAST_PROJECT_KEY);
    act(() => resetSelectedProjectId());
    expect(useShell.getState().selectedProjectId).toBe(ids.project2);
    expect(localStorage.getItem(LAST_PROJECT_KEY)).toBe(ids.project2);

    localStorage.removeItem(LAST_PROJECT_KEY);
    saveUiSettings(DEFAULT_UI_SETTINGS);
    act(() => resetSelectedProjectId());
    expect(useShell.getState().selectedProjectId).toBe('');
    expect(localStorage.getItem(LAST_PROJECT_KEY)).toBeNull();
  });

  it('keeps UI settings when a project is selected afterwards', () => {
    expect(UI_SETTINGS_KEY).not.toBe(LAST_PROJECT_KEY);
    useShell.getState().setSelectedProjectId(ids.project2);
    saveUiSettings({ ...DEFAULT_UI_SETTINGS, density: 'compact' });
    expect(localStorage.getItem(LAST_PROJECT_KEY)).toBe(ids.project2);
    expect(loadUiSettings().density).toBe('compact');
    act(() => resetSelectedProjectId());
    expect(useShell.getState().selectedProjectId).toBe(ids.project2);
  });

  it('keeps the last project when UI settings are saved afterwards', () => {
    saveUiSettings({ ...DEFAULT_UI_SETTINGS, density: 'compact' });
    useShell.getState().setSelectedProjectId(ids.project2);
    expect(loadUiSettings().density).toBe('compact');
    expect(localStorage.getItem(LAST_PROJECT_KEY)).toBe(ids.project2);
    act(() => resetSelectedProjectId());
    expect(useShell.getState().selectedProjectId).toBe(ids.project2);
  });

  it('keeps a newly added project visible through stale, failed, and fresh workspace refreshes', async () => {
    const user = userEvent.setup();
    const added = { id: '33333333-3333-4333-8333-333333333333', name: '新项目', path: '/synthetic/new', createdAt: '2026-11-03T08:00:00.000Z', busy: false };
    mockApi.chooseProjectDirectory.mockResolvedValue({ selectionId: 'selection-1', path: added.path });
    mockApi.addProject.mockResolvedValue(added);
    mockApi.createTask.mockResolvedValue(structuredClone(waitingTask));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
    const { queryClient } = renderApp();
    await screen.findAllByText('价格调研');

    await user.click(screen.getByRole('button', { name: '添加本机项目' }));
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('新项目'));
    expect(useShell.getState().selectedProjectId).toBe(added.id);

    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    await queryClient.refetchQueries({ queryKey: ['workspace'] });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('新项目');
    expect(useShell.getState().selectedProjectId).toBe(added.id);

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(screen.getByRole('combobox', { name: '任务所在项目' })).toHaveTextContent('新项目'));
    await waitFor(() => expect(document.querySelector('#model-trigger-label')).toHaveTextContent('合成模型'));
    expect(document.querySelector('#new-task-error')).toHaveTextContent('');
    expect(document.querySelector<HTMLButtonElement>('#send')).not.toBeDisabled();
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '新项目任务');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({ projectId: added.id, title: '新项目任务' });
    act(() => useShell.getState().closeTask());

    mockApi.getWorkspace.mockRejectedValueOnce(new Error('synthetic refresh failure'));
    await queryClient.refetchQueries({ queryKey: ['workspace'] });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('新项目');
    expect(useShell.getState().selectedProjectId).toBe(added.id);

    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), projects: [...workspace.projects, added] });
    await queryClient.refetchQueries({ queryKey: ['workspace'] });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('新项目');
    expect(useShell.getState().selectedProjectId).toBe(added.id);

    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    await queryClient.refetchQueries({ queryKey: ['workspace'] });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(await projectOptionIds(user)).not.toContain(added.id);
  });

  it('does not resurrect a pending project after deleting it before refresh', async () => {
    const user = userEvent.setup();
    const added = { id: '33333333-3333-4333-8333-333333333333', name: '待删除项目', path: '/synthetic/delete', createdAt: '2026-11-03T08:00:00.000Z', busy: false };
    mockApi.chooseProjectDirectory.mockResolvedValue({ selectionId: 'selection-2', path: added.path });
    mockApi.addProject.mockResolvedValue(added);
    mockApi.deleteProject.mockResolvedValue(undefined);
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(screen.getByRole('button', { name: '添加本机项目' }));
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('待删除项目'));
    await user.click(document.querySelector<HTMLButtonElement>('#project-delete')!);
    await user.click(document.querySelector<HTMLButtonElement>('#confirm-action-confirm')!);
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('全部项目'));
    expect(mockApi.deleteProject).toHaveBeenCalledOnce();
    expect(useShell.getState().selectedProjectId).toBe('');
    expect(await projectOptionIds(user)).not.toContain(added.id);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('全部项目');
  });
});
