import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserTreeSnapshot } from '../../src/browser/browser-bridge-contract.ts';
import { App } from '../../src/renderer/app/App.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { ConfirmExecutionProvider, LOCAL_EXECUTION_CONSENT_KEY } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { LAST_TASK_KEY, SEND_TRANSACTIONS_KEY, useShell } from '../../src/renderer/stores/shell.ts';
import type { TaskSummary } from '../../src/storage/workspace-contract.ts';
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

const sampleBrowserTree: BrowserTreeSnapshot = {
  running: true,
  port: 37219,
  error: null,
  pendingPairings: [],
  browsers: [{
    browserId: 'chrome-main',
    browserName: 'Chrome',
    connectedAt: 1,
    tabs: [{
      tabId: 11,
      windowId: 1,
      title: '目标商品页',
      url: 'https://shop.example.com/item',
      active: true,
      pinned: false,
      debuggerAttached: false,
    }],
  }],
};

const runningTask: TaskSummary = {
  ...structuredClone(finishedTask),
  id: '11111111-1111-4111-8111-111111111111',
  primarySessionId: '22222222-2222-4222-8222-222222222222',
  title: '运行中监控任务',
  status: 'running',
  paused: false,
  action: '正在抓取价格…',
  pending: [],
  participants: [{
    ...finishedTask.participants[0]!,
    sessionId: '22222222-2222-4222-8222-222222222222',
    status: 'running',
    action: '正在抓取价格…',
  }],
};

const pausedTask: TaskSummary = {
  ...structuredClone(runningTask),
  status: 'paused',
  paused: true,
  action: '已暂停，等待调整',
  participants: [{
    ...runningTask.participants[0]!,
    status: 'idle',
    action: '已暂停',
  }],
};

describe('CommandDock unified bottom command bar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    useShell.setState({
      page: 'taskspace',
      taskSpaceId: ids.task2,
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
    localStorage.setItem(LAST_TASK_KEY, ids.task2);
    localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted');
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(finishedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 3,
    });
    mockApi.getTaskSubmission.mockResolvedValue('applied');
    mockApi.getBrowserTree.mockResolvedValue(structuredClone(sampleBrowserTree));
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

  it('places the task command dock inside CompanionShell footer with one main command row', async () => {
    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });

    const dock = document.querySelector<HTMLElement>('#command-dock');
    expect(dock?.closest('#companion-card')).not.toBeNull();
    const mainRow = dock?.querySelector<HTMLElement>('.command-dock__main-row');
    expect(mainRow).not.toBeNull();
    const messageEl = mainRow?.querySelector<HTMLTextAreaElement>('#message');
    expect(messageEl).not.toBeNull();
    expect(messageEl).not.toHaveAttribute('data-slot', 'textarea');
    expect(mainRow?.querySelector('.command-dock__toolbar')).not.toBeNull();
    expect(document.querySelectorAll('.companion-header')).toHaveLength(1);
    expect(document.querySelector('.command-dock__new-toggle')).toBeNull();
    expect(document.querySelector('.command-dock__model-tag')).toBeNull();
  });

  it('does not size an empty create editor from its wrapped placeholder', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    await user.click(document.querySelector<HTMLButtonElement>('#companion-new-task')!);
    const textarea = screen.getByRole('textbox', { name: '新任务内容' });
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, get: () => 98 });

    await user.type(textarea, '草稿');
    await user.clear(textarea);
    await waitFor(() => expect(textarea).toHaveStyle({ height: '32px' }));
    expect(textarea).toHaveValue('');
  });

  it('grows a multiline draft without exceeding the 120px editor ceiling', async () => {
    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    const textarea = screen.getByRole('textbox', { name: '当前任务消息' });
    let contentHeight = 54;
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, get: () => contentHeight });

    fireEvent.change(textarea, { target: { value: '第一行\n第二行' } });
    await waitFor(() => expect(textarea).toHaveStyle({ height: '54px' }));
    expect(document.querySelector('#command-dock')).toHaveAttribute('data-editor-expanded', 'true');

    contentHeight = 180;
    fireEvent.change(textarea, { target: { value: '第一行\n第二行\n第三行\n第四行' } });
    await waitFor(() => expect(textarea).toHaveStyle({ height: '120px' }));
    expect(textarea).toHaveValue('第一行\n第二行\n第三行\n第四行');
  });

  it('passes selected target on first sendTaskMessage (never on createTask), and omits target after clearing chip', async () => {
    const user = userEvent.setup();
    const created: TaskSummary = {
      ...structuredClone(finishedTask),
      id: '99999999-9999-4999-8999-999999999999',
      primarySessionId: '77777777-7777-4777-8777-777777777777',
      title: '带目标新建',
      status: 'idle',
      pending: [],
      participants: [{
        ...finishedTask.participants[0]!,
        sessionId: '77777777-7777-4777-8777-777777777777',
      }],
    };
    mockApi.createTask.mockResolvedValue(created);
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [...structuredClone(workspace.tasks), created],
    });
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === created.id ? created : finishedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 1,
    }));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: 'run-1' });
    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });

    // Select a tab from TabPicker
    await user.click(document.querySelector<HTMLButtonElement>('#companion-target-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#tab-option-chrome-main-11')!);

    await user.click(document.querySelector<HTMLButtonElement>('#companion-new-task')!);
    expect(document.querySelector('#companion-target-chip')).toHaveTextContent('Chrome · 目标商品页');

    const message = screen.getByRole('textbox', { name: '新任务内容' });
    await user.type(message, '带目标新建');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect('target' in mockApi.createTask.mock.calls[0]![0]).toBe(false);
    expect(mockApi.sendTaskMessage).toHaveBeenCalledWith(expect.objectContaining({
      taskId: created.id,
      sessionId: created.primarySessionId,
      text: '带目标新建',
      target: { browserId: 'chrome-main', tabId: 11 },
    }));

    // Now clear target chip with × and send a follow-up from scratch (without target)
    await waitFor(() => expect(useShell.getState().taskSpaceId).toBe(created.id));
    await user.click(document.querySelector<HTMLButtonElement>('#companion-target-clear')!);
    expect(useShell.getState().selectedTarget).toBeNull();

    const followUp = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(followUp, '从零新开对照页');
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#send')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(2));
    expect('target' in mockApi.sendTaskMessage.mock.calls[1]![0]).toBe(false);
  });

  it('blocks duplicate create on unknown failure with create-uncertain banner and recovers on confirmation', async () => {
    const user = userEvent.setup();
    mockApi.createTask.mockRejectedValueOnce(new Error('IPC timeout'));
    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });

    await user.click(document.querySelector<HTMLButtonElement>('#companion-new-task')!);
    await user.type(screen.getByRole('textbox', { name: '新任务内容' }), '可能已创建');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    const uncertain = await waitFor(() => {
      const box = document.querySelector<HTMLElement>('#new-task-uncertain')!;
      expect(box).not.toHaveAttribute('hidden');
      return box;
    });
    expect(uncertain.closest('.command-dock__floating-notices')).not.toBeNull();
    expect(uncertain.closest('.command-dock__bar')).toBeNull();
    expect(uncertain).toHaveTextContent('上次创建“可能已创建”的结果未确认');
    expect(localStorage.getItem('codelead-create-uncertain-v1')).toBe('可能已创建');
    expect(document.querySelector<HTMLButtonElement>('#send')).toBeDisabled();

    await user.click(document.querySelector<HTMLButtonElement>('#dismiss-create-uncertain')!);
    expect(localStorage.getItem('codelead-create-uncertain-v1')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('#send')).not.toBeDisabled();
  });

  it('isolates task drafts across switching, ignores IME Enter, and enforces SendTransaction unknown gate', async () => {
    const user = userEvent.setup();
    const otherFinished: TaskSummary = {
      ...structuredClone(finishedTask),
      id: '33333333-3333-4333-8333-333333333333',
      primarySessionId: '44444444-4444-4444-8444-444444444444',
      title: '第二项调研',
      createdAt: at,
      updatedAt: at,
    };
    const twoWorkspace = {
      ...structuredClone(workspace),
      tasks: [waitingTask, finishedTask, otherFinished],
    };
    mockApi.getWorkspace.mockResolvedValue(twoWorkspace);
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === otherFinished.id ? otherFinished : finishedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 4,
    }));

    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });

    const input = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(input, '保留草稿 A');
    expect(input).toHaveValue('保留草稿 A');

    // Switch to second task via TaskHistory and verify isolated draft
    await user.click(screen.getByRole('button', { name: '任务历史' }));
    await user.click(document.querySelector<HTMLButtonElement>(`[data-space-id="${otherFinished.id}"]`)!);
    await screen.findByRole('heading', { name: '第二项调研', level: 1 });
    const inputB = screen.getByRole('textbox', { name: '当前任务消息' });
    expect(inputB).toHaveValue('');
    await user.type(inputB, '草稿 B');

    // Switch back to finishedTask -> Draft A preserved
    await user.click(screen.getByRole('button', { name: '任务历史' }));
    await user.click(document.querySelector<HTMLButtonElement>(`[data-space-id="${finishedTask.id}"]`)!);
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('保留草稿 A');

    // IME Enter must NOT submit
    fireEvent.keyDown(screen.getByRole('textbox', { name: '当前任务消息' }), { key: 'Enter', keyCode: 229 });
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();

    // Unknown send result -> locks draft & reveals 核对发送结果 without retrying
    mockApi.sendTaskMessage.mockRejectedValueOnce(new Error('channel dropped'));
    mockApi.getTaskSubmission.mockResolvedValueOnce('unknown');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    const checkBtn = await screen.findByRole('button', { name: '核对发送结果' });
    const txBanner = checkBtn.closest('.command-dock__tx-banner');
    expect(txBanner?.closest('.command-dock__floating-notices')).not.toBeNull();
    expect(txBanner?.closest('.command-dock__bar')).toBeNull();
    expect(mockApi.sendTaskMessage).toHaveBeenCalledOnce();
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveAttribute('readonly');
    expect(localStorage.getItem(SEND_TRANSACTIONS_KEY)).toContain('保留草稿 A');

    // Checking resolves as applied -> clears transaction and draft cleanly
    mockApi.getTaskSubmission.mockResolvedValueOnce('applied');
    await user.click(checkBtn);
    await waitFor(() => expect(screen.queryByRole('button', { name: '核对发送结果' })).not.toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('');
  });

  it('performs sequential pause-and-steer when running with target, and preserves draft if pauseTask fails', async () => {
    const user = userEvent.setup();
    const callOrder: string[] = [];
    const runningWorkspace = {
      ...structuredClone(workspace),
      tasks: [runningTask],
      busy: true,
    };
    useShell.setState({ taskSpaceId: runningTask.id });
    localStorage.setItem(LAST_TASK_KEY, runningTask.id);
    mockApi.getWorkspace.mockResolvedValue(runningWorkspace);
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(runningTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 5,
    });
    mockApi.pauseTask.mockImplementationOnce(async () => {
      callOrder.push('pause-fail');
      throw new Error('pause timeout');
    });

    renderApp();
    await screen.findByRole('heading', { name: '运行中监控任务', level: 1 });
    await user.click(document.querySelector<HTMLButtonElement>('#companion-target-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#tab-option-chrome-main-11')!);

    const steerBtn = document.querySelector<HTMLButtonElement>('#send')!;
    expect(steerBtn).toHaveTextContent('暂停并纠偏');
    const textarea = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(textarea, '改抓第二页价格');

    // First attempt: pauseTask fails -> draft preserved, interveneTask NEVER called
    await user.click(steerBtn);
    await waitFor(() => expect(document.querySelector('#dock-error')).toHaveTextContent('暂停失败，草稿已保留：pause timeout'));
    expect(mockApi.interveneTask).not.toHaveBeenCalled();
    expect(textarea).toHaveValue('改抓第二页价格');

    // Second attempt: pauseTask succeeds & settles -> interveneTask receives target and clears draft
    mockApi.pauseTask.mockImplementationOnce(async ({ taskId }) => {
      callOrder.push(`pause:${taskId}`);
      return structuredClone(pausedTask);
    });
    mockApi.getTask.mockResolvedValueOnce({
      task: structuredClone(pausedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 6,
    });
    mockApi.interveneTask.mockImplementationOnce(async input => {
      callOrder.push(`intervene:${input.taskId}`);
      return { runId: 'run-intervene-1' };
    });

    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await waitFor(() => expect(mockApi.interveneTask).toHaveBeenCalledOnce());
    expect(callOrder.slice(-2)).toEqual([`pause:${runningTask.id}`, `intervene:${runningTask.id}`]);
    expect(mockApi.interveneTask).toHaveBeenCalledWith(expect.objectContaining({
      taskId: runningTask.id,
      text: '改抓第二页价格',
      target: { browserId: 'chrome-main', tabId: 11 },
    }));
    await waitFor(() => expect(textarea).toHaveValue(''));
  });

  it('supports status strip pause/stop/records controls and paused intervention retry on not-applied', async () => {
    const user = userEvent.setup();
    useShell.setState({ taskSpaceId: runningTask.id });
    localStorage.setItem(LAST_TASK_KEY, runningTask.id);
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [runningTask],
      busy: true,
    });
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(runningTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 2,
    });
    mockApi.pauseTask.mockResolvedValue(structuredClone(pausedTask));
    mockApi.cancelTask.mockResolvedValue(structuredClone(pausedTask));

    const { queryClient } = renderApp();
    await screen.findByRole('heading', { name: '运行中监控任务', level: 1 });

    const strip = document.querySelector<HTMLElement>('.companion-status-strip');
    expect(strip?.closest('#companion-card')).not.toBeNull();
    expect(strip?.querySelector('#companion-pause')).not.toBeNull();
    expect(document.querySelector('#command-dock')?.contains(strip!)).toBe(false);
    expect(document.querySelector('.command-dock__capsule')).toBeNull();

    await user.click(document.querySelector<HTMLButtonElement>('#companion-pause')!);
    await waitFor(() => expect(mockApi.pauseTask).toHaveBeenCalledWith({ taskId: runningTask.id }));

    await user.click(document.querySelector<HTMLButtonElement>('#companion-stop')!);
    await waitFor(() => expect(mockApi.cancelTask).toHaveBeenCalledWith({ taskId: runningTask.id }));

    // Open records panel via status strip (inline records panel)
    await user.click(document.querySelector<HTMLButtonElement>('#companion-records-toggle')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    expect(within(panel).getByRole('tab', { name: '完整工作记录', selected: true })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: '收起工作记录' }));
    await waitFor(() => expect(document.activeElement?.id).toBe('companion-records-toggle'));

    // Switch task state to paused and test 调整并继续 not-applied retry preserving requestId
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [pausedTask],
      busy: false,
    });
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(pausedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 2,
    });
    await queryClient.cancelQueries();
    queryClient.setQueryData(['workspace'], {
      ...structuredClone(workspace),
      tasks: [pausedTask],
      busy: false,
    });
    queryClient.setQueryData(['task', pausedTask.id], {
      task: structuredClone(pausedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 2,
    });

    await waitFor(() => expect(document.querySelector('#send')).toHaveTextContent('调整并继续'));
    const input = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(input, '重试介入');
    expect(input).toHaveValue('重试介入');
    mockApi.interveneTask.mockRejectedValueOnce(new Error('transient'));
    mockApi.getTaskSubmission.mockResolvedValueOnce('not-applied');

    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    const retryBtn = await screen.findByRole('button', { name: '使用原标识重试' });
    const firstRequestId = mockApi.interveneTask.mock.calls[0]![0].requestId;

    mockApi.interveneTask.mockResolvedValueOnce({ runId: 'run-retry' });
    mockApi.getTaskSubmission.mockResolvedValueOnce('applied');
    await user.click(retryBtn);

    await waitFor(() => expect(mockApi.interveneTask).toHaveBeenCalledTimes(2));
    expect(mockApi.interveneTask.mock.calls[1]![0].requestId).toBe(firstRequestId);
  });

  it('snapshots selected target on steer click so clearing or switching tabs during pause does not alter intervene or retry', async () => {
    const user = userEvent.setup();
    const browserTreeTwoTabs: BrowserTreeSnapshot = {
      running: true,
      port: 37219,
      error: null,
      pendingPairings: [],
      browsers: [{
        browserId: 'chrome-main',
        browserName: 'Chrome',
        connectedAt: 1,
        tabs: [
          sampleBrowserTree.browsers[0]!.tabs[0]!,
          {
            tabId: 99,
            windowId: 1,
            title: '对照标签页',
            url: 'https://other.example.com',
            active: false,
            pinned: false,
            debuggerAttached: false,
          },
        ],
      }],
    };
    let resolvePause!: (value: TaskSummary) => void;
    const deferredPause = new Promise<TaskSummary>(resolve => { resolvePause = resolve; });

    useShell.setState({ taskSpaceId: runningTask.id });
    localStorage.setItem(LAST_TASK_KEY, runningTask.id);
    mockApi.getBrowserTree.mockResolvedValue(browserTreeTwoTabs);
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [runningTask],
      busy: true,
    });
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(runningTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 5,
    });
    mockApi.pauseTask.mockReturnValueOnce(deferredPause);

    renderApp();
    await screen.findByRole('heading', { name: '运行中监控任务', level: 1 });
    await user.click(document.querySelector<HTMLButtonElement>('#companion-target-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#tab-option-chrome-main-11')!);

    await user.type(screen.getByRole('textbox', { name: '当前任务消息' }), '锁定目标 11 纠偏');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await waitFor(() => expect(mockApi.pauseTask).toHaveBeenCalledOnce());

    // Simulate user changing target tab (clicking tab 99 in TabPicker) while pauseTask is still settling
    await user.click(document.querySelector<HTMLButtonElement>('#companion-target-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#tab-option-chrome-main-99')!);
    expect(useShell.getState().selectedTarget?.tabId).toBe(99);

    mockApi.getTask.mockResolvedValue({
      task: structuredClone(pausedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 6,
    });
    mockApi.interveneTask.mockRejectedValueOnce(new Error('network blip'));
    mockApi.getTaskSubmission.mockResolvedValueOnce('not-applied');
    resolvePause(structuredClone(pausedTask));

    await waitFor(() => expect(mockApi.interveneTask).toHaveBeenCalledOnce());
    expect(mockApi.interveneTask.mock.calls[0]![0]).toMatchObject({
      taskId: runningTask.id,
      text: '锁定目标 11 纠偏',
      target: { browserId: 'chrome-main', tabId: 11 },
    });
    const capturedRequestId = mockApi.interveneTask.mock.calls[0]![0].requestId;

    // Now clear target completely before clicking retry — retry still reuses original target 11 and requestId
    await user.click(document.querySelector<HTMLButtonElement>('#companion-target-clear')!);
    expect(useShell.getState().selectedTarget).toBeNull();
    mockApi.interveneTask.mockResolvedValueOnce({ runId: 'run-intervene-retry' });
    mockApi.getTaskSubmission.mockResolvedValueOnce('applied');
    await user.click(await screen.findByRole('button', { name: '使用原标识重试' }));

    await waitFor(() => expect(mockApi.interveneTask).toHaveBeenCalledTimes(2));
    expect(mockApi.interveneTask.mock.calls[1]![0]).toEqual({
      taskId: runningTask.id,
      text: '锁定目标 11 纠偏',
      requestId: capturedRequestId,
      target: { browserId: 'chrome-main', tabId: 11 },
    });
  });

  it('clears a not-applied intervention transaction when editing and sends the edited text as a fresh request', async () => {
    const user = userEvent.setup();
    useShell.setState({ taskSpaceId: pausedTask.id });
    localStorage.setItem(LAST_TASK_KEY, pausedTask.id);
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [pausedTask],
      busy: false,
    });
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(pausedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 3,
    });

    renderApp();
    await screen.findByRole('heading', { name: '运行中监控任务', level: 1 });

    const textarea = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(textarea, '提交订单');
    mockApi.interveneTask.mockRejectedValueOnce(new Error('not applied'));
    mockApi.getTaskSubmission.mockResolvedValueOnce('not-applied');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await screen.findByRole('button', { name: '使用原标识重试' });
    const firstRequestId = mockApi.interveneTask.mock.calls[0]![0].requestId;
    expect(document.querySelector<HTMLButtonElement>('#send')).toBeDisabled();

    // If clearing localStorage fails while trying to edit, draft must NOT diverge from old transaction
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {
      throw new DOMException('storage disabled', 'QuotaExceededError');
    });
    fireEvent.change(textarea, { target: { value: '只查看订单' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('无法清除旧发送事务');
    expect(textarea).toHaveValue('提交订单');
    expect(screen.getByRole('button', { name: '使用原标识重试' })).toBeInTheDocument();
    removeItem.mockRestore();

    // Editing now succeeds: clears old transaction, removes retry button, and submits edited text with new requestId
    await user.clear(textarea);
    await user.type(textarea, '只查看订单');
    expect(screen.queryByRole('button', { name: '使用原标识重试' })).not.toBeInTheDocument();
    expect(useShell.getState().sendTransactions).toEqual({});
    expect(document.querySelector<HTMLButtonElement>('#send')).toBeEnabled();

    mockApi.interveneTask.mockResolvedValueOnce({ runId: 'run-edited' });
    mockApi.getTaskSubmission.mockResolvedValueOnce('applied');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.interveneTask).toHaveBeenCalledTimes(2));
    expect(mockApi.interveneTask.mock.calls[1]![0].text).toBe('只查看订单');
    expect(mockApi.interveneTask.mock.calls[1]![0].requestId).not.toBe(firstRequestId);
  });

  it('keeps the in-progress draft visible when a running task finishes naturally', async () => {
    const user = userEvent.setup();
    const completedSameTask: TaskSummary = {
      ...structuredClone(runningTask),
      status: 'succeeded',
      paused: false,
      action: '已完成',
      participants: [{
        ...runningTask.participants[0]!,
        status: 'exited',
        action: '已完成',
      }],
    };
    useShell.setState({ taskSpaceId: runningTask.id });
    localStorage.setItem(LAST_TASK_KEY, runningTask.id);
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [runningTask],
      busy: true,
    });
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(runningTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 4,
    });

    const { queryClient } = renderApp();
    await screen.findByRole('heading', { name: '运行中监控任务', level: 1 });

    const textarea = screen.getByRole('textbox', { name: '当前任务消息' });
    expect(document.querySelector('#send')).toHaveTextContent('暂停并纠偏');
    await user.type(textarea, '改抓第二页价格');

    // Task completes naturally -> action button updates to 发送, draft remains intact
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [completedSameTask],
      busy: false,
    });
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(completedSameTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 5,
    });
    queryClient.setQueryData(['workspace'], {
      ...structuredClone(workspace),
      tasks: [completedSameTask],
      busy: false,
    });
    queryClient.setQueryData(['task', runningTask.id], {
      task: structuredClone(completedSameTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 5,
    });

    await waitFor(() => expect(document.querySelector('#send')).toHaveTextContent('发送'));
    expect(textarea).toHaveValue('改抓第二页价格');

    await user.type(textarea, '，并整理表格');
    mockApi.sendTaskMessage.mockResolvedValueOnce({ runId: 'run-followup' });
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledOnce());
    expect(mockApi.sendTaskMessage.mock.calls[0]![0]).toMatchObject({
      taskId: runningTask.id,
      sessionId: runningTask.primarySessionId,
      text: '改抓第二页价格，并整理表格',
    });
    expect(mockApi.pauseTask).not.toHaveBeenCalled();
  });

  it('reports the specific configuration-locked reason when pressing Enter in create mode', async () => {
    const user = userEvent.setup();
    mockApi.getAgentState.mockResolvedValue({
      ...structuredClone(agentState),
      locked: true,
      configurationLocked: true,
      backgroundRefresh: false,
    });

    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    await user.click(document.querySelector<HTMLButtonElement>('#companion-new-task')!);

    const textarea = screen.getByRole('textbox', { name: '新任务内容' });
    await user.type(textarea, '锁定期间回车创建');
    await user.keyboard('{Control>}{Enter}{/Control}');

    expect(await screen.findByRole('alert')).toHaveTextContent('模型设置正在保存或认证中；完成或取消后才能创建任务。');
    expect(mockApi.createTask).not.toHaveBeenCalled();
  });

  it('shrinks a multiline draft back to 32px when lines are deleted without clearing to empty', async () => {
    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    const textarea = screen.getByRole('textbox', { name: '当前任务消息' });
    let contentHeight = 140;
    Object.defineProperty(textarea, 'scrollHeight', {
      configurable: true,
      get() {
        return Math.max(contentHeight, Number.parseFloat((this as HTMLTextAreaElement).style.height) || 0);
      },
    });

    fireEvent.change(textarea, { target: { value: '第一行\n第二行\n第三行\n第四行' } });
    await waitFor(() => expect(textarea).toHaveStyle({ height: '120px' }));
    expect(document.querySelector('#command-dock')).toHaveAttribute('data-editor-expanded', 'true');

    contentHeight = 32;
    fireEvent.change(textarea, { target: { value: '只剩一行内容' } });
    await waitFor(() => expect(textarea).toHaveStyle({ height: '32px' }));
    expect(document.querySelector('#command-dock')).toHaveAttribute('data-editor-expanded', 'false');
  });

  it('enforces synchronous single-flight across double-click, rapid Enter, and open consent dialog', async () => {
    const user = userEvent.setup();
    localStorage.removeItem(LOCAL_EXECUTION_CONSENT_KEY);
    let resolveCreate!: (task: TaskSummary) => void;
    const created: TaskSummary = {
      ...structuredClone(finishedTask),
      id: '99999999-9999-4999-8999-999999999999',
      primarySessionId: '77777777-7777-4777-8777-777777777777',
      title: '快速连点创建审计',
      status: 'running',
      pending: [],
      participants: [{ ...finishedTask.participants[0]!, sessionId: '77777777-7777-4777-8777-777777777777', status: 'running' }],
    };
    mockApi.createTask.mockImplementation(() => new Promise(resolve => { resolveCreate = resolve; }));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: 'run-single' });
    mockApi.getTask.mockResolvedValue({ task: created, messages: [], events: [], runs: [], messageCursor: 1 });

    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    await user.click(document.querySelector<HTMLButtonElement>('#companion-new-task')!);
    const message = screen.getByRole('textbox', { name: '新任务内容' });
    await user.type(message, '快速连点创建审计');

    const sendButton = document.querySelector<HTMLButtonElement>('#send')!;
    fireEvent.click(sendButton);
    fireEvent.keyDown(message, { key: 'Enter', ctrlKey: true });
    fireEvent.click(sendButton);

    expect(await screen.findByRole('alertdialog', { name: '允许本地任务执行？' })).toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);

    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledTimes(1));
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({
      title: '快速连点创建审计',
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    });

    // Rapid second click while createTask IPC is still in-flight must also be blocked.
    fireEvent.click(sendButton);
    fireEvent.keyDown(message, { key: 'Enter', metaKey: true });
    expect(mockApi.createTask).toHaveBeenCalledTimes(1);

    resolveCreate(created);
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1));
    expect(mockApi.createTask).toHaveBeenCalledTimes(1);
  });

  it('keeps the first-run execution and privacy disclosure concise', async () => {
    const user = userEvent.setup();
    localStorage.removeItem(LOCAL_EXECUTION_CONSENT_KEY);
    renderApp();
    await screen.findByRole('heading', { name: '竞品价格整理', level: 1 });
    await user.click(document.querySelector<HTMLButtonElement>('#companion-new-task')!);

    const message = screen.getByRole('textbox', { name: '新任务内容' });
    await user.type(message, '核对边界说明');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    const dialog = await screen.findByRole('alertdialog', { name: '允许本地任务执行？' });
    const text = dialog.textContent ?? '';
    expect(text).toContain('读取并操作已授权的标签页');
    expect(text).toContain('会发送给所选模型供应商');
    expect(text).toContain('不会关闭你的浏览器或标签页');
    expect(text).not.toContain('Python');
    expect(text).not.toContain('独立 Chromium Profile');

    await user.click(within(dialog).getByRole('button', { name: '暂不执行' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(message).toHaveValue('核对边界说明');
  });

  it('guides first-run recovery when no model is configured while keeping draft editable', async () => {
    const user = userEvent.setup();
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [] });
    mockApi.getAgentState.mockResolvedValue({
      ...structuredClone(agentState),
      settings: { ...structuredClone(agentState.settings), agent: { provider: '', model: '', thinkingLevel: 'medium' } },
      catalog: agentState.catalog.map(item => ({ ...item, configured: false, models: [] })),
    });
    useShell.setState({ taskSpaceId: null });

    renderApp();
    await screen.findByRole('heading', { name: '从一个任务开始', level: 1 });
    expect(screen.getByText('1. 连接浏览器')).toBeInTheDocument();
    expect(screen.getByText('2. 连接模型')).toBeInTheDocument();

    const emptyConnect = document.querySelector<HTMLButtonElement>('#empty-connect-model')!;
    expect(emptyConnect).toHaveTextContent('连接模型');

    const message = screen.getByRole('textbox', { name: '新任务内容' });
    await user.type(message, '无模型先写草稿');
    expect(message).toHaveValue('无模型先写草稿');
    expect(document.querySelector<HTMLButtonElement>('#send')).toBeDisabled();
    expect(document.querySelector('#new-task-model-missing')).toHaveTextContent('尚未连接可用模型');

    await user.click(document.querySelector<HTMLButtonElement>('#dock-connect-model')!);
    expect(useShell.getState().settingsOpen).toBe(true);
    expect(useShell.getState().settingsPage).toBe('providers');
  });

  it('keeps send disabled and draft editable without duplicating pending blocker inside CommandDock', async () => {
    const user = userEvent.setup();
    useShell.setState({ taskSpaceId: waitingTask.id });
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(waitingTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 1,
    });
    renderApp();
    await screen.findByRole('heading', { name: waitingTask.title, level: 1 });

    expect(document.querySelector('#dock-blocking-reason')).toBeNull();
    expect(document.querySelector('.command-dock__pending-link')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('#send')).toBeDisabled();

    const textarea = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(textarea, '待办期间暂存草稿');
    expect(textarea).toHaveValue('待办期间暂存草稿');

    await user.click(within(document.querySelector<HTMLElement>('#task-pending')!).getByRole('button', { name: '稍后处理' }));
    const pendingReopenBtn = document.querySelector<HTMLButtonElement>('#companion-pending-reopen')!;
    expect(pendingReopenBtn).toHaveTextContent('待处理');
    await user.click(pendingReopenBtn);
    await waitFor(() => expect(document.querySelector('#task-pending textarea')).toHaveFocus());
  });

  it('clears task submission ref locks on task switch so an in-flight Task A submit does not block Task B', async () => {
    const user = userEvent.setup();
    const taskBId = '33333333-3333-4333-8333-333333333333';
    const taskB: TaskSummary = {
      ...structuredClone(finishedTask),
      id: taskBId,
      primarySessionId: ids.session2,
      title: '独立可发送任务 B',
      participants: [{
        ...finishedTask.participants[0]!,
        sessionId: ids.session2,
      }],
    };
    mockApi.getWorkspace.mockResolvedValue({
      ...structuredClone(workspace),
      tasks: [structuredClone(finishedTask), taskB],
    });
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === taskBId ? taskB : finishedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 3,
    }));

    let resolveTaskA!: (value: { runId: string }) => void;
    mockApi.sendTaskMessage
      .mockImplementationOnce(() => new Promise(resolve => { resolveTaskA = resolve; }))
      .mockResolvedValueOnce({ runId: 'run-task-b' });

    renderApp();
    await screen.findByRole('heading', { name: finishedTask.title, level: 1 });
    const textarea = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(textarea, '任务 A 慢发送');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1));

    // Switch to Task B while Task A's sendTaskMessage is still in flight; Task B must submit cleanly.
    useShell.getState().enterTaskSpace(taskBId);
    await screen.findByRole('heading', { name: '独立可发送任务 B', level: 1 });
    await user.type(screen.getByRole('textbox', { name: '当前任务消息' }), '任务 B 立即发送');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(2));
    expect(mockApi.sendTaskMessage.mock.calls[1]![0]).toMatchObject({
      taskId: taskBId,
      sessionId: ids.session2,
      text: '任务 B 立即发送',
    });

    resolveTaskA({ runId: 'run-task-a' });
  });

  it('syncs create-mode model selection once a first model is configured so send works immediately', async () => {
    const user = userEvent.setup();
    const createdId = '44444444-4444-4444-8444-444444444444';
    const createdSession = '55555555-5555-4555-8555-555555555555';
    const createdTask: TaskSummary = {
      ...structuredClone(finishedTask),
      id: createdId,
      primarySessionId: createdSession,
      title: '首用连完模型再创建',
      status: 'running',
      action: '执行中',
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [] });
    mockApi.getAgentState.mockResolvedValueOnce({
      ...structuredClone(agentState),
      settings: { ...structuredClone(agentState.settings), agent: { provider: '', model: '', thinkingLevel: 'medium' } },
      catalog: agentState.catalog.map(item => ({ ...item, configured: false, models: [] })),
    });
    mockApi.createTask.mockResolvedValue(createdTask);
    mockApi.sendTaskMessage.mockResolvedValue({ runId: 'run-first' });
    useShell.setState({ taskSpaceId: null });

    const { queryClient } = renderApp();
    await screen.findByRole('heading', { name: '从一个任务开始', level: 1 });

    const message = screen.getByRole('textbox', { name: '新任务内容' });
    await user.type(message, '首用连完模型再创建');
    expect(document.querySelector('#model-trigger-label')).toHaveTextContent('无可用模型');
    expect(document.querySelector<HTMLButtonElement>('#send')).toBeDisabled();

    // Simulate user configuring a default provider model in Settings without leaving create mode.
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    await queryClient.invalidateQueries({ queryKey: ['agent-state'] });

    await waitFor(() => expect(document.querySelector('#model-trigger-label')).toHaveTextContent('合成模型'));
    const sendBtn = document.querySelector<HTMLButtonElement>('#send')!;
    expect(sendBtn).toBeEnabled();

    await user.click(sendBtn);
    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledTimes(1));
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({
      title: '首用连完模型再创建',
      model: { provider: 'fixture', model: 'one', thinkingLevel: 'medium' },
    });
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1));
  });

  it('disables create submit until non-empty input and labels thinking trigger clearly', async () => {
    const user = userEvent.setup();
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [] });
    useShell.setState({ taskSpaceId: null });

    renderApp();
    await screen.findByRole('heading', { name: '从一个任务开始', level: 1 });

    const sendBtn = document.querySelector<HTMLButtonElement>('#send')!;
    expect(sendBtn).toBeDisabled();
    const thinkingTrigger = document.querySelector<HTMLButtonElement>('#thinking-trigger')!;
    expect(thinkingTrigger).toHaveTextContent('思考');
    expect(document.querySelector('#thinking-trigger-value')).toHaveTextContent('中');

    await user.type(screen.getByRole('textbox', { name: '新任务内容' }), '   ');
    expect(sendBtn).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: '新任务内容' }), '查天气');
    expect(sendBtn).toBeEnabled();
  });
});
