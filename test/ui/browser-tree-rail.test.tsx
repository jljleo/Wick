import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserBridgeInfo, BrowserTreeSnapshot } from '../../src/browser-bridge-contract.ts';
import { App } from '../../src/renderer/app/App.tsx';
import {
  normalizeOpenTabUrl,
  safeFaviconDataUrl,
  tabMonogram,
} from '../../src/renderer/features/live/BrowserTreeRail.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { ConfirmExecutionProvider } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { LAST_TASK_KEY, useShell } from '../../src/renderer/stores/shell.ts';
import { agentState, finishedTask, ids, waitingTask, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <UiSettingsProvider>
          <ConfirmActionProvider>
            <ConfirmExecutionProvider><App /></ConfirmExecutionProvider>
          </ConfirmActionProvider>
        </UiSettingsProvider>
      </QueryClientProvider>,
    ),
  };
}

const sampleBridgeInfo: BrowserBridgeInfo = {
  running: true,
  port: 37219,
  error: null,
  extensionPath: '/Users/dev/CodeLead/extensions/chromium',
  pairedBrowsers: [
    { browserId: 'chrome-main', browserName: 'Chrome', approvedAt: 1, connected: true },
    { browserId: 'edge-work', browserName: 'Edge', approvedAt: 2, connected: true },
  ],
};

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
          title: '百度一下，你就知道',
          url: 'https://www.baidu.com/',
          favIconUrl: 'https://www.baidu.com/favicon.ico',
          active: true,
          pinned: false,
          debuggerAttached: true,
        },
        {
          tabId: 12,
          windowId: 1,
          title: '本地截图页',
          url: 'https://example.org/docs',
          favIconUrl: 'data:image/png;base64,iVBORw0KGgo=',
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
          title: '京东商品搜索',
          url: 'https://www.jd.com/',
          favIconUrl: 'http://www.jd.com/favicon.ico',
          active: false,
          pinned: false,
          debuggerAttached: false,
        },
      ],
    },
  ],
};

describe('BrowserTreeRail helper utilities', () => {
  it('permits only data:image/ favicons and degrades remote icons safely', () => {
    expect(safeFaviconDataUrl('data:image/png;base64,aGVsbG8=')).toBe('data:image/png;base64,aGVsbG8=');
    expect(safeFaviconDataUrl('  DATA:image/svg+xml;utf8,<svg/> ')).toBe('DATA:image/svg+xml;utf8,<svg/>');
    expect(safeFaviconDataUrl('https://www.baidu.com/favicon.ico')).toBeNull();
    expect(safeFaviconDataUrl('http://www.jd.com/favicon.ico')).toBeNull();
    expect(safeFaviconDataUrl('javascript:alert(1)')).toBeNull();
    expect(tabMonogram('', 'https://www.baidu.com/').label).toBe('B');
    expect(tabMonogram('https://docs.example.com/', 'https://docs.example.com/').label).toBe('D');
    expect(tabMonogram('百度一下', 'https://www.baidu.com/').label).toBe('百');
  });

  it('normalizes valid http(s) URLs and rejects unsafe schemes', () => {
    expect(normalizeOpenTabUrl('example.com/path')).toBe('https://example.com/path');
    expect(normalizeOpenTabUrl('http://127.0.0.1:8080/test')).toBe('http://127.0.0.1:8080/test');
    expect(normalizeOpenTabUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeOpenTabUrl('file:///etc/passwd')).toBeNull();
    expect(normalizeOpenTabUrl('chrome://settings')).toBeNull();
    expect(normalizeOpenTabUrl('   ')).toBeNull();
  });
});

describe('BrowserTreeRail and TaskHistory', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    setViewportWidth(1500);
    useShell.setState({
      page: 'taskspace',
      taskSpaceId: ids.task,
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
    localStorage.setItem(LAST_TASK_KEY, ids.task);
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.getTaskSubmission.mockResolvedValue('applied');
    mockApi.getBrowserTree.mockResolvedValue(structuredClone(sampleBrowserTree));
    mockApi.getBrowserBridgeInfo.mockResolvedValue(structuredClone(sampleBridgeInfo));
    mockApi.focusBrowserTab.mockResolvedValue(undefined);
    mockApi.openBrowserTab.mockResolvedValue({ tabId: 88 });
    mockApi.subscribeLiveView.mockResolvedValue({ status: 'idle' });
    mockApi.unsubscribeLiveView.mockResolvedValue(undefined);
    mockApi.onLiveView.mockReturnValue(() => {});
    mockApi.getUsage.mockResolvedValue({
      entries: 0,
      totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      byDay: [], byTask: [], byAgent: [], byModel: [],
    });
  });

  it('shows a loading state instead of pairing guidance during the initial browser-tree read', async () => {
    let resolveTree!: (tree: BrowserTreeSnapshot) => void;
    mockApi.getBrowserTree.mockReturnValue(new Promise(resolve => { resolveTree = resolve; }));
    renderApp();

    expect(screen.getByText('正在读取浏览器标签页…')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '浏览器连接引导' })).toBeNull();
    expect(screen.queryByText('等待连接浏览器')).toBeNull();
    expect(screen.queryByRole('button', { name: '查看安装引导' })).toBeNull();

    resolveTree(structuredClone(sampleBrowserTree));
    expect(await screen.findByText('Chrome')).toBeInTheDocument();
    expect(screen.queryByText('正在读取浏览器标签页…')).toBeNull();
  });

  it('shows authorized-browser recovery instead of installation guidance while reconnecting', async () => {
    mockApi.getBrowserTree.mockResolvedValue({ running: true, port: 37219, error: null, browsers: [], pendingPairings: [] });
    mockApi.getBrowserBridgeInfo.mockResolvedValue({
      ...structuredClone(sampleBridgeInfo),
      pairedBrowsers: [{ browserId: 'chrome-main', browserName: 'Chrome', approvedAt: 1, connected: false }],
    });
    const { client } = renderApp();

    expect(await screen.findByText('正在恢复已授权浏览器连接…')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '浏览器连接引导' })).toBeNull();
    expect(screen.queryByRole('button', { name: '查看安装引导' })).toBeNull();

    mockApi.getBrowserTree.mockResolvedValue(structuredClone(sampleBrowserTree));
    await client.invalidateQueries({ queryKey: ['browser-tree'] });
    expect(await screen.findByText('Chrome')).toBeInTheDocument();
    expect(screen.queryByText('正在恢复已授权浏览器连接…')).toBeNull();
  });

  it('transitions from restoring state to offline waiting prompt with Manage Connection action after 8s timeout', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockApi.getBrowserTree.mockResolvedValue({ running: true, port: 37219, error: null, browsers: [], pendingPairings: [] });
    mockApi.getBrowserBridgeInfo.mockResolvedValue({
      ...structuredClone(sampleBridgeInfo),
      pairedBrowsers: [{ browserId: 'chrome-main', browserName: 'Chrome', approvedAt: 1, connected: false }],
    });

    renderApp();
    expect(await screen.findByText('正在恢复已授权浏览器连接…')).toBeInTheDocument();
    const treeRegion = screen.getByRole('complementary', { name: '浏览器与工作区导航' }).querySelector('.browser-rail__tree')!;
    expect(treeRegion).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8100);
    });

    expect(await screen.findByText('等待已授权浏览器上线')).toBeInTheDocument();
    expect(treeRegion).toHaveAttribute('aria-busy', 'false');
    await user.click(screen.getByRole('button', { name: '管理连接' }));
    expect(await screen.findByRole('dialog', { name: '连接日常浏览器' })).toBeInTheDocument();
  });

  it('renders grouped browser tabs with CSP-safe favicons, status labels, and sets target without stealing focus', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    const rail = screen.getByRole('complementary', { name: '浏览器与工作区导航' });
    expect(within(rail).getByText('Chrome')).toBeInTheDocument();
    expect(within(rail).getByText('Edge')).toBeInTheDocument();

    // Only inline data:image/ favicons become <img> elements; http(s) URLs render monogram badges.
    const imgs = rail.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    expect(within(rail).getByText('接管中')).toBeInTheDocument();

    const edgeTab = rail.querySelector<HTMLButtonElement>('[data-browser-id="edge-work"][data-tab-id="21"]')!;
    await user.click(edgeTab);

    expect(mockApi.focusBrowserTab).not.toHaveBeenCalled();
    expect(useShell.getState().selectedTarget).toMatchObject({
      browserId: 'edge-work',
      tabId: 21,
      browserName: 'Edge',
      url: 'https://www.jd.com/',
    });
    expect(within(rail).getByText('目标')).toBeInTheDocument();
    expect(screen.getByText(/Edge · https:\/\/www\.jd\.com\//)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在浏览器打开' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '清除目标标签' }));
    expect(useShell.getState().selectedTarget).toBeNull();
  });

  it('validates and opens a new http(s) tab via group +, collapses desktop rail, and opens footer entries', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    await user.click(screen.getByRole('button', { name: '在 Chrome 新建标签页' }));
    const input = screen.getByRole('textbox', { name: '新标签页网址' });
    await user.clear(input);
    await user.type(input, 'javascript:alert(1)');
    await user.click(screen.getByRole('button', { name: '打开' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('请输入有效的 http:// 或 https:// 网址');
    expect(mockApi.openBrowserTab).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'openai.com');
    await user.click(screen.getByRole('button', { name: '打开' }));
    await waitFor(() => expect(mockApi.openBrowserTab).toHaveBeenCalledWith({
      browserId: 'chrome-main',
      url: 'https://openai.com/',
    }));
    expect(useShell.getState().selectedTarget).toMatchObject({
      browserId: 'chrome-main',
      tabId: 88,
      url: 'https://openai.com/',
    });

    const rail = screen.getByRole('complementary', { name: '浏览器与工作区导航' });
    expect(within(rail).getByRole('button', { name: '连接浏览器' })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: '用量' })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: '设置' })).toBeInTheDocument();

    await user.click(within(rail).getByRole('button', { name: '连接浏览器' }));
    const pairingDialog = await screen.findByRole('dialog', { name: '连接日常浏览器' });
    expect(within(pairingDialog).getByText('已连接 2 个浏览器（Chrome、Edge，共 3 个标签页）。')).toBeInTheDocument();
    expect(within(pairingDialog).queryByText(/尚未连接浏览器/)).not.toBeInTheDocument();
    expect(within(pairingDialog).getByText('1. 在访达中打开扩展目录')).toBeInTheDocument();
    expect(within(pairingDialog).getByText(/2. 在 Chrome \/ Edge 打开/)).toBeInTheDocument();
    expect(within(pairingDialog).getByText(/3. 点击「加载未打包的扩展程序」，选择该文件夹/)).toBeInTheDocument();
    expect(within(pairingDialog).queryByText('pair-secret-123')).not.toBeInTheDocument();
    expect(within(pairingDialog).queryByText('本地端口')).not.toBeInTheDocument();
    expect(within(pairingDialog).queryByText('配对密钥')).not.toBeInTheDocument();
    await user.click(within(pairingDialog).getByRole('button', { name: '在访达中打开扩展目录' }));
    expect(mockApi.revealBrowserExtension).toHaveBeenCalledWith();
    await user.click(within(pairingDialog).getByRole('button', { name: '取消授权 Edge' }));
    await waitFor(() => expect(mockApi.revokeBrowserPairing).toHaveBeenCalledWith({ browserId: 'edge-work' }));
    await user.click(within(pairingDialog).getByRole('button', { name: '完成' }));

    await user.click(screen.getByRole('button', { name: '收起侧边栏' }));
    expect(rail).toHaveAttribute('data-collapsed', 'true');
    await user.click(screen.getByRole('button', { name: '展开侧边栏' }));
    expect(rail).toHaveAttribute('data-collapsed', 'false');
  });

  it('updates pairing dialog status from waiting to connected on refresh and avoids cross-tab screenshot leakage', async () => {
    const user = userEvent.setup();
    const unpairedTree: BrowserTreeSnapshot = { running: true, port: 37219, error: null, browsers: [], pendingPairings: [] };
    mockApi.getBrowserTree.mockResolvedValue(unpairedTree);

    const { client } = renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    const rail = screen.getByRole('complementary', { name: '浏览器与工作区导航' });
    await user.click(within(rail).getByRole('button', { name: '连接浏览器' }));
    const pairingDialog = await screen.findByRole('dialog', { name: '连接日常浏览器' });
    expect(within(pairingDialog).getByText(/尚未连接浏览器/)).toBeInTheDocument();

    mockApi.getBrowserTree.mockResolvedValue(structuredClone(sampleBrowserTree));
    await user.click(within(pairingDialog).getByRole('button', { name: '刷新连接状态' }));
    await waitFor(() => expect(within(pairingDialog).getByText('已连接 2 个浏览器（Chrome、Edge，共 3 个标签页）。')).toBeInTheDocument());
    expect(within(pairingDialog).queryByText(/尚未连接浏览器/)).not.toBeInTheDocument();
    await user.click(within(pairingDialog).getByRole('button', { name: '完成' }));

    // Clicking Tab A with a confirmed screenshot, loading A's image, then clicking Tab B hides A's screenshot.
    mockApi.getTask.mockResolvedValue({
      task: { ...structuredClone(finishedTask), id: ids.task },
      messages: [],
      runs: [],
      messageCursor: 0,
      events: [{
        id: 501,
        agentId: ids.session,
        runId: null,
        at: finishedTask.updatedAt,
        kind: 'change',
        text: '标签 A 截图',
        exitCode: 0,
        browserAction: {
          name: 'observe',
          browserId: 'chrome-main',
          tabId: 11,
          outcome: 'completed',
          summary: '截图',
          screenshot: 'chrome-11.png',
        },
      }],
    });
    await client.invalidateQueries({ queryKey: ['task', ids.task] });
    mockApi.getTaskScreenshot.mockResolvedValue('data:image/png;base64,aGVsbG8=');

    await waitFor(() => expect(rail.querySelector('[data-browser-id="chrome-main"][data-tab-id="11"]')).not.toBeNull());
    await user.click(rail.querySelector<HTMLButtonElement>('[data-browser-id="chrome-main"][data-tab-id="11"]')!);
    await user.click(await screen.findByRole('button', { name: '查看静态截图' }));
    expect(await screen.findByRole('img', { name: '实际浏览器静态截图' })).toHaveAttribute('src', 'data:image/png;base64,aGVsbG8=');

    await user.click(rail.querySelector<HTMLButtonElement>('[data-browser-id="edge-work"][data-tab-id="21"]')!);
    expect(screen.getByText(/Edge · https:\/\/www\.jd\.com\//)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: '实际浏览器静态截图' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看静态截图' })).not.toBeInTheDocument();
    expect(screen.getByText('实时画面尚未接入')).toBeInTheDocument();
  });

  it('shows pending approval cards in the rail and dialog and responds without exposing secrets', async () => {
    const user = userEvent.setup();
    const requestArc = { requestId: crypto.randomUUID(), browserId: 'arc-new', browserName: 'Arc', verificationCode: '0042', createdAt: 1, expiresAt: 60001 };
    const requestBrave = { requestId: crypto.randomUUID(), browserId: 'brave-new', browserName: 'Brave', verificationCode: '7321', createdAt: 2, expiresAt: 60002 };
    const currentTree: BrowserTreeSnapshot = { ...structuredClone(sampleBrowserTree), pendingPairings: [requestArc, requestBrave] };
    mockApi.getBrowserTree.mockImplementation(async () => structuredClone(currentTree));
    mockApi.respondBrowserPairing.mockImplementation(async ({ requestId, approved }) => {
      const request = approved ? requestArc : requestBrave;
      expect(requestId).toBe(request.requestId);
      currentTree.pendingPairings = currentTree.pendingPairings.filter(item => item.requestId !== requestId);
    });
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    const rail = screen.getByRole('complementary', { name: '浏览器与工作区导航' });
    expect(within(rail).getByText('Arc 请求连接 CodeLead')).toBeInTheDocument();
    expect(within(rail).getByText('0042')).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: '允许 Arc 连接' }));
    await waitFor(() => expect(mockApi.respondBrowserPairing).toHaveBeenCalledWith({ requestId: requestArc.requestId, approved: true }));
    await waitFor(() => expect(within(rail).queryByText('Arc 请求连接 CodeLead')).not.toBeInTheDocument());

    await user.click(within(rail).getByRole('button', { name: '连接浏览器' }));
    const dialog = await screen.findByRole('dialog', { name: '连接日常浏览器' });
    expect(within(dialog).getByText('Brave 请求连接 CodeLead')).toBeInTheDocument();
    expect(within(dialog).getByText('7321')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '拒绝 Brave 连接' }));
    await waitFor(() => expect(mockApi.respondBrowserPairing).toHaveBeenCalledWith({ requestId: requestBrave.requestId, approved: false }));
    await waitFor(() => expect(within(dialog).queryByText('Brave 请求连接 CodeLead')).not.toBeInTheDocument());
  });

  it('shows inline pairing guidance when browser bridge is stopped or unpaired', async () => {
    mockApi.getBrowserTree.mockResolvedValue({ running: false, port: null, error: '端口被占用', browsers: [], pendingPairings: [] });
    const { client } = renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    const guide = screen.getByRole('region', { name: '浏览器连接引导' });
    expect(guide).toHaveTextContent('浏览器桥接未运行');
    expect(guide).toHaveTextContent('查看安装引导');
    expect(guide).not.toHaveTextContent('pair-secret-123');
    expect(guide).not.toHaveTextContent('/Users/dev/CodeLead/extensions/chromium');

    mockApi.getBrowserTree.mockResolvedValue({ running: true, port: 37219, error: null, browsers: [], pendingPairings: [] });
    mockApi.getBrowserBridgeInfo.mockResolvedValue({ ...structuredClone(sampleBridgeInfo), pairedBrowsers: [] });
    await Promise.all([
      client.invalidateQueries({ queryKey: ['browser-tree'] }),
      client.invalidateQueries({ queryKey: ['browser-bridge-info'] }),
    ]);
    await waitFor(() => expect(screen.getByRole('region', { name: '浏览器连接引导' })).toHaveTextContent('等待连接浏览器'));
  });

  it('supports search, filtering, renaming, archiving, and deleting inside TaskHistory popover', async () => {
    const user = userEvent.setup();
    const renamed = { ...structuredClone(finishedTask), title: '改名后的调研' };
    const archived = { ...renamed, archivedAt: '2026-11-24T10:00:00.000Z' };
    let currentTasks = [structuredClone(waitingTask), structuredClone(finishedTask)];
    mockApi.getWorkspace.mockImplementation(async () => ({ ...structuredClone(workspace), tasks: structuredClone(currentTasks) }));
    mockApi.renameTask.mockImplementation(async () => {
      currentTasks = [structuredClone(waitingTask), renamed];
      return renamed;
    });
    mockApi.archiveTask.mockImplementation(async ({ archived: next }) => {
      currentTasks = [structuredClone(waitingTask), next ? archived : structuredClone(finishedTask)];
      return next ? archived : structuredClone(finishedTask);
    });
    mockApi.deleteTask.mockImplementation(async ({ taskId }) => {
      currentTasks = currentTasks.filter(item => item.id !== taskId);
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    await user.click(screen.getByRole('button', { name: '任务历史' }));
    const popover = await screen.findByRole('dialog', { name: '任务历史' });

    await user.click(within(popover).getByRole('button', { name: '重命名 竞品价格整理' }));
    const renameInput = within(popover).getByRole('textbox', { name: '重命名任务标题' });
    await user.clear(renameInput);
    await user.type(renameInput, '改名后的调研');
    await user.click(within(popover).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(mockApi.renameTask).toHaveBeenCalledWith({ taskId: ids.task2, title: '改名后的调研' }));

    await user.click(within(popover).getByRole('button', { name: '归档 改名后的调研' }));
    await waitFor(() => expect(mockApi.archiveTask).toHaveBeenCalledWith({ taskId: ids.task2, archived: true }));

    await user.click(within(popover).getByRole('combobox', { name: '筛选任务状态' }));
    await user.click(await screen.findByRole('option', { name: '已归档' }));
    await waitFor(() => expect(within(popover).getByRole('button', { name: '取消归档 改名后的调研' })).toBeInTheDocument());

    await user.click(within(popover).getByRole('button', { name: '删除 改名后的调研' }));
    const confirmDialog = await screen.findByRole('alertdialog', { name: '删除此任务？' });
    await user.click(within(confirmDialog).getByRole('button', { name: '删除任务' }));
    await waitFor(() => expect(mockApi.deleteTask).toHaveBeenCalledWith({ taskId: ids.task2 }));
  });

  it('keeps focus on task-search when TaskHistory closes on task switch and reopens before FocusScope unmount timer', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole('heading', { name: '价格调研', level: 1 });

    await user.click(screen.getByRole('button', { name: '任务历史' }));
    const firstPopover = await screen.findByRole('dialog', { name: '任务历史' });
    await waitFor(() => expect(document.activeElement?.id).toBe('task-search'));

    await user.click(firstPopover.querySelector(`[data-space-id="${ids.task2}"]`) as HTMLButtonElement);
    await user.click(screen.getByRole('button', { name: '任务历史' }));

    await screen.findByRole('dialog', { name: '任务历史' });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(document.activeElement?.id).toBe('task-search');
  });
});
