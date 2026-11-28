import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { ConfirmExecutionProvider, LOCAL_EXECUTION_CONSENT_KEY } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { LAST_TASK_KEY, useShell } from '../../src/renderer/stores/shell.ts';
import type { TaskDetail, TaskSummary } from '../../src/storage/workspace-contract.ts';
import { agentState, at, finishedTask, ids, waitingTask, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <UiSettingsProvider>
          <ConfirmActionProvider>
            <ConfirmExecutionProvider><App /></ConfirmExecutionProvider>
          </ConfirmActionProvider>
        </UiSettingsProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('ResultCard, inline PendingForms, ModelFailureRecovery, and records panel', () => {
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
    mockApi.getTask.mockResolvedValue({ task: structuredClone(finishedTask), messages: [], events: [], runs: [], messageCursor: 0 });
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

  it('renders deliverable ResultCard with confirmed result, step pills, quick chips, copy, dismiss and reopen', async () => {
    const user = userEvent.setup();
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'succeeded',
        text: '汇总三家价格',
        result: '已确认价格对比结论：A 最便宜。',
        error: null,
        startedAt: at,
        finishedAt: at,
      },
    };
    const detail: TaskDetail = {
      task,
      messages: [
        { id: 'm1', agentId: ids.session, senderAgentId: null, runId: ids.request, role: 'user', text: '汇总三家价格', at, sessionId: ids.session, agentName: 'Browser Agent', senderName: '你' },
        { id: 'm2', agentId: ids.session, senderAgentId: null, runId: ids.request, role: 'assistant', text: '过程说明：已逐页核对价格。', at, sessionId: ids.session, agentName: 'Browser Agent', senderName: null },
      ],
      events: [
        { id: 1, agentId: ids.session, runId: ids.request, at, kind: 'browserAction', text: '打开店铺页', exitCode: 0, browserAction: { kind: 'navigate', browserId: 'chrome', tabId: 1, ok: true, summary: '打开店铺页' } },
        { id: 2, agentId: ids.session, runId: ids.request, at, kind: 'browserAction', text: '提取价格表', exitCode: 0, browserAction: { kind: 'click', browserId: 'chrome', tabId: 1, ok: true, summary: '提取价格表' } },
      ],
      runs: [task.latestRun!],
      messageCursor: 2,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue(detail);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    renderApp();
    const card = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('#result-card');
      expect(node).not.toBeNull();
      return node!;
    });

    expect(card.closest('#companion-card')).not.toBeNull();
    expect(document.querySelector('.companion-status-strip--result')).not.toBeNull();
    expect(document.querySelector('.dynamic-island')).toBeNull();
    expect(card.querySelector('.result-card__status')).toBeNull();
    expect(document.querySelector('.companion-status-strip button[aria-label="收起结果卡"]')).not.toBeNull();
    expect(within(card).getByText('已确认价格对比结论：A 最便宜。')).toBeInTheDocument();
    expect(within(card).getByText('过程说明：已逐页核对价格。')).toBeInTheDocument();
    expect(within(card).getByText('1. 打开店铺页')).toBeInTheDocument();
    expect(within(card).getByText('2. 提取价格表')).toBeInTheDocument();

    // Copy summary
    await user.click(within(card).getByRole('button', { name: '复制摘要' }));
    expect(writeText).toHaveBeenCalledWith('已确认价格对比结论：A 最便宜。');

    // Quick follow-up chip populates #message deterministically without sending
    await user.click(within(card).getByRole('button', { name: '整理为要点清单' }));
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('请把上述结果整理为简洁要点清单');
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveFocus();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();

    // Dismiss card via status strip button and reopen via status strip pill
    const strip = document.querySelector<HTMLElement>('.companion-status-strip')!;
    await user.click(within(strip).getByRole('button', { name: '收起结果卡' }));
    expect(document.querySelector('#result-card')).not.toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#companion-result-reopen')!);
    expect(document.querySelector('#result-card')).toBeInTheDocument();

    // Clicking step pill opens records panel on records tab and moves focus; Escape from real focus returns focus to #companion-records-toggle
    await user.click(within(document.querySelector<HTMLElement>('#result-card')!).getByText('2. 提取价格表'));
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    const recordsTab = within(panel).getByRole('tab', { name: '完整工作记录', selected: true });
    expect(panel.closest('#companion-card')).not.toBeNull();
    expect(recordsTab).toHaveFocus();

    await user.click(within(panel).getByRole('tab', { name: '对话历史' }));
    expect(within(panel).getByText('过程说明：已逐页核对价格。')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#task-records-panel')).not.toBeInTheDocument());
    expect(document.querySelector('#companion-records-toggle')).toHaveFocus();
  });

  it('auto-renders ModelFailureRecovery on failure with no reply and blocks/unlocks via browser outcome check', async () => {
    const user = userEvent.setup();
    const failedTask: TaskSummary = {
      ...structuredClone(finishedTask),
      status: 'failed',
      error: '模型输出中断',
      browserOutcomeUncertain: true,
      browserOutcomeReviewedRunId: null,
      failure: {
        code: 'network',
        provider: 'fixture',
        model: 'one',
        message: 'network error',
        detail: 'ECONNRESET',
        retryable: true,
        at,
      },
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'failed',
        text: '继续抓取页面',
        result: null,
        error: '模型输出中断',
        startedAt: at,
        finishedAt: at,
      },
    };
    const reviewedTask: TaskSummary = {
      ...structuredClone(failedTask),
      browserOutcomeReviewedRunId: ids.request,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [failedTask] });
    mockApi.getTask.mockResolvedValue({
      task: failedTask,
      messages: [],
      events: [{ id: 10, agentId: ids.session, runId: ids.request, at, kind: 'browserAction', text: '点击提交', exitCode: 1 }],
      runs: [failedTask.latestRun!],
      messageCursor: 0,
    });
    mockApi.reviewBrowserOutcome.mockResolvedValue(reviewedTask);

    renderApp();
    const recovery = await screen.findByRole('region', { name: '浏览器动作结果待核对' });
    expect(document.querySelector('.companion-status-strip--failure')).not.toBeNull();
    expect(document.querySelector('.result-card--recovery')).toBeNull();
    expect(within(recovery).getByText('模型输出中断')).toBeInTheDocument();
    expect(screen.getByText('浏览器动作结果待核对；先查看工作记录与截图，确认后才能继续')).toBeInTheDocument();

    // Inspect opens inline records panel
    await user.click(within(recovery).getByRole('button', { name: '查看工作记录' }));
    expect(await screen.findByRole('region', { name: '任务轨迹与工作记录' })).toBeInTheDocument();

    // Mark reviewed inside panel unlocks command dock & shows 载入上次要求
    await user.click(screen.getByRole('button', { name: '我已核对页面与截图' }));
    await waitFor(() => expect(mockApi.reviewBrowserOutcome).toHaveBeenCalledWith({ taskId: failedTask.id }));
    await user.click(await screen.findByRole('button', { name: '载入上次要求' }));
    expect(document.querySelector('#task-records-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('继续抓取页面');
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
  });

  it('collapses and reopens inline PendingForms via capsule and validates screenshot PNGs in records panel', async () => {
    const user = userEvent.setup();
    useShell.setState({ taskSpaceId: ids.task });
    localStorage.setItem(LAST_TASK_KEY, ids.task);
    const shotEvent = {
      id: 72,
      agentId: ids.session,
      runId: null,
      at,
      kind: 'change' as const,
      text: '截图记录',
      exitCode: 0,
      browser: {
        executionId: ids.request,
        workerId: ids.session,
        session: 'research',
        phase: 'finished' as const,
        outcome: 'completed' as const,
        screenshots: ['shot.png'],
        truncated: false,
      },
    };
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(waitingTask),
      messages: [],
      events: [shotEvent],
      runs: [],
      messageCursor: 0,
    });
    mockApi.getTaskScreenshot.mockResolvedValue('https://example.com/evil.png');

    renderApp();
    const pending = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('#task-pending');
      expect(node).not.toBeNull();
      return node!;
    });
    expect(document.querySelector('.companion-status-strip--pending')).not.toBeNull();
    expect(pending).toHaveClass('pending-card--single');
    expect(pending.querySelector('.pending-card__header')).toBeNull();
    expect(within(pending).getByText('公开资料范围？')).toBeInTheDocument();

    // Collapse with 稍后处理 and reopen via #companion-pending-reopen
    await user.click(within(pending).getAllByRole('button', { name: '稍后处理' })[0]!);
    expect(document.querySelector('#task-pending')).not.toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#companion-pending-reopen')!);
    expect(document.querySelector('#task-pending')).toBeInTheDocument();

    // Open records panel -> reject non-PNG screenshot cleanly
    await user.click(document.querySelector<HTMLButtonElement>('#companion-records-toggle')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    await user.click(within(panel).getByRole('button', { name: /查看静态截图/ }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('截图格式不受支持');
    expect(panel.querySelector('#task-screenshots img')).not.toBeInTheDocument();
  });

  it('filters noisy internal events from step pills and avoids repeating completed summary in capsule while ResultCard is open', async () => {
    const user = userEvent.setup();
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      action: '已确认长摘要文本：不应在结果浮卡展开时重复显示在胶囊里。',
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'succeeded',
        text: '总结网页',
        result: '已确认长摘要文本：不应在结果浮卡展开时重复显示在胶囊里。',
        error: null,
        startedAt: at,
        finishedAt: at,
      },
    };
    const detail: TaskDetail = {
      task,
      messages: [],
      events: [
        { id: 1, agentId: ids.session, runId: ids.request, at, kind: 'status', text: '浏览器执行完成 · default', exitCode: 0 },
        { id: 2, agentId: ids.session, runId: ids.request, at, kind: 'status', text: 'Agent · kimi-coding/k3.1-pro', exitCode: null },
        { id: 3, agentId: ids.session, runId: ids.request, at, kind: 'browserAction', text: '提取首页标题', exitCode: 0, browserAction: { kind: 'observe', browserId: 'chrome', tabId: 1, ok: true, summary: '提取首页标题' } },
      ],
      runs: [task.latestRun!],
      messageCursor: 0,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue(detail);

    renderApp();
    const card = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('#result-card');
      expect(node).not.toBeNull();
      return node!;
    });

    expect(within(card).getByText('1. 提取首页标题')).toBeInTheDocument();
    expect(within(card).queryByText(/浏览器执行完成/)).not.toBeInTheDocument();
    expect(within(card).queryByText(/Agent · kimi-coding/)).not.toBeInTheDocument();
    expect(document.querySelector('.companion-status-strip__action')).toBeNull();

    // Dismissing ResultCard restores strip summary; records panel still preserves raw internal events
    await user.click(within(document.querySelector<HTMLElement>('.companion-status-strip')!).getByRole('button', { name: '收起结果卡' }));
    expect(document.querySelector('.companion-status-strip__action')).toHaveTextContent(task.action);

    await user.click(document.querySelector<HTMLButtonElement>('#companion-records-toggle')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    expect(within(panel).getByText('浏览器执行完成 · default')).toBeInTheDocument();
    expect(within(panel).getByText('Agent · kimi-coding/k3.1-pro')).toBeInTheDocument();
  });

  it('clears selected target on 从零新开任务 while ordinary 新建任务 keeps it, and hides quick chips during create mode without losing prior draft', async () => {
    const user = userEvent.setup();
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'succeeded',
        text: '汇总三家价格',
        result: '已完成三家价格汇总。',
        error: null,
        startedAt: at,
        finishedAt: at,
      },
    };
    const created: TaskSummary = {
      ...structuredClone(finishedTask),
      id: '99999999-9999-4999-8999-999999999999',
      primarySessionId: '77777777-7777-4777-8777-777777777777',
      title: '独立新任务',
      status: 'idle',
      pending: [],
      latestRun: null,
      participants: [{
        ...finishedTask.participants[0]!,
        sessionId: '77777777-7777-4777-8777-777777777777',
        status: 'idle',
      }],
    };
    let tasks: TaskSummary[] = [task];
    mockApi.getBrowserTree.mockResolvedValue({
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
          title: '商品页 A',
          url: 'https://shop.example/a',
          active: true,
          pinned: false,
          debuggerAttached: false,
        }],
      }],
    });
    mockApi.getWorkspace.mockImplementation(async () => ({ ...structuredClone(workspace), tasks }));
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === created.id ? created : task),
      messages: [],
      events: [],
      runs: taskId === task.id ? [task.latestRun!] : [],
      messageCursor: 0,
    }));
    mockApi.createTask.mockImplementation(async () => {
      tasks = [task, created];
      return structuredClone(created);
    });
    mockApi.sendTaskMessage.mockResolvedValue({ runId: 'run-fresh-1' });

    renderApp();
    await waitFor(() => expect(document.querySelector('#result-card')).toBeInTheDocument());

    // Select tab A via TabPicker and seed an uncommitted draft in the finished task
    await user.click(document.querySelector<HTMLButtonElement>('#companion-target-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#tab-option-chrome-main-11')!);
    expect(useShell.getState().selectedTarget?.tabId).toBe(11);
    expect(document.querySelector('#companion-target-chip')).toHaveTextContent('Chrome · 商品页 A');

    const taskInput = screen.getByRole('textbox', { name: '当前任务消息' });
    await user.type(taskInput, '已有旧草稿');
    const oldDraftKey = `${task.id}/${task.primarySessionId}`;
    expect(useShell.getState().drafts[oldDraftKey]).toBe('已有旧草稿');

    // Ordinary 新建任务 preserves selectedTarget and hides quick chips on the old ResultCard
    await user.click(document.querySelector<HTMLButtonElement>('#companion-new-task')!);
    expect(screen.getByRole('textbox', { name: '新任务内容' })).toBeInTheDocument();
    expect(useShell.getState().selectedTarget?.tabId).toBe(11);
    expect(document.querySelector('#companion-target-chip')).toHaveTextContent('Chrome · 商品页 A');
    const cardInCreate = document.querySelector<HTMLElement>('#result-card')!;
    expect(within(cardInCreate).queryByRole('button', { name: '整理为要点清单' })).not.toBeInTheDocument();
    expect(within(cardInCreate).queryByRole('button', { name: '补充核对细节' })).not.toBeInTheDocument();
    expect(within(cardInCreate).queryByRole('button', { name: '从零新开任务' })).not.toBeInTheDocument();

    // Exiting create mode restores quick chips and leaves prior task draft intact
    await user.click(document.querySelector<HTMLButtonElement>('[data-close="command-dock-create"]')!);
    expect(useShell.getState().composeNewTask).toBe(false);
    expect(screen.getByRole('textbox', { name: '当前任务消息' })).toHaveValue('已有旧草稿');
    const cardRestored = document.querySelector<HTMLElement>('#result-card')!;
    const freshButton = within(cardRestored).getByRole('button', { name: '从零新开任务' });

    // 从零新开任务 clears selectedTarget, hides quick chips, leaves old draft intact, and omits target on submit
    await user.click(freshButton);
    expect(useShell.getState().composeNewTask).toBe(true);
    expect(useShell.getState().selectedTarget).toBeNull();
    expect(document.querySelector('#companion-target-chip')).not.toBeInTheDocument();
    expect(within(document.querySelector<HTMLElement>('#result-card')!).queryByRole('button', { name: '整理为要点清单' })).not.toBeInTheDocument();
    expect(useShell.getState().drafts[oldDraftKey]).toBe('已有旧草稿');

    await user.type(screen.getByRole('textbox', { name: '新任务内容' }), '完全独立的新任务');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledOnce());
    expect('target' in mockApi.sendTaskMessage.mock.calls[0]![0]).toBe(false);
    expect(mockApi.sendTaskMessage).toHaveBeenCalledWith(expect.not.objectContaining({ target: expect.anything() }));
    expect(useShell.getState().drafts[oldDraftKey]).toBe('已有旧草稿');
  });

  it('focuses active records tab when opened via #companion-records-toggle or 查看完整对话 so immediate Escape closes and returns focus', async () => {
    const user = userEvent.setup();
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'succeeded',
        text: '汇总三家价格',
        result: '已确认价格对比结论：A 最便宜。',
        error: null,
        startedAt: at,
        finishedAt: at,
      },
    };
    const detail: TaskDetail = {
      task,
      messages: [
        { id: 'm1', agentId: ids.session, senderAgentId: null, runId: ids.request, role: 'user', text: '汇总三家价格', at, sessionId: ids.session, agentName: 'Browser Agent', senderName: '你' },
        { id: 'm2', agentId: ids.session, senderAgentId: null, runId: ids.request, role: 'assistant', text: '过程说明：逐页对比完成。', at, sessionId: ids.session, agentName: 'Browser Agent', senderName: null },
      ],
      events: [],
      runs: [task.latestRun!],
      messageCursor: 2,
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [task] });
    mockApi.getTask.mockResolvedValue(detail);

    renderApp();
    await waitFor(() => expect(document.querySelector('#result-card')).toBeInTheDocument());

    await user.click(document.querySelector<HTMLButtonElement>('#companion-records-toggle')!);
    const recordsPanel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    await waitFor(() => expect(within(recordsPanel).getByRole('tab', { name: '完整工作记录', selected: true })).toHaveFocus());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#task-records-panel')).not.toBeInTheDocument());
    expect(document.querySelector('#companion-records-toggle')).toHaveFocus();

    await user.click(within(document.querySelector<HTMLElement>('#result-card')!).getByRole('button', { name: '查看完整对话' }));
    const messagesPanel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    await waitFor(() => expect(within(messagesPanel).getByRole('tab', { name: '对话历史', selected: true })).toHaveFocus());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#task-records-panel')).not.toBeInTheDocument());
    expect(document.querySelector('#companion-records-toggle')).toHaveFocus();
  });

  it('restores focus to #toggle-task-history on Escape without stealing focus from #task-records-panel after switching tasks', async () => {
    const user = userEvent.setup();
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'succeeded',
        text: '汇总三家价格',
        result: '已确认价格对比结论：A 最便宜。',
        error: null,
        startedAt: at,
        finishedAt: at,
      },
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [structuredClone(waitingTask), task] });
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: structuredClone(taskId === ids.task ? waitingTask : task),
      messages: [],
      events: [],
      runs: taskId === ids.task ? [] : [task.latestRun!],
      messageCursor: 0,
    }));

    renderApp();
    await waitFor(() => expect(document.querySelector('#companion-records-toggle')).toBeInTheDocument());

    const historyTrigger = document.querySelector<HTMLButtonElement>('#toggle-task-history')!;
    await user.click(historyTrigger);
    expect(await screen.findByRole('dialog', { name: '任务历史' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#task-history-popover')).not.toBeInTheDocument());
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(historyTrigger).toHaveFocus();

    await user.click(historyTrigger);
    const popover = await screen.findByRole('dialog', { name: '任务历史' });
    await user.click(popover.querySelector<HTMLButtonElement>(`.task-history__item-btn[data-task-id="${ids.task}"]`)!);
    await waitFor(() => expect(document.querySelector('#task-history-popover')).not.toBeInTheDocument());

    await user.click(document.querySelector<HTMLButtonElement>('#companion-records-toggle')!);
    const panel = await screen.findByRole('region', { name: '任务轨迹与工作记录' });
    const recordsTab = within(panel).getByRole('tab', { name: '完整工作记录', selected: true });
    expect(recordsTab).toHaveFocus();

    // Allow Radix FocusScope unmount setTimeout(..., 0) to flush and ensure it does not steal focus
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(recordsTab).toHaveFocus();
    expect(historyTrigger).not.toHaveFocus();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#task-records-panel')).not.toBeInTheDocument());
    expect(document.querySelector('#companion-records-toggle')).toHaveFocus();
  });

  it('never stacks ResultCard under ModelFailureRecovery when a failed task has prior assistant replies and avoids duplicate header errors', async () => {
    const failedWithReply: TaskSummary = {
      ...structuredClone(finishedTask),
      status: 'failed',
      action: '请求未完成',
      error: '模型输出中断',
      browserOutcomeUncertain: true,
      browserOutcomeReviewedRunId: null,
      failure: {
        code: 'network',
        provider: 'fixture',
        model: 'one',
        message: 'network error',
        detail: 'ECONNRESET',
        retryable: true,
        at,
      },
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'failed',
        text: '继续抓取页面',
        result: null,
        error: '模型输出中断',
        startedAt: at,
        finishedAt: at,
      },
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [failedWithReply] });
    mockApi.getTask.mockResolvedValue({
      task: failedWithReply,
      messages: [
        { id: 'm-prev', agentId: ids.session, senderAgentId: null, runId: null, role: 'assistant', text: '之前已打开首页。', at, sessionId: ids.session, agentName: 'Browser Agent', senderName: null },
      ],
      events: [{ id: 10, agentId: ids.session, runId: ids.request, at, kind: 'browserAction', text: '点击提交', exitCode: 1 }],
      runs: [failedWithReply.latestRun!],
      messageCursor: 1,
    });

    renderApp();
    await screen.findByRole('region', { name: '浏览器动作结果待核对' });
    expect(document.querySelector('#result-card')).toBeNull();

    const info = document.querySelector<HTMLElement>('.companion-status-strip__info')!;
    expect(info.querySelector('.companion-status-strip__action')).not.toBeNull();
    expect(info.querySelector('.companion-status-strip__error')).toBeNull();
  });

  it('never renders ResultCard under PendingForms when a waiting task has clarification messages and shows reopen chip on dismiss', async () => {
    const user = userEvent.setup();
    useShell.setState({ taskSpaceId: ids.task });
    localStorage.setItem(LAST_TASK_KEY, ids.task);
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(waitingTask),
      messages: [
        { id: 'm-wait', agentId: ids.session, senderAgentId: null, runId: null, role: 'assistant', text: '我会先确认来源范围。', at, sessionId: ids.session, agentName: 'Browser Agent', senderName: null },
      ],
      events: [],
      runs: [],
      messageCursor: 1,
    });

    renderApp();
    const pending = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('#task-pending');
      expect(node).not.toBeNull();
      return node!;
    });
    expect(document.querySelector('#result-card')).toBeNull();

    await user.click(within(pending).getAllByRole('button', { name: '稍后处理' })[0]!);
    expect(document.querySelector('#task-pending')).toBeNull();
    expect(document.querySelector('#result-card')).toBeNull();
    expect(document.querySelector('#companion-pending-reopen')).toBeInTheDocument();
  });

  it('renders lightweight Markdown cleanly in ResultCard and strips Markdown markers from status strip note', async () => {
    const user = userEvent.setup();
    const rawResult = '结论：**加粗** `code` 与 [链接](https://example.com)（保留 foo_bar_baz 与 2 * 3 = 6）\n- 列表项';
    const rawReply = '过程补充：**已核对** `detail`';
    const markdownTask: TaskSummary = {
      ...structuredClone(finishedTask),
      status: 'running',
      action: '**正在汇总** `定价`',
      participants: [{ ...structuredClone(finishedTask.participants[0]!), status: 'running', action: '**正在汇总** `定价`' }],
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'running',
        text: '整理报告',
        result: null,
        error: null,
        startedAt: at,
        finishedAt: null,
      },
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [markdownTask] });
    mockApi.getTask.mockResolvedValue({
      task: markdownTask,
      messages: [],
      events: [],
      runs: [],
      messageCursor: 0,
    });

    const { unmount } = renderApp();
    await waitFor(() => {
      expect(document.querySelector('.companion-status-strip__action')).toHaveTextContent('正在汇总 定价');
    });
    expect(document.querySelector('.companion-status-strip__action')?.textContent).not.toContain('**');
    unmount();

    const deliveredTask: TaskSummary = {
      ...structuredClone(finishedTask),
      action: '**完成汇总** `定价`',
      latestRun: {
        id: ids.request,
        agentId: ids.session,
        senderAgentId: null,
        status: 'succeeded',
        text: '整理报告',
        result: rawResult,
        error: null,
        startedAt: at,
        finishedAt: at,
      },
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [deliveredTask] });
    mockApi.getTask.mockResolvedValue({
      task: deliveredTask,
      messages: [
        { id: 'm1', agentId: ids.session, senderAgentId: null, runId: ids.request, role: 'user', text: '整理报告', at, sessionId: ids.session, agentName: 'Browser Agent', senderName: '你' },
        { id: 'm2', agentId: ids.session, senderAgentId: null, runId: ids.request, role: 'assistant', text: rawReply, at, sessionId: ids.session, agentName: 'Browser Agent', senderName: null },
      ],
      events: [],
      runs: [deliveredTask.latestRun!],
      messageCursor: 2,
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    renderApp();
    const card = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('#result-card');
      expect(node).not.toBeNull();
      return node!;
    });

    const resultNode = card.querySelector<HTMLElement>('#task-result')!;
    expect(resultNode.querySelector('strong')?.textContent).toBe('加粗');
    expect(resultNode.querySelector('code')?.textContent).toBe('code');
    expect(resultNode.querySelector('li')?.textContent).toBe('列表项');
    expect(resultNode.querySelector('a')).toBeNull();
    expect(resultNode.textContent).toContain('链接');
    expect(resultNode.textContent).toContain('foo_bar_baz');
    expect(resultNode.textContent).toContain('2 * 3 = 6');
    expect(resultNode.textContent).not.toContain('**');

    const replyNode = card.querySelector<HTMLElement>('.result-card__reply-copy')!;
    expect(replyNode.querySelector('strong')?.textContent).toBe('已核对');
    expect(replyNode.querySelector('code')?.textContent).toBe('detail');
    expect(replyNode.textContent).not.toContain('**');

    await user.click(within(card).getByRole('button', { name: '复制摘要' }));
    expect(writeText).toHaveBeenCalledWith(rawResult);
  });

  it('shows multi-pending header count when more than one pending request exists and collapses via Island close button', async () => {
    const user = userEvent.setup();
    useShell.setState({ taskSpaceId: ids.task });
    localStorage.setItem(LAST_TASK_KEY, ids.task);
    const multiPendingTask: TaskSummary = {
      ...structuredClone(waitingTask),
      pending: [
        structuredClone(waitingTask.pending[0]!),
        {
          sessionId: ids.session,
          agentName: 'Browser Agent',
          request: { requestId: '00000000-0000-4000-8000-000000000099', kind: 'input', prompt: '是否导出表格？', options: [] },
          plan: null,
        },
      ],
    };
    mockApi.getWorkspace.mockResolvedValue({ ...structuredClone(workspace), tasks: [multiPendingTask] });
    mockApi.getTask.mockResolvedValue({
      task: multiPendingTask,
      messages: [],
      events: [],
      runs: [],
      messageCursor: 0,
    });

    renderApp();
    const pending = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('#task-pending');
      expect(node).not.toBeNull();
      return node!;
    });

    expect(pending).not.toHaveClass('pending-card--single');
    expect(within(pending).getByText('需要你处理 (2)')).toBeInTheDocument();
    expect(within(pending).getByText('公开资料范围？')).toBeInTheDocument();
    expect(within(pending).getByText('是否导出表格？')).toBeInTheDocument();

    await user.click(within(pending).getAllByRole('button', { name: '稍后处理' })[0]!);
    expect(document.querySelector('#task-pending')).not.toBeInTheDocument();
    expect(document.querySelector('#companion-pending-reopen')).toHaveTextContent('待处理 (2)');
  });
});
