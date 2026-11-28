import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import type { TaskSummary } from '../../src/storage/workspace-contract.ts';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { ConfirmExecutionProvider, LOCAL_EXECUTION_CONSENT_KEY } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { LAST_TASK_KEY, useShell } from '../../src/renderer/stores/shell.ts';
import { agentState, at, finishedTask, ids, waitingTask, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmActionProvider>
          <ConfirmExecutionProvider><App /></ConfirmExecutionProvider>
        </ConfirmActionProvider>
      </UiSettingsProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

async function waitTaskReady(task = waitingTask) {
  await screen.findByRole('heading', { name: task.title, level: 1 });
  await waitFor(() => {
    expect(screen.queryByText('任务记录读取中，暂不可发送')).not.toBeInTheDocument();
    expect(document.querySelector('#task-read-error')).toBeNull();
  });
}

async function openHistory(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '任务历史' }));
  return screen.findByRole('dialog', { name: '任务历史' });
}

async function openRecords(user: ReturnType<typeof userEvent.setup>) {
  await user.click(document.querySelector<HTMLButtonElement>('#companion-records-toggle')!);
  return screen.findByRole('region', { name: '任务轨迹与工作记录' });
}

describe('task lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    useShell.setState({
      page: 'taskspace',
      taskSpaceId: null,
      settingsOpen: false,
      settingsPage: 'general',
      composeNewTask: false,
      composeFocusSeq: 0,
      companionMode: 'expanded',
      companionHotkey: 'Alt+Space',
      companionHotkeyConflict: false,
      historyOpen: false,
      selectedTarget: null,
      targetMode: 'auto',
      drafts: {},
      draftRevisions: {},
      sendTransactions: {},
      sendOperations: {},
      answers: {},
      toast: '',
      toastSequence: 0,
    });
    localStorage.clear();
    localStorage.setItem(LAST_TASK_KEY, ids.task);
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.getTaskSubmission.mockResolvedValue('applied');
    mockApi.getBrowserTree.mockResolvedValue({ running: false, port: null, error: null, browsers: [], pendingPairings: [] });
    mockApi.getBrowserBridgeInfo.mockResolvedValue({
      running: true,
      port: 37219,
      error: null,
      extensionPath: '/ext/chromium',
    });
    mockApi.focusBrowserTab.mockResolvedValue(undefined);
    mockApi.openBrowserTab.mockResolvedValue({ tabId: 99 });
    mockApi.getUsage.mockResolvedValue({
      entries: 0,
      totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      byDay: [], byTask: [], byAgent: [], byModel: [],
    });
    mockApi.getCompanionState.mockResolvedValue({
      mode: 'expanded',
      hotkey: 'Alt+Space',
      hotkeyConflict: false,
      bounds: { x: 400, y: 100, width: 460, height: 640 },
    });
    mockApi.setCompanionMode.mockImplementation(async ({ mode }) => ({
      mode,
      hotkey: useShell.getState().companionHotkey,
      hotkeyConflict: false,
      bounds: { x: 400, y: 100, width: 460, height: 640 },
    }));
    mockApi.onCompanionEvent.mockImplementation(() => () => {});
  });

  it('renames a task without changing its session', async () => {
    const user = userEvent.setup();
    mockApi.renameTask.mockResolvedValue({ ...waitingTask, title: '新的价格任务' });
    renderApp();
    await waitTaskReady(waitingTask);

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `重命名 ${waitingTask.title}` }));
    const title = within(history).getByRole('textbox', { name: '重命名任务标题' });
    await user.clear(title);
    await user.type(title, '新的价格任务');
    await user.click(within(history).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(mockApi.renameTask).toHaveBeenCalledWith({ taskId: ids.task, title: '新的价格任务' }));
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    expect(mockApi.archiveTask).not.toHaveBeenCalled();
  });

  it('keeps the last task detail readable when a later read fails and recovers', async () => {
    const user = userEvent.setup();
    let fail = false;
    const message = {
      id: '11111111-1111-4111-8111-111111111111',
      role: 'assistant' as const,
      text: '最后成功读取的旧回复',
      at,
      senderAgentId: null,
      runId: null,
      sessionId: ids.session,
      agentName: 'Browser Agent',
      senderName: null,
    };
    mockApi.getTask.mockImplementation(async () => {
      if (fail) throw new Error('轮询读取任务失败');
      return { task: structuredClone(waitingTask), messages: [message], events: [], runs: [] };
    });
    const { queryClient } = renderApp();
    await waitTaskReady(waitingTask);
    const records = await openRecords(user);
    await user.click(within(records).getByRole('tab', { name: '对话历史' }));
    expect(within(records).getAllByText('最后成功读取的旧回复').length).toBeGreaterThan(0);

    fail = true;
    await act(async () => { await queryClient.refetchQueries({ queryKey: ['task', ids.task] }); });
    const error = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('#task-read-error');
      expect(element).not.toBeNull();
      return element!;
    });
    expect(error).toHaveTextContent(/显示上次成功读取（.+）的状态/);
    expect(within(records).getAllByText('最后成功读取的旧回复').length).toBeGreaterThan(0);
    expect(document.querySelector('#send')).toBeDisabled();

    fail = false;
    await user.click(within(error).getByRole('button', { name: '重试' }));
    await waitFor(() => expect(document.querySelector('#task-read-error')).toBeNull());
    expect(within(records).getAllByText('最后成功读取的旧回复').length).toBeGreaterThan(0);
  });

  it('shows the latest confirmed run result in task detail instead of the latest agent reply', async () => {
    const run = {
      id: '22222222-2222-4222-8222-222222222222',
      agentId: ids.session,
      senderAgentId: null,
      status: 'succeeded' as const,
      text: '完成整理',
      result: '已确认整理结论',
      error: null,
      startedAt: at,
      finishedAt: at,
    };
    const task = { ...structuredClone(finishedTask), latestRun: run };
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [{
        id: '11111111-1111-4111-8111-111111111111',
        role: 'assistant' as const,
        text: '最新过程回复',
        at,
        senderAgentId: null,
        runId: run.id,
        sessionId: ids.session,
        agentName: 'Browser Agent',
        senderName: null,
      }],
      events: [],
      runs: [run],
    });
    renderApp();
    await waitTaskReady(task);
    const result = document.querySelector<HTMLElement>('#task-result')!;

    expect(result).toHaveTextContent('已确认整理结论');
    expect(result).not.toHaveTextContent('最新过程回复');
  });

  it('shows a classified model failure with its raw detail and recovery entry', async () => {
    const user = userEvent.setup();
    const run = {
      id: '33333333-3333-4333-8333-333333333333',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text: '整理公开价格',
      result: null,
      error: '模型认证失败或已失效。请重新连接供应商账号，再继续任务。',
      failure: { code: 'authentication' as const, detail: 'HTTP 401 Unauthorized: invalid_grant' },
      startedAt: at,
      finishedAt: at,
    };
    const task = {
      ...structuredClone(finishedTask),
      status: 'failed' as const,
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
    };
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [run] });
    renderApp();
    await waitTaskReady(task);

    const recovery = screen.getByRole('region', { name: '模型请求失败' });
    expect(within(recovery).getByText('模型认证失败或已失效。请重新连接供应商账号，再继续任务。')).toBeInTheDocument();
    const disclosure = within(recovery).getByText('技术详情').closest('details');
    expect(disclosure).not.toHaveAttribute('open');
    await user.click(within(recovery).getByText('技术详情'));
    expect(disclosure).toHaveAttribute('open');
    expect(within(recovery).getByText('HTTP 401 Unauthorized: invalid_grant')).toBeVisible();
    expect(within(recovery).getByRole('button', { name: '载入上次要求' })).toBeInTheDocument();
    await user.click(within(recovery).getByRole('button', { name: '载入上次要求' }));
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('整理公开价格');
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    await user.click(within(recovery).getByRole('button', { name: '重新认证' }));
    expect(useShell.getState().settingsOpen).toBe(true);
    expect(useShell.getState().settingsPage).toBe('providers');
  });

  it('exits an idle failed task before reauthentication so provider settings unlock', async () => {
    const user = userEvent.setup();
    const run = {
      id: '55555555-5555-4555-8555-555555555555',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text: '整理公开价格',
      result: null,
      error: '模型认证失败或已失效。请重新连接供应商账号，再继续任务。',
      failure: { code: 'authentication' as const, detail: 'invalid_grant' },
      startedAt: at,
      finishedAt: at,
    };
    const task = {
      ...structuredClone(waitingTask),
      status: 'failed' as const,
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
      pending: [],
      participants: waitingTask.participants.map(participant => ({ ...participant, status: 'idle' as const })),
    };
    let locked = true;
    mockApi.getAgentState.mockImplementation(async () => ({ ...structuredClone(agentState), locked }));
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [run] });
    mockApi.exitTask.mockImplementation(async () => { locked = false; });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();
    await waitTaskReady(task);

    await user.click(screen.getByRole('button', { name: '重新认证' }));

    await waitFor(() => expect(mockApi.exitTask).toHaveBeenCalledWith({ taskId: task.id }));
    await waitFor(() => expect(useShell.getState().settingsOpen).toBe(true));
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新状态' })).toBeEnabled());
    expect(mockApi.connectProvider).not.toHaveBeenCalled();
  });

  it('keeps provider settings closed when another task still holds the global model lock', async () => {
    const user = userEvent.setup();
    const run = {
      id: '56565656-5656-4565-8565-565656565656',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text: '整理公开价格',
      result: null,
      error: '模型认证失败或已失效。请重新连接供应商账号，再继续任务。',
      failure: { code: 'authentication' as const, detail: 'invalid_grant' },
      startedAt: at,
      finishedAt: at,
    };
    const task = {
      ...structuredClone(waitingTask),
      status: 'failed' as const,
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
      pending: [],
      participants: waitingTask.participants.map(participant => ({ ...participant, status: 'exited' as const })),
    };
    mockApi.getAgentState.mockResolvedValue({ ...structuredClone(agentState), locked: true });
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task, finishedTask] });
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [run] });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();
    await waitTaskReady(task);
    mockApi.getAgentState.mockClear();

    await user.click(screen.getByRole('button', { name: '重新认证' }));

    await waitFor(() => expect(mockApi.getAgentState).toHaveBeenCalledOnce());
    expect(mockApi.exitTask).not.toHaveBeenCalled();
    expect(useShell.getState().settingsOpen).toBe(false);
    const recovery = screen.getByRole('region', { name: '模型请求失败' });
    expect(within(recovery).getByRole('alert')).toHaveTextContent('仍有任务或设置操作占用模型运行');
  });

  it('loads the failed request for an explicit retry without sending it automatically', async () => {
    const user = userEvent.setup();
    const text = '再次核对公开价格';
    const run = {
      id: '44444444-4444-4444-8444-444444444444',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text,
      result: null,
      error: '无法连接模型服务，或供应商暂时不可用。请检查网络后重试。',
      failure: { code: 'network' as const, detail: 'fetch failed: ECONNRESET' },
      startedAt: at,
      finishedAt: at,
    };
    const task = {
      ...structuredClone(finishedTask),
      status: 'failed' as const,
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
    };
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [run] });
    renderApp();
    await waitTaskReady(task);

    await user.click(screen.getByRole('button', { name: '载入上次要求' }));
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue(text);
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
  });

  it('requires review before retrying a model failure that happened after a browser action', async () => {
    const user = userEvent.setup();
    const text = '提交公开价格核对';
    const run = {
      id: '45454545-4545-4545-8545-454545454545',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text,
      result: null,
      error: '无法连接模型服务，或供应商暂时不可用。请检查网络后重试。',
      failure: { code: 'network' as const, detail: 'fetch failed: ECONNRESET' },
      startedAt: at,
      finishedAt: at,
    };
    const task = {
      ...structuredClone(finishedTask),
      status: 'failed' as const,
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
      browserOutcomeUncertain: true,
      participants: finishedTask.participants.map(participant => ({ ...participant, status: 'idle' as const })),
    };
    const browser = {
      executionId: run.id,
      workerId: ids.session,
      session: 'browser',
      screenshots: [],
      truncated: false,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [],
      events: [
        { id: 81, agentId: ids.session, runId: run.id, at, kind: 'status' as const, text: '浏览器动作开始', exitCode: null,
          browser: { ...browser, phase: 'started' as const, outcome: null } },
        { id: 82, agentId: ids.session, runId: run.id, at, kind: 'status' as const, text: '浏览器动作完成', exitCode: 0,
          browser: { ...browser, phase: 'finished' as const, outcome: 'completed' as const } },
      ],
      runs: [run],
    });
    mockApi.reviewBrowserOutcome
      .mockRejectedValueOnce(new Error('核对结果保存失败'))
      .mockResolvedValueOnce({ ...task, browserOutcomeReviewedRunId: run.id });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();
    await waitTaskReady(task);

    const recovery = screen.getByRole('region', { name: '浏览器动作结果待核对' });
    expect(screen.getAllByText('动作结果待核对').length).toBeGreaterThan(0);
    expect(recovery).toBeVisible();
    expect(within(recovery).getByRole('button', { name: '查看工作记录' })).toBeVisible();
    expect(within(recovery).getByRole('button', { name: '我已核对页面与截图' })).toBeVisible();
    expect(within(recovery).queryByRole('button', { name: '载入上次要求' })).not.toBeInTheDocument();
    expect(document.querySelector('#send')).toBeDisabled();
    expect(document.querySelector('#dock-status')).toBeNull();

    await user.click(within(recovery).getByRole('button', { name: '我已核对页面与截图' }));
    expect(await within(recovery).findByRole('alert')).toHaveTextContent('核对结果保存失败');
    expect(document.querySelector('#send')).toBeDisabled();
    expect(within(recovery).queryByRole('button', { name: '载入上次要求' })).not.toBeInTheDocument();

    await user.click(within(recovery).getByRole('button', { name: '我已核对页面与截图' }));
    expect(mockApi.reviewBrowserOutcome).toHaveBeenCalledWith({ taskId: task.id });
    expect(mockApi.reviewBrowserOutcome).toHaveBeenCalledTimes(2);
    const load = await screen.findByRole('button', { name: '载入上次要求' });
    await user.click(load);

    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue(text);
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toBeEnabled();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
  });

  it('keeps ordinary retry recovery when the browser was unavailable', async () => {
    const run = {
      id: '46464646-4646-4646-8646-464646464646',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text: '核对公开价格',
      result: null,
      error: '无法连接模型服务，或供应商暂时不可用。请检查网络后重试。',
      failure: { code: 'network' as const, detail: 'fetch failed: ECONNRESET' },
      startedAt: at,
      finishedAt: at,
    };
    const task = {
      ...structuredClone(finishedTask),
      status: 'failed' as const,
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [],
      events: [{
        id: 83, agentId: ids.session, runId: run.id, at, kind: 'status' as const, text: '浏览器不可用', exitCode: null,
        browser: {
          executionId: run.id, workerId: ids.session, session: 'browser', phase: 'finished' as const,
          outcome: 'unavailable' as const, screenshots: [], truncated: false,
        },
      }],
      runs: [run],
    });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();
    await waitTaskReady(task);

    expect(screen.queryByText('动作结果待核对')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '载入上次要求' })).toBeVisible();
  });

  it('uses the host browser outcome verdict when the detail history is truncated', async () => {
    const user = userEvent.setup();
    const run = {
      id: '47474747-4747-4747-8747-474747474747',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text: '核对公开价格',
      result: null,
      error: '无法连接模型服务，或供应商暂时不可用。请检查网络后重试。',
      failure: { code: 'network' as const, detail: 'fetch failed: ECONNRESET' },
      startedAt: at,
      finishedAt: at,
    };
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      status: 'failed' as const,
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
      browserOutcomeUncertain: true,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [],
      events: [{ id: 501, agentId: ids.session, runId: run.id, at, kind: 'status' as const, text: '长 Run 事件', exitCode: null }],
      runs: [run],
    });
    mockApi.reviewBrowserOutcome.mockResolvedValue({ ...task, browserOutcomeReviewedRunId: run.id });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();
    await waitTaskReady(task);

    expect(screen.getAllByText('动作结果待核对').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '我已核对页面与截图' })).toBeVisible();
    expect(document.querySelector('#send')).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '我已核对页面与截图' }));
    expect(mockApi.reviewBrowserOutcome).toHaveBeenCalledWith({ taskId: task.id });
    expect(await screen.findByRole('button', { name: '载入上次要求' })).toBeVisible();
  });

  it('shows browser outcome recovery when a cancelled run has no model failure metadata', async () => {
    const user = userEvent.setup();
    const run = {
      id: '48484848-4848-4848-8848-484848484848',
      agentId: ids.session,
      senderAgentId: null,
      status: 'cancelled' as const,
      text: '核对公开价格',
      result: null,
      error: '本次请求已停止或超时。',
      failure: null,
      startedAt: at,
      finishedAt: at,
    };
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      status: 'cancelled',
      action: '本次请求已停止',
      error: run.error,
      failure: null,
      latestRun: run,
      browserOutcomeUncertain: true,
      participants: finishedTask.participants.map(participant => ({ ...participant, status: 'idle' as const })),
    };
    const browser = {
      executionId: run.id,
      workerId: ids.session,
      session: 'browser',
      screenshots: ['page.png'],
      truncated: false,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [],
      events: [
        { id: 601, agentId: ids.session, runId: run.id, at, kind: 'change' as const, text: '浏览器动作开始', exitCode: null,
          browser: { ...browser, phase: 'started' as const, outcome: null, screenshots: [] } },
        { id: 602, agentId: ids.session, runId: run.id, at, kind: 'change' as const, text: '浏览器动作完成', exitCode: 0,
          browser: { ...browser, phase: 'finished' as const, outcome: 'completed' as const } },
      ],
      runs: [run],
    });
    mockApi.reviewBrowserOutcome.mockResolvedValue({ ...task, browserOutcomeReviewedRunId: run.id });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();
    await waitTaskReady(task);

    expect(screen.getAllByText('动作结果待核对').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '查看工作记录' })).toBeVisible();
    expect(screen.getByRole('button', { name: '我已核对页面与截图' })).toBeVisible();
    expect(document.querySelector('#send')).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '我已核对页面与截图' }));
    expect(mockApi.reviewBrowserOutcome).toHaveBeenCalledWith({ taskId: task.id });
    expect(await screen.findByText(/已记录本次核对/)).toBeVisible();
    expect(screen.getByRole('region', { name: '浏览器结果已核对' })).toBeVisible();
  });

  it('opens the complete work record from the inline recovery card', async () => {
    const user = userEvent.setup();
    const run = {
      id: '49494949-4949-4949-8949-494949494949',
      agentId: ids.session,
      senderAgentId: null,
      status: 'failed' as const,
      text: '核对公开价格',
      result: null,
      error: '模型响应丢失',
      failure: { code: 'network' as const, detail: 'ECONNRESET' },
      startedAt: at,
      finishedAt: at,
    };
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      status: 'failed',
      action: '请求未完成',
      error: run.error,
      failure: run.failure,
      latestRun: run,
      browserOutcomeUncertain: true,
      participants: finishedTask.participants.map(participant => ({ ...participant, status: 'idle' as const })),
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({
      task,
      messages: [],
      events: [{ id: 701, agentId: ids.session, runId: run.id, at, kind: 'status' as const, text: '浏览器动作完成', exitCode: 0 }],
      runs: [run],
    });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();

    await user.click(await screen.findByRole('button', { name: '查看工作记录' }));
    const records = await screen.findByRole('region', { name: '任务轨迹与工作记录' });

    expect(within(records).getByRole('tab', { name: '完整工作记录' })).toHaveAttribute('aria-selected', 'true');
  });

  it('uses an actionable placeholder instead of repeating a pending input question', async () => {
    renderApp();
    await waitTaskReady(waitingTask);
    const answer = screen.getByRole('textbox', { name: '你的回答' });

    expect(answer).toHaveAttribute('placeholder', '填写你的回答，也可以说明尚未确定');
    expect(answer).not.toHaveAttribute('placeholder', '公开资料范围？');
  });

  it('does not attribute the previous task read time to a new task that fails before its first read', async () => {
    const user = userEvent.setup();
    mockApi.getTask.mockImplementation(async ({ taskId }) => {
      if (taskId === ids.task2) throw new Error('新任务首次读取失败');
      return { task: structuredClone(waitingTask), messages: [], events: [], runs: [] };
    });
    renderApp();
    await waitTaskReady(waitingTask);

    await openHistory(user);
    await user.click(document.querySelector<HTMLButtonElement>(`[data-space-id="${ids.task2}"]`)!);
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    const status = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('#task-read-status');
      expect(element).toHaveTextContent('暂时无法读取任务');
      return element!;
    });
    expect(status).not.toHaveTextContent('上次成功读取');
  });

  it('unarchives without starting work and preserves the paused state', async () => {
    const user = userEvent.setup();
    let task = { ...structuredClone(waitingTask), paused: true, archivedAt: '2026-11-11T08:00:00.000Z' };
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockImplementation(async () => ({ ...structuredClone(workspace), tasks: [structuredClone(task)] }));
    mockApi.getTask.mockImplementation(async () => ({ task: structuredClone(task), messages: [], events: [], runs: [] }));
    mockApi.archiveTask.mockImplementation(async ({ archived }) => {
      task = { ...task, archivedAt: archived ? '2026-11-11T09:00:00.000Z' : null };
      return structuredClone(task);
    });
    const { queryClient } = renderApp();
    await waitTaskReady(task);

    expect(screen.getByText('请先取消归档，再继续任务')).toBeInTheDocument();
    expect(within(document.querySelector<HTMLElement>('.companion-header')!).getByText('已归档')).toBeInTheDocument();
    expect(screen.getByText('请先取消归档，再处理待办。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '调整并继续' })).not.toBeInTheDocument();
    expect(document.querySelector('#send')).toBeDisabled();

    const history = await openHistory(user);
    await user.click(within(history).getByRole('combobox', { name: '筛选任务状态' }));
    await user.click(await screen.findByRole('option', { name: '已归档' }));
    await user.click(within(history).getByRole('button', { name: `取消归档 ${task.title}` }));
    await waitFor(() => expect(mockApi.archiveTask).toHaveBeenCalledWith({ taskId: task.id, archived: false }));
    await waitFor(() => expect(screen.getByText('请先处理待办')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '提交回答' })).toBeInTheDocument();
    expect(screen.queryByText('请先取消归档，再继续任务')).not.toBeInTheDocument();
    await user.click(within(history).getByRole('button', { name: '关闭任务历史' }));

    task = { ...task, pending: [] };
    await act(async () => { await queryClient.invalidateQueries(); });
    await waitFor(() => expect(screen.getByRole('button', { name: '调整并继续' })).toBeInTheDocument());
    await user.type(screen.getByRole('textbox', { name: '当前任务消息' }), '保留暂停后再继续');
    expect(screen.getByRole('button', { name: '调整并继续' })).toBeEnabled();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    expect(mockApi.pauseTask).not.toHaveBeenCalled();
    expect(mockApi.interveneTask).not.toHaveBeenCalled();
  });

  it('locks history actions while archiving is in progress and locks composer once archived', async () => {
    const user = userEvent.setup();
    let task = { ...structuredClone(finishedTask), archivedAt: null };
    let finishArchive!: () => void;
    const archivePending = new Promise<void>(resolve => { finishArchive = resolve; });
    mockApi.getWorkspace.mockImplementation(async () => ({ ...structuredClone(workspace), tasks: [structuredClone(task)] }));
    mockApi.getTask.mockImplementation(async () => ({ task: structuredClone(task), messages: [], events: [], runs: [] }));
    mockApi.archiveTask.mockImplementation(async () => {
      await archivePending;
      task = { ...task, archivedAt: '2026-11-11T09:00:00.000Z' };
      return structuredClone(task);
    });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '归档期间不可发送');
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled();

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `归档 ${task.title}` }));

    await waitFor(() => expect(within(history).getByRole('button', { name: `归档 ${task.title}` })).toBeDisabled());
    expect(within(history).getByRole('button', { name: `重命名 ${task.title}` })).toBeDisabled();
    expect(within(history).getByRole('button', { name: `删除 ${task.title}` })).toBeDisabled();

    finishArchive();
    await waitFor(() => expect(screen.getByText('请先取消归档，再继续任务')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
  });

  it('cancels the active execution without pausing the task', async () => {
    const user = userEvent.setup();
    let task = structuredClone(workspace.tasks[0]!);
    task.status = 'running';
    task.pending = [];
    task.participants = task.participants.map(participant => ({ ...participant, status: 'running', action: '正在读取网页' }));
    let finishCancel!: () => void;
    const cancelPending = new Promise<void>(resolve => { finishCancel = resolve; });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockImplementation(async () => ({ ...structuredClone(workspace), tasks: [structuredClone(task)] }));
    mockApi.getTask.mockImplementation(async () => ({ task: structuredClone(task), messages: [], events: [], runs: [] }));
    mockApi.cancelTask.mockImplementation(async () => {
      await cancelPending;
      task = {
        ...task,
        status: 'succeeded',
        action: '已取消当前执行',
        participants: task.participants.map(participant => ({ ...participant, status: 'exited', action: '等待下一条消息' })),
      };
      return structuredClone(task);
    });
    renderApp();
    await waitTaskReady(task);

    const stop = document.querySelector<HTMLButtonElement>('#companion-stop')!;
    await user.click(stop);
    expect(mockApi.cancelTask).toHaveBeenCalledWith({ taskId: task.id });
    expect(document.querySelector('#companion-stop')).toBeDisabled();

    finishCancel();
    await waitFor(() => expect(document.querySelector('#companion-stop')).toBeNull());
    expect(mockApi.pauseTask).not.toHaveBeenCalled();
  });

  it('locks task process exit while process exit is in progress', async () => {
    const user = userEvent.setup();
    const task = {
      ...structuredClone(finishedTask),
      status: 'idle' as const,
      archivedAt: null,
      participants: finishedTask.participants.map(participant => ({ ...participant, status: 'idle' as const })),
    };
    let finishExit!: () => void;
    const exitPending = new Promise<void>(resolve => { finishExit = resolve; });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    mockApi.exitTask.mockImplementation(async () => { await exitPending; });
    renderApp();
    await waitTaskReady(task);
    const records = await openRecords(user);

    await user.click(within(records).getByRole('button', { name: '退出任务进程' }));
    expect(mockApi.exitTask).toHaveBeenCalledWith({ taskId: task.id });
    expect(document.querySelector('#task-exit')).toBeDisabled();

    finishExit();
    await waitFor(() => expect(document.querySelector('#task-exit')).toBeEnabled());
  });

  it('does not offer process exit after the Agent process has exited', async () => {
    const user = userEvent.setup();
    const task = { ...structuredClone(finishedTask), archivedAt: null };
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    renderApp();
    await waitTaskReady(task);
    const records = await openRecords(user);

    expect(within(records).queryByRole('button', { name: '退出任务进程' })).not.toBeInTheDocument();
    expect(within(records).getByText('Agent 进程已退出，无需退出。')).toBeInTheDocument();
  });

  it('archives an idle task directly without confirmation', async () => {
    const user = userEvent.setup();
    const idle = { ...structuredClone(finishedTask), archivedAt: null };
    localStorage.setItem(LAST_TASK_KEY, idle.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [idle] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(idle), messages: [], events: [], runs: [] });
    mockApi.archiveTask.mockResolvedValue({ ...idle, archivedAt: '2026-11-11T09:00:00.000Z' });
    renderApp();
    await waitTaskReady(idle);

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `归档 ${idle.title}` }));
    await waitFor(() => expect(mockApi.archiveTask).toHaveBeenLastCalledWith({ taskId: idle.id, archived: true }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('confirms stop before archiving active work and leaves it unchanged on cancel', async () => {
    const user = userEvent.setup();
    renderApp();
    await waitTaskReady(waitingTask);

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `归档 ${waitingTask.title}` }));
    const confirm = await screen.findByRole('alertdialog', { name: '停止并归档此任务？' });
    expect(within(confirm).getByRole('button', { name: '停止并归档' })).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: '取消' }));

    expect(mockApi.archiveTask).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: waitingTask.title, level: 1 })).toBeInTheDocument();
  });

  it('confirms stop before deleting active work and keeps it open on cancel', async () => {
    const user = userEvent.setup();
    renderApp();
    await waitTaskReady(waitingTask);

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `删除 ${waitingTask.title}` }));
    const confirm = await screen.findByRole('alertdialog', { name: '停止并删除此任务？' });
    expect(within(confirm).getByRole('button', { name: '停止并删除' })).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: '取消' }));

    expect(mockApi.deleteTask).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: waitingTask.title, level: 1 })).toBeInTheDocument();
  });

  it('keeps the task open when a delete result is uncertain and the read failed', async () => {
    const user = userEvent.setup();
    let readAfterDelete = false;
    mockApi.deleteTask.mockImplementation(async () => {
      readAfterDelete = true;
      throw new Error('IPC response lost');
    });
    mockApi.getTask.mockImplementation(async () => {
      if (readAfterDelete) throw new Error('temporary read failure');
      return { task: structuredClone(waitingTask), messages: [], events: [], runs: [] };
    });
    renderApp();
    await waitTaskReady(waitingTask);

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `删除 ${waitingTask.title}` }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '停止并删除' }));

    await waitFor(() => expect(within(history).getByRole('alert')).toHaveTextContent('删除结果未确认'));
    expect(useShell.getState().taskSpaceId).toBe(ids.task);
  });

  it('closes only after a failed delete is confirmed by a not-found read', async () => {
    const user = userEvent.setup();
    let readAfterDelete = false;
    mockApi.getWorkspace.mockImplementation(async () => ({
      ...structuredClone(workspace),
      tasks: readAfterDelete ? [structuredClone(finishedTask)] : structuredClone(workspace.tasks),
    }));
    mockApi.deleteTask.mockImplementation(async () => {
      readAfterDelete = true;
      throw new Error('IPC response lost');
    });
    mockApi.getTask.mockImplementation(async ({ taskId }) => {
      if (taskId === ids.task && readAfterDelete) {
        throw Object.assign(new Error('找不到该任务。'), { code: 'GOALLEAD_404', name: 'GOALLEAD_404' });
      }
      const found = taskId === ids.task ? waitingTask : finishedTask;
      return { task: structuredClone(found), messages: [], events: [], runs: [] };
    });
    renderApp();
    await waitTaskReady(waitingTask);

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `删除 ${waitingTask.title}` }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '停止并删除' }));

    await waitFor(() => expect(useShell.getState().taskSpaceId).not.toBe(ids.task));
    expect(within(history).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not show a late intervention failure in another task', async () => {
    const user = userEvent.setup();
    const first = { ...structuredClone(finishedTask), paused: true, status: 'paused' as const };
    const second = { ...structuredClone(waitingTask), paused: true, status: 'paused' as const, pending: [] };
    let rejectIntervene!: (cause: Error) => void;
    const intervenePending = new Promise<void>((_, reject) => { rejectIntervene = reject; });
    localStorage.setItem(LAST_TASK_KEY, first.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [first, second] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === first.id ? first : second),
      messages: [],
      events: [],
      runs: [],
    }));
    mockApi.interveneTask.mockImplementation(async () => { await intervenePending; });
    renderApp();
    await waitTaskReady(first);

    await user.type(screen.getByRole('textbox', { name: '当前任务消息' }), '调整任务 A');
    await user.click(screen.getByRole('button', { name: '调整并继续' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.interveneTask).toHaveBeenCalledWith({
      taskId: first.id,
      text: '调整任务 A',
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    }));

    act(() => useShell.getState().enterTaskSpace(second.id));
    await waitTaskReady(second);

    await act(async () => {
      rejectIntervene(new Error('任务 A 调整失败'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.getByRole('button', { name: '调整并继续' })).toBeInTheDocument();
    expect(screen.queryByText(/任务 A 调整失败/)).not.toBeInTheDocument();
  });

  it('keeps the command composer locked while submitting an intervention', async () => {
    const user = userEvent.setup();
    const task = { ...structuredClone(finishedTask), paused: true, status: 'paused' as const };
    let rejectIntervene!: (cause: Error) => void;
    const intervenePending = new Promise<void>((_, reject) => { rejectIntervene = reject; });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    mockApi.interveneTask.mockImplementation(async () => { await intervenePending; });
    mockApi.getTaskSubmission.mockRejectedValueOnce(new Error('temporary evidence failure'));
    renderApp();
    await waitTaskReady(task);

    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '提交期间保持锁定');
    await user.click(screen.getByRole('button', { name: '调整并继续' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.interveneTask).toHaveBeenCalled());

    expect(message).toHaveAttribute('readonly');
    expect(document.querySelector('#send')).toBeDisabled();
    expect(document.querySelector('#dock-check-send')).toBeNull();

    await act(async () => {
      rejectIntervene(new Error('提交失败'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('提交失败'));
    expect(document.querySelector('#dock-check-send')).toBeEnabled();
  });

  it('blocks a paused intervention until the uncertain browser outcome is reviewed', async () => {
    const user = userEvent.setup();
    const run = {
      id: '55555555-5555-4555-8555-555555555555',
      agentId: ids.session,
      senderAgentId: null,
      status: 'cancelled' as const,
      text: '暂停前的浏览器动作',
      result: null,
      error: '本次请求已停止。',
      failure: null,
      startedAt: at,
      finishedAt: at,
    };
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      paused: true,
      status: 'paused',
      action: '已暂停',
      error: run.error,
      failure: null,
      latestRun: run,
      browserOutcomeUncertain: true,
      browserOutcomeReviewedRunId: null,
      participants: finishedTask.participants.map(participant => ({ ...participant, status: 'idle' as const })),
    };
    let currentTask = task;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockImplementation(async () => ({
      task: structuredClone(currentTask), messages: [], events: [], runs: [run],
    }));
    mockApi.reviewBrowserOutcome.mockImplementation(async () => {
      currentTask = { ...currentTask, browserOutcomeReviewedRunId: run.id };
      return structuredClone(currentTask);
    });
    renderApp();
    await waitTaskReady(task);

    expect(screen.getByRole('region', { name: '浏览器动作结果待核对' })).toBeVisible();
    expect(document.querySelector('#dock-status')).toBeNull();
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '核对后再继续');
    expect(document.querySelector('#send')).toBeDisabled();
    expect(mockApi.interveneTask).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '我已核对页面与截图' }));
    expect(await screen.findByText(/已记录本次核对/)).toBeVisible();
    expect(screen.getAllByText('浏览器结果已核对').length).toBeGreaterThan(0);

    expect(message).toHaveValue('核对后再继续');
    await waitFor(() => expect(screen.getByRole('button', { name: '调整并继续' })).toBeEnabled());
  });

  it('blocks pending answers and plan confirmation until the uncertain browser outcome is reviewed', async () => {
    const user = userEvent.setup();
    const run = {
      id: '66666666-6666-4666-8666-666666666666',
      agentId: ids.session,
      senderAgentId: null,
      status: 'cancelled' as const,
      text: '等待待办前的浏览器动作',
      result: null,
      error: '本次请求已停止。',
      failure: null,
      startedAt: at,
      finishedAt: at,
    };
    const plan = {
      planId: '77777777-7777-4777-8777-777777777777',
      revision: 1,
      change: 'initial' as const,
      summary: '继续整理价格',
      details: '基于已核对的页面继续。',
      reason: '浏览器动作结果待确认',
      basis: '当前任务已暂停',
      phase: 'proposed' as const,
    };
    let currentTask: TaskSummary = {
      ...structuredClone(waitingTask),
      status: 'cancelled',
      action: '等待你处理',
      error: run.error,
      latestRun: run,
      browserOutcomeUncertain: true,
      browserOutcomeReviewedRunId: null,
      pending: [
        ...structuredClone(waitingTask.pending),
        { sessionId: ids.session, agentName: 'Browser Agent', request: null, plan },
      ],
    };
    localStorage.setItem(LAST_TASK_KEY, currentTask.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [currentTask] });
    mockApi.getTask.mockImplementation(async () => ({
      task: structuredClone(currentTask), messages: [], events: [], runs: [run],
    }));
    mockApi.reviewBrowserOutcome.mockImplementation(async () => {
      currentTask = { ...currentTask, browserOutcomeReviewedRunId: run.id };
      return structuredClone(currentTask);
    });
    renderApp();
    await waitTaskReady(currentTask);

    await user.type(screen.getByRole('textbox', { name: '你的回答' }), '只处理待办与方案');
    const answer = screen.getByRole('button', { name: '提交回答' });
    const planButton = screen.getByRole('button', { name: '确认方案' });
    expect(answer).toBeDisabled();
    expect(planButton).toBeDisabled();
    expect(screen.getAllByText(/浏览器动作结果待核对/).length).toBeGreaterThan(0);
    expect(mockApi.respondToTaskRequest).not.toHaveBeenCalled();
    expect(mockApi.respondToTaskPlan).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '我已核对页面与截图' }));
    await waitFor(() => expect(answer).toBeEnabled());
    expect(planButton).toBeEnabled();
  });

  it('keeps an uncertain intervention and retries it with the original request id', async () => {
    const user = userEvent.setup();
    const task = { ...structuredClone(finishedTask), paused: true, status: 'paused' as const };
    const other = structuredClone(waitingTask);
    const requestIds: string[] = [];
    let readFailed = true;
    let interveneAttempted = false;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task, other] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => {
      if (taskId === task.id && interveneAttempted && readFailed) throw new Error('temporary read failure');
      return { task: structuredClone(taskId === task.id ? task : other), messages: [], events: [], runs: [] };
    });
    mockApi.interveneTask.mockImplementation(async ({ requestId }) => {
      interveneAttempted = true;
      requestIds.push(requestId);
      if (requestIds.length === 1) throw new Error('IPC response lost');
      return { runId: '99999999-9999-4999-8999-999999999999' };
    });
    mockApi.getTaskSubmission
      .mockRejectedValueOnce(new Error('temporary evidence failure'))
      .mockResolvedValueOnce('not-applied')
      .mockResolvedValueOnce('applied');
    renderApp();
    await waitTaskReady(task);

    await user.type(screen.getByRole('textbox', { name: '当前任务消息' }), '只在当前页面继续');
    await user.click(screen.getByRole('button', { name: '调整并继续' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('调整结果未确认'));

    act(() => useShell.getState().enterTaskSpace(other.id));
    await waitTaskReady(other);
    act(() => useShell.getState().enterTaskSpace(task.id));
    await screen.findByRole('heading', { name: task.title, level: 1 });

    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('只在当前页面继续');
    expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('调整结果未确认');
    expect(document.querySelector('#send')).toBeDisabled();

    readFailed = false;
    await user.click(document.querySelector<HTMLButtonElement>('#dock-check-send')!);
    await waitFor(() => expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('调整未生效'));
    await user.click(document.querySelector<HTMLButtonElement>('#dock-retry-intervene')!);

    await waitFor(() => expect(requestIds).toHaveLength(2));
    expect(requestIds[1]).toBe(requestIds[0]);
  });

  it('blocks retrying a durable intervention while the browser outcome is uncertain', async () => {
    const run = {
      id: '88888888-8888-4888-8888-888888888888',
      agentId: ids.session,
      senderAgentId: null,
      status: 'cancelled' as const,
      text: '待重试介入前的浏览器动作',
      result: null,
      error: '本次请求已停止。',
      failure: null,
      startedAt: at,
      finishedAt: at,
    };
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      paused: true,
      status: 'paused',
      action: '已暂停',
      error: run.error,
      failure: null,
      latestRun: run,
      browserOutcomeUncertain: true,
      browserOutcomeReviewedRunId: null,
    };
    const requestId = '99999999-9999-4999-8999-999999999999';
    const draftKey = `${task.id}/intervene`;
    useShell.setState({
      sendTransactions: {
        [draftKey]: {
          kind: 'intervention',
          requestId,
          taskId: task.id,
          sessionId: task.primarySessionId,
          draftKey,
          text: '保留原标识的调整',
          originalDraft: '保留原标识的调整',
          messageBaseline: 0,
          phase: 'not-applied',
          error: '调整未生效，可使用原标识重试',
        },
      },
      drafts: { [draftKey]: '保留原标识的调整' },
    });
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [run] });
    renderApp();
    await waitTaskReady(task);

    expect(screen.getByRole('region', { name: '浏览器动作结果待核对' })).toBeVisible();
    expect(document.querySelector('#dock-retry-intervene')).toBeDisabled();
    expect(mockApi.interveneTask).not.toHaveBeenCalled();
  });

  it('blocks a send when the durable transaction cannot be stored', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted');
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '存储失败时不得执行');
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('storage disabled', 'QuotaExceededError');
    });

    await user.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(document.querySelector('#dock-error')).toHaveTextContent('无法保存发送事务'));
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
    expect(message).toHaveValue('存储失败时不得执行');
    setItem.mockRestore();
  });

  it('keeps an unconfirmed detail send blocked after switching tasks and back', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    const other = structuredClone(waitingTask);
    let sendAttempted = false;
    let reconcileFailed = true;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task, other] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => {
      if (taskId === task.id && sendAttempted && reconcileFailed) throw new Error('temporary read failure');
      return { task: structuredClone(taskId === task.id ? task : other), messages: [], events: [], runs: [] };
    });
    mockApi.sendTaskMessage.mockImplementation(async () => {
      sendAttempted = true;
      throw new Error('IPC response lost');
    });
    mockApi.getTaskSubmission.mockRejectedValueOnce(new Error('temporary evidence failure'));
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '不要重复提交');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('发送结果未确认'));

    reconcileFailed = false;
    act(() => useShell.getState().enterTaskSpace(other.id));
    await waitTaskReady(other);
    act(() => useShell.getState().enterTaskSpace(task.id));
    await waitTaskReady(task);

    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('不要重复提交');
    expect(document.querySelector('#send')).toBeDisabled();
    expect(document.querySelector('#dock-check-send')).toBeEnabled();
  });

  it('does not show a previous task screenshot failure in the next task', async () => {
    const user = userEvent.setup();
    const first = structuredClone(finishedTask);
    const second = { ...structuredClone(finishedTask), id: ids.task, title: '另一个任务' };
    let rejectShot!: (cause: Error) => void;
    const shotPending = new Promise<string>((_, reject) => { rejectShot = reject; });
    localStorage.setItem(LAST_TASK_KEY, first.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [first, second] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === first.id ? first : second),
      messages: [],
      events: taskId === first.id ? [{
        id: 42,
        agentId: first.primarySessionId,
        runId: null,
        at: first.updatedAt,
        kind: 'change' as const,
        text: '浏览器截图已登记',
        exitCode: 0,
        browser: {
          executionId: ids.request,
          workerId: first.primarySessionId,
          session: 'task',
          phase: 'finished' as const,
          outcome: 'completed' as const,
          screenshots: ['shot.png'],
          truncated: false,
        },
      }] : [],
      runs: [],
    }));
    mockApi.getTaskScreenshot.mockImplementation(async () => shotPending);
    renderApp();
    await waitTaskReady(first);
    const records = await openRecords(user);
    await user.click(within(records).getByRole('button', { name: /查看静态截图/ }));

    act(() => useShell.getState().enterTaskSpace(second.id));
    await waitTaskReady(second);
    await act(async () => {
      rejectShot(new Error('任务 A 的截图读取失败'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.queryByText('任务 A 的截图读取失败')).not.toBeInTheDocument();
  });

  it.each(['retry', 'poll'] as const)('unlocks detail actions and sending after an initially failed task read recovers via %s', async recovery => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    const other = structuredClone(waitingTask);
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task, other] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => {
      if (taskId === task.id) throw new Error('initial read failure');
      return { task: structuredClone(other), messages: [], events: [], runs: [] };
    });
    const { queryClient } = renderApp();
    await screen.findByRole('heading', { name: task.title, level: 1 });
    await screen.findByText(/暂时无法读取任务/);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '读取恢复后发送');
    expect(document.querySelector('#send')).toBeDisabled();
    if (recovery === 'poll') {
      act(() => queryClient.setQueryData(['task', task.id], { task, messages: [], events: [], runs: [] }));
      expect(document.querySelector('#send')).toBeDisabled();
    }

    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === task.id ? task : other),
      messages: [],
      events: [],
      runs: [],
      messageCursor: taskId === task.id ? 23 : 0,
    }));
    if (recovery === 'retry') await user.click(document.querySelector<HTMLButtonElement>('#task-read-retry')!);
    else await act(async () => { await queryClient.refetchQueries({ queryKey: ['task', task.id] }); });

    await waitFor(() => expect(document.querySelector('#send')).toBeEnabled());
    expect(message).toHaveValue('读取恢复后发送');
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();

    act(() => useShell.getState().enterTaskSpace(other.id));
    await waitTaskReady(other);
    act(() => useShell.getState().enterTaskSpace(task.id));
    await waitTaskReady(task);
    expect(document.querySelector('#send')).toBeEnabled();
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('读取恢复后发送');
  });

  it('does not let a late detail retry unlock a different task', async () => {
    const user = userEvent.setup();
    const first = structuredClone(finishedTask);
    const second = { ...structuredClone(finishedTask), id: ids.task, title: '新选择的任务' };
    const firstDetail = { task: first, messages: [], events: [], runs: [] };
    const secondDetail = { task: second, messages: [], events: [], runs: [] };
    let finishRetry!: (value: typeof firstDetail) => void;
    let finishSecond!: (value: typeof secondDetail) => void;
    localStorage.setItem(LAST_TASK_KEY, first.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [first, second] });
    mockApi.getTask.mockRejectedValue(new Error('initial read failure'));
    renderApp();
    await screen.findByRole('heading', { name: first.title, level: 1 });
    await screen.findByText(/暂时无法读取任务/);
    mockApi.getTask.mockImplementation(({ taskId }) => taskId === first.id
      ? new Promise(resolve => { finishRetry = resolve; })
      : new Promise(resolve => { finishSecond = resolve; }));
    await user.click(document.querySelector<HTMLButtonElement>('#task-read-retry')!);
    act(() => useShell.getState().enterTaskSpace(second.id));
    await screen.findByRole('heading', { name: second.title, level: 1 });
    await user.type(screen.getByRole('textbox', { name: '当前任务消息' }), '新任务草稿');

    await act(async () => { finishRetry(firstDetail); });

    expect(document.querySelector('#send')).toBeDisabled();
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('新任务草稿');
    await act(async () => { finishSecond(secondDetail); });
    await waitFor(() => expect(document.querySelector('#send')).toBeEnabled());
  });

  it.each(['finished', 'running', 'archived'] as const)('reopens an uncertain intervention for a %s task without pausing or resubmitting', async state => {
    const user = userEvent.setup();
    let task: TaskSummary = { ...structuredClone(finishedTask), paused: true, status: 'paused' };
    localStorage.setItem(LAST_TASK_KEY, task.id);
    localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted');
    mockApi.getWorkspace.mockImplementation(async () => ({ ...structuredClone(workspace), tasks: [task] }));
    mockApi.getTask.mockImplementation(async () => ({ task, messages: [], events: [], runs: [] }));
    mockApi.interveneTask.mockRejectedValue(new Error('IPC response lost'));
    mockApi.getTaskSubmission.mockRejectedValueOnce(new Error('evidence unavailable'));
    const { queryClient } = renderApp();
    await waitTaskReady(task);
    await user.type(screen.getByRole('textbox', { name: '当前任务消息' }), '保留本次调整');
    await user.click(screen.getByRole('button', { name: '调整并继续' }));
    await waitFor(() => expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('调整结果未确认'));
    const transaction = useShell.getState().sendTransactions[`${task.id}/intervene`]!;

    task = {
      ...task,
      paused: false,
      status: state === 'running' ? 'running' : 'succeeded',
      archivedAt: state === 'archived' ? '2026-11-12T08:00:00.000Z' : null,
      participants: task.participants.map(participant => ({ ...participant, status: state === 'running' ? 'running' : 'exited' })),
    };
    await act(async () => { await queryClient.invalidateQueries(); });
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('保留本次调整');
    await user.click(document.querySelector<HTMLButtonElement>('#dock-check-send')!);

    await waitFor(() => expect(useShell.getState().sendTransactions[transaction.draftKey]).toBeUndefined());
    expect(useShell.getState().drafts[transaction.draftKey]).toBeUndefined();
    expect(mockApi.getTaskSubmission).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'intervention', taskId: task.id, requestId: transaction.requestId,
    }));
    expect(mockApi.pauseTask).not.toHaveBeenCalled();
    expect(mockApi.interveneTask).toHaveBeenCalledTimes(1);
  });

  it('keeps archived intervention reconciliation available without allowing a not-applied retry', async () => {
    const user = userEvent.setup();
    const task = { ...structuredClone(finishedTask), archivedAt: '2026-11-12T08:00:00.000Z' };
    const draftKey = `${task.id}/intervene`;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [] });
    mockApi.getTaskSubmission.mockResolvedValue('not-applied');
    useShell.getState().setDraft(draftKey, '归档前的调整');
    useShell.getState().beginSend({
      kind: 'intervention', requestId: ids.request, taskId: task.id, sessionId: task.primarySessionId,
      draftKey, text: '归档前的调整', originalDraft: '归档前的调整', messageBaseline: 0,
      phase: 'uncertain', error: '调整结果未确认',
    });
    renderApp();
    await waitTaskReady(task);
    await user.click(document.querySelector<HTMLButtonElement>('#dock-check-send')!);

    await waitFor(() => expect(document.querySelector('#dock-retry-intervene')).toBeDisabled());
    expect(useShell.getState().sendTransactions[draftKey]?.requestId).toBe(ids.request);
    expect(useShell.getState().drafts[draftKey]).toBe('归档前的调整');
    expect(mockApi.pauseTask).not.toHaveBeenCalled();
    expect(mockApi.interveneTask).not.toHaveBeenCalled();
  });

  it('does not send before the task detail history has loaded', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    let releaseDetail!: (value: {
      task: typeof task;
      messages: [];
      events: [];
      runs: [];
    }) => void;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockReturnValue(new Promise(resolve => { releaseDetail = resolve; }));
    renderApp();

    await screen.findByRole('heading', { name: task.title, level: 1 });
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '继续');

    expect(document.querySelector('#send')).toBeDisabled();
    expect(screen.getByText('任务记录读取中，暂不可发送')).toBeInTheDocument();

    releaseDetail({ task: structuredClone(task), messages: [], events: [], runs: [] });
    await waitFor(() => expect(document.querySelector('#send')).toBeEnabled());
  });

  it('does not treat a cached task detail from a previous open as the current send baseline', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    const other = structuredClone(waitingTask);
    const detail = { task: structuredClone(task), messages: [], events: [], runs: [] };
    let holdReads = false;
    const heldReads: Array<(value: typeof detail) => void> = [];
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task, other] });
    mockApi.getTask.mockImplementation(({ taskId }) => {
      if (taskId === other.id) return Promise.resolve({ task: structuredClone(other), messages: [], events: [], runs: [] });
      if (!holdReads) return Promise.resolve(structuredClone(detail));
      return new Promise(resolve => { heldReads.push(resolve); });
    });
    renderApp();
    await waitTaskReady(task);

    holdReads = true;
    act(() => useShell.getState().enterTaskSpace(other.id));
    await waitTaskReady(other);
    act(() => useShell.getState().enterTaskSpace(task.id));
    await screen.findByRole('heading', { name: task.title, level: 1 });
    await waitFor(() => expect(heldReads.length).toBeGreaterThan(0));
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '继续');

    expect(document.querySelector('#send')).toBeDisabled();
    expect(screen.getByText('任务记录读取中，暂不可发送')).toBeInTheDocument();

    holdReads = false;
    for (const release of heldReads.splice(0)) release(structuredClone(detail));
    await waitFor(() => expect(document.querySelector('#send')).toBeEnabled());
  });

  it('does not offer an uncertain-send check while the automatic reconciliation is pending', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    let finishCheck!: (outcome: 'applied') => void;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    mockApi.getTaskSubmission.mockImplementation(() => new Promise(resolve => {
      finishCheck = resolve;
    }));
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '等待自动核对');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(mockApi.getTaskSubmission).toHaveBeenCalledOnce());
    expect(screen.getByText('正在发送，等待任务记录确认…')).toBeInTheDocument();
    expect(screen.queryByText('发送结果未确认，请先核对任务记录')).not.toBeInTheDocument();
    expect(document.querySelector('#dock-check-send')).toBeNull();

    await act(async () => {
      finishCheck('applied');
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(mockApi.getTaskSubmission).toHaveBeenCalledOnce());
  });

  it('blocks detail resend until an uncertain send result is checked against the latest task', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    task.primarySessionId = ids.session2;
    task.participants[0]!.sessionId = ids.session2;
    const initial = { task: structuredClone(task), messages: [], events: [], runs: [] };
    let sendAttempted = false;
    let readFailed = true;
    let submittedRequestId = ids.request;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockImplementation(async () => {
      if (sendAttempted && readFailed) throw new Error('temporary read failure');
      if (sendAttempted) return {
        ...initial,
        messages: [{
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          role: 'user',
          text: '执行有副作用的任务',
          at: '2026-11-11T10:00:00.000Z',
          senderAgentId: null,
          runId: '99999999-9999-4999-8999-999999999999',
          sessionId: task.primarySessionId,
          agentName: 'Browser Agent',
          senderName: null,
        }],
        runs: [{
          id: '99999999-9999-4999-8999-999999999999',
          agentId: task.primarySessionId,
          senderAgentId: null,
          requestId: submittedRequestId,
          status: 'running' as const,
          text: '执行有副作用的任务',
          result: null,
          error: null,
          startedAt: '2026-11-11T10:00:00.000Z',
          finishedAt: null,
        }],
      };
      return initial;
    });
    mockApi.sendTaskMessage.mockImplementation(async input => {
      submittedRequestId = input.requestId;
      sendAttempted = true;
      throw new Error('IPC response lost');
    });
    mockApi.getTaskSubmission
      .mockRejectedValueOnce(new Error('temporary evidence failure'))
      .mockResolvedValueOnce('applied');
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '执行有副作用的任务');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('发送结果未确认'));
    expect(message).toHaveValue('执行有副作用的任务');
    expect(document.querySelector('#send')).toBeDisabled();
    expect(document.querySelector('#dock-check-send')).toBeEnabled();
    expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1);

    readFailed = false;
    await user.click(document.querySelector<HTMLButtonElement>('#dock-check-send')!);
    await waitFor(() => expect(message).toHaveValue(''));
    expect(document.querySelector('#dock-check-send')).toBeNull();
    expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps the same-text ambiguous result locked for manual review', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    const initial = { task: structuredClone(task), messages: [], events: [], runs: [] };
    let sendAttempted = false;
    let readFailed = true;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockImplementation(async () => {
      if (sendAttempted && readFailed) throw new Error('temporary read failure');
      if (sendAttempted) return {
        ...initial,
        messages: [{
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          role: 'user',
          text: '同文本但不是本次请求',
          at: '2026-11-11T10:00:00.000Z',
          senderAgentId: null,
          runId: '88888888-8888-4888-8888-888888888888',
          sessionId: task.primarySessionId,
          agentName: 'Browser Agent',
          senderName: null,
        }],
        runs: [{
          id: '88888888-8888-4888-8888-888888888888',
          agentId: task.primarySessionId,
          senderAgentId: null,
          requestId: '77777777-7777-4777-8777-777777777777',
          status: 'running' as const,
          text: '同文本但不是本次请求',
          result: null,
          error: null,
          startedAt: '2026-11-11T10:00:00.000Z',
          finishedAt: null,
        }],
      };
      return initial;
    });
    mockApi.sendTaskMessage.mockImplementation(async () => {
      sendAttempted = true;
      throw new Error('IPC response lost');
    });
    mockApi.getTaskSubmission
      .mockRejectedValueOnce(new Error('temporary evidence failure'))
      .mockResolvedValueOnce('ambiguous');
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '同文本但不是本次请求');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('发送结果未确认'));

    readFailed = false;
    await user.click(document.querySelector<HTMLButtonElement>('#dock-check-send')!);

    await waitFor(() => expect(document.querySelector('#dock-check-send')).toBeEnabled());
    expect(message).toHaveValue('同文本但不是本次请求');
    expect(document.querySelector('#dock-error')).toHaveTextContent('发送结果未确认');
  });

  it('keeps a resolved send locked when exact host evidence is ambiguous', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    mockApi.getTaskSubmission.mockResolvedValue('ambiguous');
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, 'IPC 成功但证据不符');

    await user.click(screen.getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(mockApi.getTaskSubmission).toHaveBeenCalledOnce());
    expect(message).toHaveValue('IPC 成功但证据不符');
    expect(document.querySelector('#send')).toBeDisabled();
    expect(document.querySelector('#dock-check-send')).toBeEnabled();
    expect(document.querySelector('.command-dock__tx-banner')).toHaveTextContent('不能确认本次发送结果');
  });

  it('does not let a detail send check clear a draft re-entered while checking', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    const draftKey = `${task.id}/${task.primarySessionId}`;
    let finishCheck!: (outcome: 'applied') => void;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    mockApi.getTaskSubmission.mockImplementation(() => new Promise(resolve => {
      finishCheck = resolve;
    }));
    useShell.getState().setDraft(draftKey, '核对期间重新输入');
    useShell.getState().beginSend({
      kind: 'message',
      requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      taskId: task.id,
      sessionId: task.primarySessionId,
      draftKey,
      text: '核对期间重新输入',
      originalDraft: '核对期间重新输入',
      messageBaseline: 0,
      phase: 'uncertain',
      error: '发送结果未确认',
    });
    renderApp();
    await waitTaskReady(task);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });

    await user.click(document.querySelector<HTMLButtonElement>('#dock-check-send')!);
    expect(message).toHaveAttribute('readonly');
    act(() => {
      useShell.getState().setDraft(draftKey, '');
      useShell.getState().setDraft(draftKey, '核对期间重新输入');
    });
    await act(async () => {
      finishCheck('applied');
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    expect(message).toHaveValue('核对期间重新输入');
  });

  it('clears the original detail draft when an applied send finishes after switching tasks', async () => {
    const user = userEvent.setup();
    const first = structuredClone(finishedTask);
    const second = structuredClone(waitingTask);
    const draftKey = `${first.id}/${first.primarySessionId}`;
    const secondDraftKey = `${second.id}/${second.primarySessionId}`;
    let finishSend!: () => void;
    const sendPending = new Promise<{ runId: string }>(resolve => {
      finishSend = () => resolve({ runId: '99999999-9999-4999-8999-999999999999' });
    });
    localStorage.setItem(LAST_TASK_KEY, first.id);
    useShell.getState().setDraft(secondDraftKey, '任务 B 未发送草稿');
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [first, second] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === first.id ? first : second),
      messages: [],
      events: [],
      runs: [],
      messageCursor: taskId === first.id ? 37 : 0,
    }));
    mockApi.sendTaskMessage.mockReturnValue(sendPending);
    renderApp();
    await waitTaskReady(first);
    const message = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(message, '迟到成功也应清稿');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledOnce());

    act(() => useShell.getState().enterTaskSpace(second.id));
    await waitTaskReady(second);
    const secondMessage = screen.getByRole('textbox', { name: '当前任务消息' });
    expect(secondMessage).toHaveValue('任务 B 未发送草稿');
    await act(async () => {
      finishSend();
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    await waitFor(() => expect(mockApi.getTaskSubmission).toHaveBeenCalledWith(expect.objectContaining({
      taskId: first.id,
      sessionId: first.primarySessionId,
      messageBaseline: 37,
    })));
    await waitFor(() => expect(useShell.getState().sendTransactions[draftKey]).toBeUndefined());
    expect(useShell.getState().drafts[draftKey]).toBeUndefined();
    expect(useShell.getState().drafts[secondDraftKey]).toBe('任务 B 未发送草稿');
    expect(secondMessage).toHaveValue('任务 B 未发送草稿');
    expect(document.querySelector('#dock-error')).toBeNull();
    expect(screen.getByRole('heading', { name: second.title, level: 1 })).toBeInTheDocument();
  });

  it('reports local draft cleanup failure after the task was deleted', async () => {
    const user = userEvent.setup();
    const task = structuredClone(finishedTask);
    const draftKey = `${task.id}/${task.primarySessionId}`;
    let deleted = false;
    localStorage.setItem(LAST_TASK_KEY, task.id);
    mockApi.getWorkspace.mockImplementation(async () => ({
      ...structuredClone(workspace),
      tasks: deleted ? [] : [task],
    }));
    mockApi.getTask.mockResolvedValue({ task: structuredClone(task), messages: [], events: [], runs: [] });
    useShell.getState().setDraft(draftKey, '删除任务的本地草稿');
    useShell.getState().beginSend({
      kind: 'message',
      requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      taskId: task.id,
      sessionId: task.primarySessionId,
      draftKey,
      text: '删除任务的本地草稿',
      originalDraft: '删除任务的本地草稿',
      messageBaseline: 0,
      phase: 'uncertain',
      error: '发送结果未确认',
    });
    mockApi.deleteTask.mockImplementation(async () => { deleted = true; });
    renderApp();
    await waitTaskReady(task);
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('storage disabled', 'QuotaExceededError');
    });

    const history = await openHistory(user);
    await user.click(within(history).getByRole('button', { name: `删除 ${task.title}` }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '删除任务' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('任务已删除，但本地草稿记录清理失败'));
    removeItem.mockRestore();
  });
});
