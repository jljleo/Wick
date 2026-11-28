import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentStoredEvent } from '../../src/core/agent-contract.ts';
import type { BrowserTreeSnapshot } from '../../src/browser/browser-bridge-contract.ts';
import type { CompanionEvent, CompanionMode, CompanionWindowState } from '../../src/electron/contract.ts';
import {
  buildCompanionTimeline,
  CompanionShell,
  deriveTaskTabs,
  extractMilestoneScreenshots,
} from '../../src/renderer/features/companion/CompanionShell.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { ConfirmExecutionProvider, LOCAL_EXECUTION_CONSENT_KEY } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { SettingsDialog } from '../../src/renderer/features/settings/SettingsDialog.tsx';
import { findActiveBrowserTab } from '../../src/renderer/features/companion/TabPicker.tsx';
import { CompanionPill } from '../../src/renderer/features/companion/CompanionPill.tsx';
import { CREATE_DRAFT_KEY, useShell } from '../../src/renderer/stores/shell.ts';
import type { TaskDetail, TaskSummary, WorkspaceSnapshot } from '../../src/storage/workspace-contract.ts';
import { agentState, at, finishedTask, ids, waitingTask, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

const RUN_1 = '11111111-1111-4111-8111-111111111111';
const RUN_2 = '22222222-2222-4222-8222-222222222222';
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function companionWindowState(mode: CompanionMode, overrides: Partial<CompanionWindowState> = {}): CompanionWindowState {
  const sizes: Record<CompanionMode, { width: number; height: number }> = {
    pill: { width: 260, height: 48 },
    command: { width: 520, height: 160 },
    expanded: { width: 460, height: 640 },
    wide: { width: 760, height: 680 },
  };
  return {
    mode,
    hotkey: 'Alt+Space',
    hotkeyConflict: false,
    bounds: { x: 400, y: 200, ...sizes[mode] },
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
    runId: RUN_1,
    at,
    kind: 'status',
    text: action.summary,
    exitCode: action.outcome === 'failed' ? 1 : 0,
    browserAction: action,
    ...overrides,
  };
}

const sampleBrowserTree: BrowserTreeSnapshot = {
  running: true,
  port: 37219,
  error: null,
  pendingPairings: [],
  browsers: [
    {
      browserId: 'chrome-main',
      browserName: 'Chrome',
      connectedAt: 1,
      tabs: [
        {
          tabId: 11,
          windowId: 1,
          title: '百度热搜首页',
          url: 'https://www.baidu.com/',
          favIconUrl: 'https://www.baidu.com/favicon.ico',
          active: true,
          pinned: false,
          debuggerAttached: false,
        },
        {
          tabId: 12,
          windowId: 1,
          title: '详情新闻页',
          url: 'https://news.baidu.com/item/12',
          openerTabId: 11,
          favIconUrl: PNG_DATA_URL,
          active: false,
          pinned: false,
          debuggerAttached: false,
        },
      ],
    },
    {
      browserId: 'edge-work',
      browserName: 'Edge',
      connectedAt: 2,
      tabs: [
        {
          tabId: 21,
          windowId: 2,
          title: '产品定价对比表',
          url: 'https://pricing.example.com/',
          active: false,
          pinned: false,
          debuggerAttached: false,
        },
      ],
    },
  ],
};

it('automatically selects the active tab in the last focused window, and does not guess when focus is unknown', () => {
  const browser = sampleBrowserTree.browsers[0]!;
  const tabs = [...browser.tabs, { ...browser.tabs[0]!, tabId: 31, windowId: 3, title: '前台窗口' }];
  const tree = { ...sampleBrowserTree, browsers: [{ ...browser, tabs, focusedWindowId: 3 }] };
  expect(findActiveBrowserTab(tree)?.tabId).toBe(31);
  expect(findActiveBrowserTab({ ...tree, browsers: [{ ...browser, tabs }] })).toBeNull();
});

function renderShell(props: {
  workspace?: WorkspaceSnapshot;
  loading?: boolean;
  error?: Error | null;
} = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const effectiveWorkspace = props.workspace === undefined ? structuredClone(workspace) : props.workspace;
  const ui = (nextWorkspace: WorkspaceSnapshot | undefined = effectiveWorkspace) => (
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmActionProvider>
          <ConfirmExecutionProvider>
            <CompanionShell
              workspace={nextWorkspace}
              loading={props.loading}
              error={props.error}
              agentState={structuredClone(agentState)}
              agentLoading={false}
            />
            <SettingsDialog
              workspace={nextWorkspace}
              agentState={structuredClone(agentState)}
              agentLoading={false}
              agentError={null}
            />
          </ConfirmExecutionProvider>
        </ConfirmActionProvider>
      </UiSettingsProvider>
    </QueryClientProvider>
  );
  const result = render(ui());
  return {
    ...result,
    queryClient,
    rerenderWorkspace: (nextWorkspace: WorkspaceSnapshot) => result.rerender(ui(nextWorkspace)),
  };
}

async function findById<T extends HTMLElement = HTMLElement>(id: string): Promise<T> {
  return await waitFor(() => {
    const element = document.getElementById(id);
    expect(element).not.toBeNull();
    return element as T;
  });
}

describe('Companion floating 3-mode core components', () => {
  let companionListener: ((event: CompanionEvent) => void) | null = null;
  let currentWindowState: CompanionWindowState;

  beforeEach(() => {
    companionListener = null;
    currentWindowState = companionWindowState('pill');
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
      companionMode: 'pill',
      companionHotkey: 'Alt+Space',
      companionHotkeyConflict: false,
      companionSummonSeq: 0,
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
    localStorage.setItem(LOCAL_EXECUTION_CONSENT_KEY, 'accepted');

    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(finishedTask),
      messages: [],
      events: [],
      runs: [],
      messageCursor: 0,
    });
    mockApi.getTaskSubmission.mockResolvedValue('applied');
    mockApi.getTaskScreenshot.mockResolvedValue(PNG_DATA_URL);
    mockApi.focusBrowserTab.mockResolvedValue(undefined);
    mockApi.respondBrowserPairing.mockResolvedValue(undefined);
    mockApi.revealBrowserExtension.mockResolvedValue(undefined);
    mockApi.getBrowserTree.mockResolvedValue(structuredClone(sampleBrowserTree));
    mockApi.getCompanionState.mockImplementation(async () => currentWindowState);
    mockApi.setCompanionMode.mockImplementation(async ({ mode }) => {
      currentWindowState = companionWindowState(mode);
      return currentWindowState;
    });
    mockApi.onCompanionEvent.mockImplementation(listener => {
      companionListener = listener;
      return () => {
        if (companionListener === listener) companionListener = null;
      };
    });
  });

  it('keeps STALE_REF failures visible when later actions lack retry identity', () => {
    const failure = browserEvent(1, {
      name: 'click', browserId: 'chrome-main', tabId: 11,
      outcome: 'failed', code: 'STALE_REF', summary: '点击失败',
    });
    for (const action of [
      { name: 'observe' as const, browserId: 'chrome-main', tabId: 11, outcome: 'completed' as const, summary: '交付前自动截图', screenshot: 'shot.png' },
      { name: 'click' as const, browserId: 'chrome-main', tabId: 11, outcome: 'completed' as const, summary: '点击其他元素' },
    ]) {
      const timeline = buildCompanionTimeline([failure, browserEvent(2, action)]);
      expect(timeline.visibleSteps.map(event => event.id)).toEqual([1, 2]);
    }
  });

  it('derives task Chrome tabs and deduplicates screenshots cleanly', () => {
    const detail: TaskDetail = {
      task: structuredClone(finishedTask),
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [
        {
          id: 1,
          agentId: ids.session,
          runId: RUN_1,
          at,
          kind: 'status',
          text: 'Agent · Browser Agent 开始执行',
          exitCode: null,
        },
        browserEvent(2, {
          name: 'click',
          browserId: 'chrome-main',
          tabId: 11,
          outcome: 'failed',
          code: 'STALE_REF',
          summary: '元素已失效，等待刷新后重试',
        }),
        browserEvent(3, {
          name: 'click',
          browserId: 'chrome-main',
          tabId: 11,
          openedTabId: 12,
          outcome: 'completed',
          summary: '点击热搜并打开详情新页',
          screenshot: 'shot-1.png',
        }),
        browserEvent(4, {
          name: 'observe',
          browserId: 'chrome-main',
          tabId: 12,
          outcome: 'failed',
          code: 'STALE_REF',
          summary: '第二轮未恢复的页面变更失败',
        }, { runId: RUN_2 }),
      ],
    };

    const tabs = deriveTaskTabs(detail, sampleBrowserTree);
    expect(tabs).toEqual([
      {
        browserId: 'chrome-main',
        tabId: 11,
        browserName: 'Chrome',
        title: '百度热搜首页',
        url: 'https://www.baidu.com/',
        favIconUrl: 'https://www.baidu.com/favicon.ico',
        derived: false,
        isLatest: false,
        connected: true,
      },
      {
        browserId: 'chrome-main',
        tabId: 12,
        browserName: 'Chrome',
        title: '详情新闻页',
        url: 'https://news.baidu.com/item/12',
        favIconUrl: PNG_DATA_URL,
        derived: true,
        isLatest: true,
        connected: true,
      },
    ]);

    const timeline = buildCompanionTimeline(detail.events);
    expect(timeline.visibleSteps.map(item => item.id)).toEqual([2, 3, 4]);
    expect(timeline.stepCount).toBe(3);

    const shots = extractMilestoneScreenshots(finishedTask.id, detail.events);
    expect(shots).toHaveLength(1);
    expect(shots[0]?.path).toBe('shot-1.png');
  });

  it('renders pill status tones with both color and accessible labels and opens command/expanded on click', async () => {
    const user = userEvent.setup();

    // 1. Idle pill (no task) + hotkey conflict hint
    currentWindowState = companionWindowState('pill', { hotkey: 'Alt+Space', hotkeyConflict: true });
    const rendered = renderShell({ workspace: { ...structuredClone(workspace), tasks: [] } });
    const pill = await screen.findByRole('region', { name: 'CodeLead 悬浮胶囊' });
    expect(pill).toHaveAttribute('data-tone', 'idle');
    expect(pill).toHaveTextContent('CodeLead');
    await waitFor(() => expect(pill).toHaveTextContent('热键冲突'));

    await user.click(document.getElementById('companion-pill-main')!);
    expect(mockApi.setCompanionMode).toHaveBeenCalledWith({ mode: 'command' });

    // 2. Running task shows step count and active tone, clicking pill opens expanded
    await act(async () => {
      companionListener?.({ kind: 'state', state: companionWindowState('pill') });
    });
    const runningTask: TaskSummary = {
      ...structuredClone(finishedTask),
      id: ids.task2,
      status: 'running',
      participants: [{ ...finishedTask.participants[0]!, status: 'running', action: '执行中' }],
    };
    mockApi.getTask.mockResolvedValue({
      task: structuredClone(runningTask),
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [
        browserEvent(10, { name: 'navigate', browserId: 'chrome-main', tabId: 11, outcome: 'completed', summary: '打开百度' }),
        browserEvent(11, { name: 'click', browserId: 'chrome-main', tabId: 11, outcome: 'completed', summary: '点击新闻' }),
      ],
    });
    rendered.rerenderWorkspace({ ...structuredClone(workspace), tasks: [runningTask] });
    await act(async () => {
      useShell.getState().enterTaskSpace(ids.task2);
    });
    await waitFor(() => expect(document.getElementById('companion-pill')).toHaveAttribute('data-tone', 'active'));
    await waitFor(() => expect(document.getElementById('companion-pill')).toHaveTextContent('进行中 · 2 步'));

    await user.click(document.getElementById('companion-pill-main')!);
    expect(mockApi.setCompanionMode).toHaveBeenLastCalledWith({ mode: 'expanded' });

    // 3. Return to pill in HITL warning state
    await act(async () => {
      companionListener?.({ kind: 'state', state: companionWindowState('pill') });
    });
    const hitlTask = structuredClone(waitingTask);
    mockApi.getTask.mockResolvedValue({
      task: hitlTask,
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [],
    });
    rendered.rerenderWorkspace({ ...structuredClone(workspace), tasks: [hitlTask] });
    await act(async () => {
      useShell.getState().enterTaskSpace(waitingTask.id);
    });
    await waitFor(() => expect(document.getElementById('companion-pill')).toHaveAttribute('data-tone', 'warning'));
    expect(document.getElementById('companion-pill')).toHaveTextContent('需要你确认');
  });

  it('only prompts for review when the current browser outcome is unreviewed', () => {
    const task: TaskSummary = {
      ...structuredClone(finishedTask),
      browserOutcomeUncertain: true,
      browserOutcomeReviewedRunId: RUN_2,
      latestRun: {
        id: RUN_1, agentId: ids.session, senderAgentId: null, status: 'failed',
        text: '执行任务', result: null, error: '执行中断', startedAt: at, finishedAt: at,
      },
    };
    const props = { task, stepCount: 0, hotkey: 'disabled' as const, onOpenCommand: vi.fn(), onExpand: vi.fn() };
    const { rerender } = render(<CompanionPill {...props} />);
    const pill = screen.getByRole('region', { name: 'CodeLead 悬浮胶囊' });
    expect(pill).toHaveTextContent('待核对结果');
    expect(pill).toHaveAttribute('data-tone', 'danger');

    rerender(<CompanionPill {...props} task={{ ...task, browserOutcomeReviewedRunId: RUN_1 }} />);
    expect(pill).not.toHaveTextContent('待核对结果');
    expect(pill).toHaveTextContent('已完成 · 点击查看');
    expect(pill).toHaveAttribute('data-tone', 'success');

    rerender(<CompanionPill {...props} task={{
      ...task, browserOutcomeReviewedRunId: RUN_1,
      failure: { code: 'network', detail: '连接失败' },
    }} />);
    expect(pill).toHaveTextContent('执行需要处理');
    expect(pill).toHaveAttribute('data-tone', 'danger');
  });

  it('auto-senses active Chrome tab in command mode, supports @ switching and x pure-chat, and collapses to pill on send or Esc', async () => {
    const user = userEvent.setup();
    currentWindowState = companionWindowState('command');

    const created: TaskSummary = {
      ...structuredClone(finishedTask),
      id: '99999999-9999-4999-8999-999999999999',
      primarySessionId: '88888888-8888-4888-8888-888888888888',
      title: '总结当前百度热搜',
      status: 'running',
      participants: [{
        ...finishedTask.participants[0]!,
        sessionId: '88888888-8888-4888-8888-888888888888',
        status: 'running',
      }],
    };
    mockApi.createTask.mockResolvedValue(created);
    mockApi.sendTaskMessage.mockResolvedValue({ runId: RUN_1 });

    renderShell();

    // Auto-sensed Chrome active tab (tabId 11); https favicon degrades cleanly without <img>
    const chip = await findById('companion-target-chip');
    expect(chip).toHaveTextContent('Chrome · 百度热搜首页');
    expect(within(chip).queryByRole('img')).not.toBeInTheDocument();

    // Typing @ opens TabPicker popover, Escape closes only popover first (not command bar)
    const commandInput = document.getElementById('companion-command-input') as HTMLTextAreaElement;
    await user.type(commandInput, '@');
    const popover = await findById('tab-picker-popover');
    expect(popover).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.getElementById('tab-picker-popover')).not.toBeInTheDocument());
    expect(document.getElementById('companion-command')).toBeInTheDocument();

    // Re-open TabPicker, search, and pick Edge pricing tab (manual lock stays across tree polls)
    await user.click(document.getElementById('companion-target-trigger')!);
    const searchBox = await findById<HTMLInputElement>('tab-picker-search');
    await user.type(searchBox, '定价');
    const edgeOption = await findById('tab-option-edge-work-21');
    await user.click(edgeOption);

    await waitFor(() => expect(document.getElementById('companion-target-chip')).toHaveTextContent('Edge · 产品定价对比表'));

    // Switching to Chrome data:image/png tab renders CSP-safe <img> favicon
    await user.click(document.getElementById('companion-target-trigger')!);
    await user.click(await findById('tab-option-chrome-main-12'));
    await waitFor(() => {
      const img = document.getElementById('companion-target-chip')?.querySelector('img');
      expect(img).toHaveAttribute('src', PNG_DATA_URL);
    });

    // Clear target with x -> pure chat; subsequent tree updates must NOT re-bind active tab
    await user.click(document.getElementById('companion-target-clear')!);
    await waitFor(() => expect(document.getElementById('companion-target-trigger')).toHaveTextContent('@ 纯对话 · 选择网页'));
    expect(useShell.getState().targetMode).toBe('none');

    // Submit IME Enter must NOT send
    await user.clear(commandInput);
    await user.type(commandInput, '请直接给我解释 HTTP 缓存');
    fireEvent.keyDown(commandInput, { key: 'Enter', keyCode: 229 });
    expect(mockApi.createTask).not.toHaveBeenCalled();

    // Normal Enter sends without target and collapses to pill
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledTimes(1));
    expect(mockApi.sendTaskMessage.mock.calls[0]?.[0]).not.toHaveProperty('target');
    await waitFor(() => expect(mockApi.setCompanionMode).toHaveBeenCalledWith({ mode: 'pill' }));
    expect(useShell.getState().taskSpaceId).toBe(created.id);
  });

  it('sends auto-sensed target in command mode and collapses to pill when Esc pressed cleanly', async () => {
    const user = userEvent.setup();
    currentWindowState = companionWindowState('command');
    const created: TaskSummary = {
      ...structuredClone(finishedTask),
      id: '77777777-7777-4777-8777-777777777777',
      primarySessionId: '66666666-6666-4666-8666-666666666666',
      title: '点开第一条热搜',
      status: 'running',
      participants: [{
        ...finishedTask.participants[0]!,
        sessionId: '66666666-6666-4666-8666-666666666666',
        status: 'running',
      }],
    };
    mockApi.createTask.mockResolvedValue(created);
    mockApi.sendTaskMessage.mockResolvedValue({ runId: RUN_1 });

    renderShell();
    const chip = await findById('companion-target-chip');
    expect(chip).toHaveTextContent('百度热搜首页');
    const commandInput = document.getElementById('companion-command-input') as HTMLTextAreaElement;
    await user.type(commandInput, '点开第一条热搜');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(mockApi.sendTaskMessage).toHaveBeenCalledWith(expect.objectContaining({
      target: { browserId: 'chrome-main', tabId: 11 },
    })));
    await waitFor(() => expect(mockApi.setCompanionMode).toHaveBeenCalledWith({ mode: 'pill' }));

    // Summon again via companion event -> focuses input, Esc collapses cleanly
    await act(async () => {
      companionListener?.({ kind: 'summon', mode: 'command' });
    });
    await findById('companion-command-input');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(mockApi.setCompanionMode).toHaveBeenLastCalledWith({ mode: 'pill' }));
  });

  it('refreshes an outdated automatic target before creating a quick command', async () => {
    const user = userEvent.setup();
    currentWindowState = companionWindowState('command');
    renderShell();
    await findById('companion-target-chip');
    const browser = sampleBrowserTree.browsers[0]!;
    mockApi.getBrowserTree.mockResolvedValue({
      ...sampleBrowserTree,
      browsers: [{ ...browser, focusedWindowId: 3, tabs: [...browser.tabs, { ...browser.tabs[0]!, tabId: 31, windowId: 3, title: '前台窗口' }] }],
    });
    await user.type(document.getElementById('companion-command-input')!, '总结当前页{Enter}');
    await waitFor(() => expect(document.getElementById('companion-target-chip')).toHaveTextContent('前台窗口'));
    expect(mockApi.createTask).not.toHaveBeenCalled();
  });

  it('supports pairing approval inside TabPicker and rejects invalid non-PNG screenshots while allowing PNG zoom', async () => {
    const user = userEvent.setup();
    const pairingTree: BrowserTreeSnapshot = {
      ...structuredClone(sampleBrowserTree),
      pendingPairings: [{
        requestId: ids.request,
        browserId: 'arc-new',
        browserName: 'Arc',
        verificationCode: '4829',
        createdAt: 100,
        expiresAt: 60100,
      }],
    };
    mockApi.getBrowserTree.mockResolvedValue(pairingTree);

    currentWindowState = companionWindowState('expanded');
    const detail: TaskDetail = {
      task: structuredClone(finishedTask),
      messages: [{ id: ids.request, sessionId: ids.session, agentName: 'Browser Agent', senderName: null, senderAgentId: null, runId: RUN_1, role: 'assistant', text: '总结完成', at }],
      runs: [{ id: RUN_1, agentId: ids.session, senderAgentId: null, status: 'succeeded', text: '总结热搜', result: '已整理重点新闻要点。', error: null, startedAt: at, finishedAt: at }],
      messageCursor: 1,
      events: [
        browserEvent(1, { name: 'click', browserId: 'chrome-main', tabId: 11, outcome: 'failed', code: 'STALE_REF', summary: '元素失效重试' }),
        browserEvent(2, { name: 'click', browserId: 'chrome-main', tabId: 11, openedTabId: 12, outcome: 'completed', summary: '点开详情页', screenshot: 'milestone.png' }),
        browserEvent(3, { name: 'observe', browserId: 'chrome-main', tabId: 12, outcome: 'completed', summary: '补充恶意非PNG样本', screenshot: 'bad.png' }, { runId: RUN_2 }),
        browserEvent(4, { name: 'observe', browserId: 'chrome-main', tabId: 12, outcome: 'failed', code: 'STALE_REF', summary: '未恢复的失效故障' }, { runId: RUN_2 }),
      ],
    };
    mockApi.getTask.mockResolvedValue(detail);
    mockApi.getTaskScreenshot.mockImplementation(async ({ path }) =>
      path === 'bad.png' ? 'data:image/svg+xml,<svg/>' : PNG_DATA_URL);

    renderShell();
    act(() => {
      useShell.getState().enterTaskSpace(finishedTask.id);
    });

    // Pairing card allows one-click approval
    const allowBtn = await screen.findByRole('button', { name: '允许 Arc 连接' });
    await user.click(allowBtn);
    expect(mockApi.respondBrowserPairing).toHaveBeenCalledWith({ requestId: ids.request, approved: true });

    // Task-associated Chrome tab strip has both original tab (11) & derived tab (12) and triggers focusBrowserTab
    const tabsBar = await findById('companion-task-tabs');
    expect(within(tabsBar).getByText('详情新闻页')).toBeInTheDocument();
    expect(within(tabsBar).getByText('衍生页')).toBeInTheDocument();
    await user.click(within(tabsBar).getByRole('button', { name: /详情新闻页/ }));
    expect(mockApi.focusBrowserTab).toHaveBeenCalledWith({ browserId: 'chrome-main', tabId: 12 });

    // Failures remain visible when later events do not identify a retry.
    const timelineEl = document.getElementById('companion-timeline')!;
    expect(within(timelineEl).getByText('执行步骤 · 4 步')).toBeInTheDocument();
    expect(within(timelineEl).getByText('元素失效重试')).toBeInTheDocument();
    expect(within(timelineEl).getByText('未恢复的失效故障')).toBeInTheDocument();
    expect(within(timelineEl).queryByText(/已自动恢复并折叠/)).not.toBeInTheDocument();

    // Blur MUST NEVER collapse expanded card
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(mockApi.setCompanionMode).not.toHaveBeenCalledWith({ mode: 'pill' });
    expect(document.getElementById('companion-card')).toBeInTheDocument();

    // Valid PNG loads and opens zoom lightbox; invalid SVG payload is rejected with error banner
    const shotsSection = document.getElementById('companion-screenshots')!;
    expect(await within(shotsSection).findByText('截图格式不受支持，仅展示经核验的静态 PNG 截图。')).toBeInTheDocument();
    const zoomBtn = await within(shotsSection).findByRole('button', { name: /放大查看截图：点开详情页/ });
    await user.click(zoomBtn);

    const lightbox = await findById('companion-shot-lightbox');
    expect(lightbox).toBeInTheDocument();

    // Esc closes ONLY lightbox without collapsing expanded card
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.getElementById('companion-shot-lightbox')).not.toBeInTheDocument());
    expect(mockApi.setCompanionMode).not.toHaveBeenCalledWith({ mode: 'pill' });

    // Toggle expanded -> wide
    await user.click(document.getElementById('companion-toggle-wide')!);
    expect(mockApi.setCompanionMode).toHaveBeenCalledWith({ mode: 'wide' });
    await waitFor(() => expect(document.getElementById('companion-card')).toHaveAttribute('data-mode', 'wide'));

    // Esc when no inner overlay is open collapses wide -> pill
    await user.keyboard('{Escape}');
    await waitFor(() => expect(mockApi.setCompanionMode).toHaveBeenLastCalledWith({ mode: 'pill' }));
  });

  it('keeps companion.css compliant with DESIGN.md neutral palette, 4px grid, [8,40] radii, and >= 14px fonts', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/renderer/styles/companion.css'), 'utf8');
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '));
    const violations: string[] = [];
    const spacingPropRe = /^(padding|margin|gap|row-gap|column-gap)(?:-(top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$/;

    for (const rule of stripped.matchAll(/::placeholder\s*\{[^}]*\}/g)) {
      expect(rule[0]).not.toContain('--faint');
    }
    for (const legacyHex of [
      '#f8f8fd', '#fcfbff', '#24223c', '#64627c', '#e9e8f1', '#ecebf5', '#f4f3fa',
      '#d35363', '#ba761b', '#87879f', '#1a9a65',
    ]) {
      expect(css.toLowerCase()).not.toContain(legacyHex);
    }

    for (const match of stripped.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)) {
      const lineNum = stripped.slice(0, match.index ?? 0).split('\n').length;
      const prop = match[1]!.trim();
      const val = match[2]!.trim();
      if (spacingPropRe.test(prop)) {
        for (const pxMatch of val.matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
          const px = Number.parseFloat(pxMatch[1]!);
          if (px !== 0 && Math.abs(px % 4) > 1e-6) {
            violations.push(`companion.css:${lineNum} non-4px spacing ${prop}: ${val}`);
          }
        }
      }
      if (prop.includes('border') && prop.includes('radius')) {
        for (const pxMatch of val.matchAll(/(\d+(?:\.\d+)?)px/g)) {
          const px = Number.parseFloat(pxMatch[1]!);
          if (px !== 0 && (px < 8 || px > 40)) {
            violations.push(`companion.css:${lineNum} radius out of [8,40]: ${prop}: ${val}`);
          }
        }
      }
      if (prop === 'font-size') {
        for (const pxMatch of val.matchAll(/(\d+(?:\.\d+)?)px/g)) {
          const px = Number.parseFloat(pxMatch[1]!);
          if (px < 14) {
            violations.push(`companion.css:${lineNum} font-size < 14px: ${val}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('opens browser pairing dialog from TabPicker, approves/revokes pairing and reveals extension without exposing port or token', async () => {
    const user = userEvent.setup();
    currentWindowState = companionWindowState('expanded');
    const pendingTree: BrowserTreeSnapshot = {
      running: true,
      port: 37219,
      error: null,
      browsers: [
        {
          browserId: 'browser-1',
          browserName: 'Chrome Default',
          connectedAt: 1,
          tabs: [],
        },
      ],
      pendingPairings: [
        {
          requestId: 'pair-1',
          verificationCode: '4829',
          browserName: 'Chrome Work Profile',
          browserKind: 'chrome',
          requestedAt: 1,
        },
      ],
    };
    mockApi.getBrowserTree.mockResolvedValue(pendingTree);
    mockApi.getBrowserBridgeInfo.mockResolvedValue({
      running: true,
      port: 37219,
      error: null,
      extensionPath: '/ext/chromium',
      pairedBrowsers: [
        {
          browserId: 'browser-1',
          browserName: 'Chrome Default',
          connected: true,
        },
      ],
    });
    mockApi.respondBrowserPairing.mockResolvedValue(undefined);
    mockApi.revokeBrowserPairing.mockResolvedValue(undefined);
    mockApi.revealBrowserExtension.mockResolvedValue(undefined);

    renderShell();
    await findById('companion-card');

    await user.click(document.getElementById('companion-target-trigger')!);
    await user.click(await screen.findByRole('button', { name: '管理浏览器连接' }));

    const dialog = await screen.findByRole('dialog', { name: '连接日常浏览器' });
    expect(dialog).toBeInTheDocument();
    expect(dialog.textContent).toContain('4829');
    expect(dialog.textContent).not.toContain('37219');
    expect(dialog.textContent).not.toMatch(/pairingToken|token/i);

    await user.click(screen.getByRole('button', { name: '允许 Chrome Work Profile 连接' }));
    await waitFor(() => expect(mockApi.respondBrowserPairing).toHaveBeenCalledWith({
      requestId: 'pair-1',
      approved: true,
    }));

    await user.click(document.getElementById('reveal-browser-extension')!);
    await waitFor(() => expect(mockApi.revealBrowserExtension).toHaveBeenCalledOnce());

    await user.click(screen.getByRole('button', { name: '取消授权 Chrome Default' }));
    await waitFor(() => expect(mockApi.revokeBrowserPairing).toHaveBeenCalledWith({ browserId: 'browser-1' }));

    await user.click(screen.getByRole('button', { name: '完成' }));
    await waitFor(() => expect(document.getElementById('browser-pairing-dialog')).not.toBeInTheDocument());
  });
});
