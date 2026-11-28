import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import { SettingsDialog } from '../../src/renderer/features/settings/SettingsDialog.tsx';
import { ConfirmExecutionProvider } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import type { AgentState } from '../../src/pi/pi-contract.ts';
import { useShell } from '../../src/renderer/stores/shell.ts';
import { agentState, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

function renderApp(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmActionProvider><ConfirmExecutionProvider><App /></ConfirmExecutionProvider></ConfirmActionProvider>
      </UiSettingsProvider>
    </QueryClientProvider>,
  );
}

function renderSettings(state: AgentState) {
  return render(
    <UiSettingsProvider>
      <SettingsDialog agentState={state} agentLoading={false} agentError={null} />
    </UiSettingsProvider>,
  );
}

async function openProviders() {
  const user = userEvent.setup();
  renderApp();
  await screen.findAllByText('价格调研');
  await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
  await user.click(document.querySelector<HTMLButtonElement>('[data-settings-page="providers"]')!);
  await screen.findByRole('heading', { name: '模型供应商' });
  return user;
}

describe('migrated provider and model settings', () => {
  beforeEach(() => {
    useShell.setState({
      page: 'taskspace',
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
      sendTransactions: {},
      sendOperations: {},
      answers: {},
      toast: '',
      toastSequence: 0,
    });
    localStorage.clear();
    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    mockApi.getTask.mockResolvedValue({ task: structuredClone(workspace.tasks[0]!), messages: [], events: [], runs: [] });
    mockApi.getBrowserTree.mockResolvedValue({ running: false, port: null, error: null, browsers: [], pendingPairings: [] });
    mockApi.getBrowserBridgeInfo.mockResolvedValue({
      running: true,
      port: 37219,
      error: null,
      extensionPath: '/ext/chromium',
    });
    mockApi.getUsage.mockResolvedValue({
      entries: 0,
      totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      byDay: [], byTask: [], byAgent: [], byModel: [],
    });
    mockApi.openProviderAuth.mockResolvedValue(undefined);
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
    mockApi.setCompanionHotkey.mockImplementation(async ({ hotkey }) => ({
      mode: useShell.getState().companionMode,
      hotkey,
      hotkeyConflict: false,
      bounds: { x: 400, y: 100, width: 460, height: 640 },
    }));
    mockApi.onCompanionEvent.mockImplementation(() => () => {});
  });

  it('groups providers and keeps search and connect names accessible', async () => {
    const state = structuredClone(agentState);
    state.catalog.push({
      id: 'other',
      name: '待连接供应商',
      configured: false,
      authTypes: ['oauth'],
      models: [],
    });
    mockApi.getAgentState.mockResolvedValue(state);
    const user = await openProviders();

    const configured = document.querySelector<HTMLElement>('[aria-labelledby="provider-group-true-title"]')!;
    const unconfigured = document.querySelector<HTMLElement>('[aria-labelledby="provider-group-false-title"]')!;
    expect(within(configured).getByRole('button', { name: '断开连接 合成供应商' })).toBeInTheDocument();
    expect(within(unconfigured).getByRole('button', { name: '连接 待连接供应商' })).toBeInTheDocument();
    expect(screen.getAllByText('已保存认证配置，不代表模型请求已验证')).toHaveLength(1);
    expect(screen.getAllByText('尚未保存认证配置')).toHaveLength(1);

    const search = screen.getByRole('searchbox', { name: '搜索供应商' });
    await user.type(search, '不存在');
    expect(screen.getAllByText('没有匹配的供应商')).toHaveLength(1);
    expect(document.activeElement).toBe(search);
  });

  it('allows reauthentication without first deleting the configured provider credentials', async () => {
    const state = structuredClone(agentState);
    state.catalog[0]!.authTypes = ['api_key', 'oauth'];
    mockApi.connectProvider.mockResolvedValue(state);
    useShell.setState({ settingsOpen: true, settingsPage: 'providers' });
    const user = userEvent.setup();
    renderSettings(state);

    await user.click(screen.getByRole('button', { name: '重新连接 合成供应商' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-provider-auth="fixture"][data-auth-type="oauth"]')!);

    expect(mockApi.connectProvider).toHaveBeenCalledWith('fixture', 'oauth');
    expect(mockApi.disconnectProvider).not.toHaveBeenCalled();
  });

  it('exposes refresh help and confirms provider disconnection', async () => {
    const user = await openProviders();
    const help = document.querySelector<HTMLElement>('#provider-refresh-help')!;
    help.focus();
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('启动后自动检查已配置供应商'));
    help.blur();

    await user.click(screen.getByRole('button', { name: '断开连接 合成供应商' }));
    const dialog = await screen.findByRole('alertdialog', { name: '断开 合成供应商' });
    expect(within(dialog).getByRole('heading', { name: '断开 合成供应商' })).toBeInTheDocument();
    const cancel = within(dialog).getByRole('button', { name: '取消' });
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.click(cancel);
    await waitFor(() => expect(document.querySelector('#provider-action-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: '断开连接 合成供应商' })).toHaveFocus());
    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(document.querySelector('#settings-dialog')).not.toBeInTheDocument());
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await waitFor(() => expect(screen.getByRole('heading', { name: '通用' })).toHaveFocus());
  });

  it('disables manual provider actions while automatic refresh is running', async () => {
    const state: AgentState = {
      ...structuredClone(agentState),
      locked: false,
      configurationLocked: true,
      backgroundRefresh: true,
    };
    useShell.setState({ settingsOpen: true, settingsPage: 'providers' });
    renderSettings(state);

    const refresh = screen.getByRole('button', { name: '刷新状态' });
    expect(refresh).toBeDisabled();
    expect(refresh).toHaveAttribute('aria-describedby', 'provider-refresh-help');
    expect(screen.getByRole('img', { name: /正在自动检查模型配置/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '断开连接 合成供应商' })).toBeDisabled();
  });

  it('resets the settings body scroll when switching pages', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    const body = document.querySelector<HTMLDivElement>('.settings-body')!;
    body.scrollTop = 120;

    await user.click(document.querySelector<HTMLButtonElement>('[data-settings-page="appearance"]')!);
    expect(body.scrollTop).toBe(0);
    expect(screen.getByRole('heading', { name: '外观与动效' })).toBeInTheDocument();
  });

  it('keeps provider auth failures inline and clears the input when the prompt changes', async () => {
    const user = userEvent.setup();
    const state = structuredClone(agentState);
    state.catalog = [{
      id: 'other',
      name: '待连接供应商',
      configured: false,
      authTypes: ['api_key'],
      models: [],
    }];
    state.auth = {
      state: 'running',
      message: '需要密钥',
      url: 'https://example.test/auth',
      code: null,
      prompt: { type: 'secret', message: '输入 API Key', options: [] },
    };
    state.authProvider = 'other';
    useShell.setState({ settingsOpen: true, settingsPage: 'providers' });
    mockApi.replyProviderAuth.mockRejectedValueOnce(new Error('认证失败'));

    const view = renderSettings(state);
    await user.click(await screen.findByRole('button', { name: '连接 待连接供应商' }));
    const input = await screen.findByLabelText('API Key');
    await user.type(input, 'secret-value');
    await user.click(screen.getByRole('button', { name: '连接' }));

    await waitFor(() => expect(document.querySelector('#provider-auth-inline-error')).toHaveTextContent('认证失败'));
    expect(document.querySelector('#settings-error')).not.toBeVisible();

    const next = structuredClone(state);
    next.auth = {
      state: 'running',
      message: '需要新密钥',
      url: 'https://example.test/auth',
      code: null,
      prompt: { type: 'secret', message: '输入新的 API Key', options: [] },
    };
    view.rerender(
      <UiSettingsProvider>
        <SettingsDialog agentState={next} agentLoading={false} agentError={null} />
      </UiSettingsProvider>,
    );
    await waitFor(() => expect(input).toHaveValue(''));
    expect(document.querySelector('#provider-auth-inline-error')).not.toBeVisible();
  });

  it('hides provider credential submission immediately while cancellation is being confirmed', async () => {
    const user = userEvent.setup();
    const state = structuredClone(agentState);
    state.catalog = [{
      id: 'other', name: '待连接供应商', configured: false,
      authTypes: ['api_key'], models: [],
    }];
    const running: AgentState = {
      ...state,
      locked: true,
      configurationLocked: true,
      authProvider: 'other',
      auth: {
        state: 'running', message: '输入密钥', url: null, code: null,
        prompt: { type: 'secret', message: 'API Key', options: [] },
      },
    };
    const cancelling: AgentState = {
      ...running,
      auth: { state: 'cancelling', message: '正在取消认证，等待确认凭证状态。' },
    };
    mockApi.cancelProviderAuth.mockResolvedValue(cancelling);
    useShell.setState({ settingsOpen: true, settingsPage: 'providers' });
    const view = renderSettings(state);

    await user.click(screen.getByRole('button', { name: '连接 待连接供应商' }));
    view.rerender(
      <UiSettingsProvider>
        <SettingsDialog agentState={running} agentLoading={false} agentError={null} />
      </UiSettingsProvider>,
    );
    await user.type(await screen.findByLabelText('API Key'), 'synthetic-credential');
    await user.click(screen.getByRole('button', { name: '取消认证' }));

    const panel = document.querySelector<HTMLElement>('#provider-auth-panel')!;
    await waitFor(() => expect(panel).toHaveAttribute('data-state', 'cancelling'));
    expect(panel).toBeVisible();
    expect(document.querySelector<HTMLElement>('#provider-auth-status')).toHaveTextContent('正在取消认证');
    expect(document.querySelector<HTMLElement>('#provider-manual')).not.toBeVisible();
    const cancel = document.querySelector<HTMLButtonElement>('#provider-cancel-auth')!;
    expect(cancel).toBeVisible();
    expect(cancel).toHaveAttribute('aria-disabled', 'true');
    expect(cancel).toHaveTextContent('正在取消');
    expect(cancel).toHaveFocus();
    await user.click(cancel);
    expect(mockApi.cancelProviderAuth).toHaveBeenCalledTimes(1);
    expect(mockApi.replyProviderAuth).not.toHaveBeenCalled();

    const cancelled: AgentState = {
      ...cancelling,
      locked: false,
      auth: { state: 'cancelled', message: '已取消认证，账号配置未变更。' },
    };
    mockApi.dismissProviderAuth.mockResolvedValue({ ...cancelled, authProvider: null, auth: { state: 'idle' } });
    view.rerender(
      <UiSettingsProvider>
        <SettingsDialog agentState={cancelled} agentLoading={false} agentError={null} />
      </UiSettingsProvider>,
    );
    await waitFor(() => expect(panel).toHaveAttribute('data-state', 'cancelled'));
    expect(panel).toBeVisible();
    expect(document.querySelector('#provider-auth-title')).toHaveTextContent('已取消');
    expect(document.querySelector('#provider-auth-status')).toHaveTextContent('账号配置未变更');
    const dismiss = document.querySelector<HTMLButtonElement>('#provider-dismiss-auth')!;
    expect(dismiss).toBeVisible();
    await waitFor(() => expect(dismiss).toHaveFocus());
    await user.click(dismiss);
    expect(mockApi.dismissProviderAuth).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(panel).not.toBeVisible());
  });

  it('auto-opens each OAuth URL once and opens a new URL after retry', async () => {
    const state = structuredClone(agentState);
    state.catalog = [{
      id: 'oauth',
      name: '授权供应商',
      configured: false,
      authTypes: ['oauth'],
      models: [],
    }];
    state.auth = {
      state: 'running',
      message: '请完成授权',
      url: 'https://example.test/auth/one',
      code: null,
      prompt: null,
    };
    state.authProvider = 'oauth';
    useShell.setState({ settingsOpen: true, settingsPage: 'providers' });

    const view = renderSettings(state);
    await waitFor(() => expect(mockApi.openProviderAuth).toHaveBeenCalledTimes(1));
    view.rerender(
      <UiSettingsProvider>
        <SettingsDialog agentState={state} agentLoading={false} agentError={null} />
      </UiSettingsProvider>,
    );
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockApi.openProviderAuth).toHaveBeenCalledTimes(1);

    const retry = structuredClone(state);
    retry.auth = {
      state: 'running',
      message: '请重新授权',
      url: 'https://example.test/auth/two',
      code: null,
      prompt: null,
    };
    view.rerender(
      <UiSettingsProvider>
        <SettingsDialog agentState={retry} agentLoading={false} agentError={null} />
      </UiSettingsProvider>,
    );
    await waitFor(() => expect(mockApi.openProviderAuth).toHaveBeenCalledTimes(2));
  });

  it('keeps the last saved model after a failed save', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await waitFor(() => expect(document.querySelector('#agent-model-trigger')).not.toBeDisabled());

    mockApi.selectModel.mockRejectedValueOnce(new Error('合成保存失败'));
    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-select-option-1')!);
    expect(await screen.findByText('合成保存失败')).toBeInTheDocument();
    expect(document.querySelector('#agent-model-select-value')).toHaveTextContent('合成模型');
  });

  it('shows no-model and unavailable-model states without an English Off label', async () => {
    const empty = structuredClone(agentState);
    empty.catalog = [];
    mockApi.getAgentState.mockResolvedValue(empty);
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await waitFor(() => expect(document.querySelector('#agent-model-select-value')).toHaveTextContent('无可用模型'));
    expect(document.querySelector('#agent-thinking-select-value')).not.toHaveTextContent('Off');
  });

  it('syncs refreshed provider state to the shared agent-state query cache immediately', async () => {
    const refreshed = structuredClone(agentState);
    refreshed.catalog.push({
      id: 'openai',
      name: 'OpenAI',
      configured: true,
      authTypes: ['api_key', 'oauth'],
      models: [{ id: 'gpt-6-luna', name: 'GPT-6 Luna', thinkingLevels: ['low', 'medium'] }],
    });
    mockApi.refreshProviders.mockResolvedValueOnce(refreshed);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();
    renderApp(queryClient);
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-settings-page="providers"]')!);
    await user.click(await screen.findByRole('button', { name: '刷新状态' }));
    expect(await screen.findByText('OpenAI')).toBeInTheDocument();

    expect(queryClient.getQueryData<AgentState>(['agent-state'])?.catalog.some(item => item.id === 'openai')).toBe(true);
    await user.click(document.querySelector<HTMLButtonElement>('[data-settings-page="general"]')!);
    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-trigger')!);
    expect(await screen.findByRole('option', { name: 'OpenAI · GPT-6 Luna' })).toBeInTheDocument();
  });

  it('updates global companion hotkey preset and shows amber conflict warning when unavailable', async () => {
    mockApi.setCompanionHotkey.mockResolvedValueOnce({
      mode: 'expanded',
      hotkey: 'CommandOrControl+Shift+Space',
      hotkeyConflict: true,
      bounds: { x: 400, y: 100, width: 460, height: 640 },
    });
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    expect(document.querySelector('#setting-companion-hotkey-value')).toHaveTextContent('Alt + Space');

    await user.click(document.querySelector<HTMLButtonElement>('#setting-companion-hotkey-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#setting-companion-hotkey-option-1')!);

    await waitFor(() => expect(mockApi.setCompanionHotkey).toHaveBeenCalledWith({
      hotkey: 'CommandOrControl+Shift+Space',
    }));
    const conflict = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('#settings-hotkey-conflict');
      expect(el).toBeInTheDocument();
      return el!;
    });
    expect(conflict).toHaveClass('settings-option-warning');
    expect(conflict).toHaveTextContent('快捷键注册冲突');
  });
});
