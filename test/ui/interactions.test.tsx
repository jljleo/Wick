import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import { ConfirmExecutionProvider } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { useShell } from '../../src/renderer/stores/shell.ts';
import { agentState, waitingTask, workspace } from './data.ts';
import { mockApi } from './mock-api.ts';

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

describe('migrated renderer interactions', () => {
  beforeEach(() => {
    useShell.setState({
      page: 'taskspace',
      taskId: null,
      taskSpaceId: null,
      taskOrigin: null,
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
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    mockApi.getTaskSubmission.mockResolvedValue('applied');
    mockApi.getBrowserTree.mockResolvedValue({ running: false, port: null, error: null, browsers: [] });
    mockApi.getBrowserBridgeInfo.mockResolvedValue({
      running: true,
      port: 37219,
      error: null,
      pairingToken: 'pair-token-1',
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

  it('supports keyboard navigation in the new-task model menu without saving a default', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);

    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#model-trigger')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('model-search'));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement?.id).toBe('model-option-0');
    await user.keyboard('{End}');
    expect(document.activeElement?.id).toBe('model-option-1');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(document.querySelector('#model-trigger-label')).toHaveTextContent('候选模型'));
    expect(mockApi.selectModel).not.toHaveBeenCalled();
  });

  it('supports keyboard navigation in the thinking menu', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);

    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#thinking-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#thinking-trigger')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('thinking-option-medium'));
    await user.keyboard('{End}');
    expect(document.activeElement?.id).toBe('thinking-option-high');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.querySelector('#thinking-trigger-value')).toHaveTextContent('高'));
  });

  it('closes the model menu without closing the new-task dialog or dropping its draft', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '保留这份任务草稿');
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#model-trigger')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('model-search'));

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#model-popover')).not.toBeInTheDocument());
    expect(document.querySelector('#command-dock')).toHaveAttribute('data-mode', 'create');
    expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveValue('保留这份任务草稿');
  });

  it('returns to the model trigger on Shift+Tab without moving forward', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#model-trigger')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('model-search'));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement?.id).toBe('model-option-0');

    await user.keyboard('{Shift>}{Tab}{/Shift}');
    await waitFor(() => expect(document.querySelector('#model-popover')).not.toBeInTheDocument());
    expect(document.activeElement?.id).toBe('model-trigger');
  });

  it('reaches model settings by Tab before leaving the model menu', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#model-trigger')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('model-search'));

    await user.keyboard('{Tab}');
    await waitFor(() => expect(document.activeElement?.id).toBe('manage-providers'));
    expect(document.querySelector('#model-popover')).toBeInTheDocument();

    await user.keyboard('{Tab}');
    await waitFor(() => expect(document.querySelector('#model-popover')).not.toBeInTheDocument());
    expect(document.activeElement?.id).toBe('thinking-trigger');
  });

  it('closes a settings choice without closing the settings dialog', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#agent-model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-trigger')!);
    await waitFor(() => expect(document.querySelector('#agent-model-select-options')).toBeInTheDocument());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#agent-model-select-options')).not.toBeInTheDocument());
    expect(document.querySelector('#settings-dialog')).toHaveAttribute('role', 'dialog');
    await waitFor(() => expect(document.activeElement?.id).toBe('agent-model-trigger'));
  });

  it('fills the default model when AgentState arrives after the task dialog opens', async () => {
    const user = userEvent.setup();
    let release!: (value: typeof agentState) => void;
    const pending = new Promise<typeof agentState>(resolve => { release = resolve; });
    mockApi.getAgentState.mockReturnValue(pending);
    renderApp();
    await screen.findAllByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    expect(document.querySelector('#model-trigger-label')).toHaveTextContent('加载模型…');
    mockApi.getAgentState.mockResolvedValue(structuredClone(agentState));
    await act(async () => { release(structuredClone(agentState)); await pending; });

    await waitFor(() => expect(document.querySelector('#model-trigger-label')).toHaveTextContent('合成模型'));
    expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled();
  });

  it('keeps the task-local model when AgentState refreshes after selection', async () => {
    const user = userEvent.setup();
    mockApi.createTask.mockResolvedValue(structuredClone(waitingTask));
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    const { queryClient } = renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);

    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#model-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#model-option-1')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('model-trigger'));
    expect(document.querySelector('#model-trigger-label')).toHaveTextContent('候选模型');

    const refreshed = structuredClone(agentState);
    refreshed.catalog[0]!.name = '刷新后的供应商';
    refreshed.catalog[0]!.models[1]!.name = '刷新后的候选模型';
    act(() => queryClient.setQueryData(['agent-state'], refreshed));
    await waitFor(() => expect(document.querySelector('#model-trigger-label')).toHaveTextContent('刷新后的候选模型'));

    const message = document.querySelector<HTMLTextAreaElement>('#message')!;
    await user.type(message, '使用任务内模型');
    expect(message).toHaveValue('使用任务内模型');
    expect(message).toHaveFocus();
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await waitFor(() => expect(document.querySelector('#local-execution-dialog')).toHaveAttribute('role', 'alertdialog'));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({
      title: '使用任务内模型',
      model: { provider: 'fixture', model: 'two', thinkingLevel: 'medium' },
    });
    await waitFor(() => expect(useShell.getState().composeNewTask).toBe(false));
  });

  it('caches a created task before selecting it and names the create form and execution dialog', async () => {
    const user = userEvent.setup();
    const created = {
      ...structuredClone(waitingTask),
      id: '99999999-9999-4999-8999-999999999999',
      title: '新任务',
      status: 'idle' as const,
      pending: [],
    };
    mockApi.createTask.mockResolvedValue(created);
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    const { queryClient } = renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    expect(await screen.findByRole('form', { name: '创建新任务' })).toBeInTheDocument();
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '新任务');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    expect(await screen.findByRole('alertdialog', { name: '允许本地任务执行？' })).toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(useShell.getState().taskSpaceId).toBe(created.id));
    expect(queryClient.getQueryData<typeof workspace>(['workspace'])?.tasks).toContainEqual(created);
    expect(mockApi.sendTaskMessage).toHaveBeenCalledWith({
      taskId: created.id,
      sessionId: created.primarySessionId,
      text: '新任务',
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    });
    expect(mockApi.getTaskSubmission).toHaveBeenCalledWith({
      taskId: created.id,
      sessionId: created.primarySessionId,
      requestId: mockApi.sendTaskMessage.mock.calls[0]![0].requestId,
      kind: 'message',
      text: '新任务',
      messageBaseline: 0,
    });
    expect(await screen.findByRole('heading', { name: '新任务', level: 1 })).toBeInTheDocument();
  });

  it('keeps the first message locked when exact host evidence is ambiguous', async () => {
    const user = userEvent.setup();
    const created = {
      ...structuredClone(waitingTask),
      id: '88888888-8888-4888-8888-888888888888',
      title: '首次发送待核对',
      status: 'idle' as const,
      pending: [],
    };
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
    mockApi.createTask.mockResolvedValue(created);
    mockApi.sendTaskMessage.mockResolvedValue({ runId: '99999999-9999-4999-8999-999999999999' });
    mockApi.getTaskSubmission.mockResolvedValueOnce('ambiguous');
    mockApi.getTask.mockImplementation(async ({ taskId }) => ({
      task: taskId === created.id ? created : structuredClone(waitingTask),
      messages: [], events: [], runs: [],
    }));
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '首次发送证据不符');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    await waitFor(() => expect(mockApi.getTaskSubmission).toHaveBeenCalledOnce());
    const draftKey = `${created.id}/${created.primarySessionId}`;
    expect(useShell.getState().taskId).toBe(created.id);
    expect(useShell.getState().composeNewTask).toBe(false);
    expect(useShell.getState().drafts[draftKey]).toBe('首次发送证据不符');
    expect(useShell.getState().sendTransactions[draftKey]?.phase).toBe('uncertain');
    expect(useShell.getState().taskSpaceId).not.toBe(created.id);
  });

  it('returns focus to the new-task draft after declining execution', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    const message = await screen.findByRole('textbox', { name: '新任务内容' });
    await user.type(message, '保留取消授权后的草稿');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    expect(await screen.findByRole('alertdialog', { name: '允许本地任务执行？' })).toBeInTheDocument();
    await user.click(document.querySelector<HTMLButtonElement>('#decline-local-execution')!);
    await waitFor(() => expect(message).toHaveFocus());
    expect(message).toHaveValue('保留取消授权后的草稿');
    expect(mockApi.createTask).not.toHaveBeenCalled();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();
  });

  it('cancels a destructive action without closing its parent task', async () => {
    const user = userEvent.setup();
    const task = structuredClone(workspace.tasks[1]!);
    task.participants = task.participants.map(participant => ({ ...participant, status: 'exited' }));
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [] });
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '任务历史' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + workspace.tasks[1]!.id + '"]')!);
    await user.click(screen.getByRole('button', { name: '管理任务' }));
    expect(await screen.findByRole('dialog', { name: task.title })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#task-delete')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#task-delete')!);
    expect(await screen.findByRole('alertdialog', { name: '删除此任务？' })).toBeInTheDocument();
    fireEvent.keyDown(document.querySelector('#confirm-action-dialog')!, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('#confirm-action-dialog')).not.toBeInTheDocument());
    expect(document.querySelector('#task-dialog')).toHaveAttribute('role', 'dialog');
    expect(mockApi.deleteTask).not.toHaveBeenCalled();
  });

  it('names the pause intervention dialog with its visible title', async () => {
    const user = userEvent.setup();
    const task = structuredClone(workspace.tasks[0]!);
    task.paused = true;
    task.status = 'paused';
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [] });
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(screen.getByRole('button', { name: '任务历史' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-space-id="' + task.id + '"]')!);
    await user.click(screen.getByRole('button', { name: '管理任务' }));
    await user.click(await screen.findByRole('button', { name: '调整并继续' }));
    expect(await screen.findByRole('dialog', { name: '任务已暂停' })).toBeInTheDocument();
  });

  it('supports keyboard selection in settings choices', async () => {
    const user = userEvent.setup();
    mockApi.selectModel.mockResolvedValue(structuredClone(agentState));
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#agent-model-trigger')).not.toBeDisabled());

    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-trigger')!);
    await waitFor(() => expect(document.querySelector('#agent-model-select-options')).toBeInTheDocument());
    await user.keyboard('{End}');
    expect(document.activeElement?.textContent).toContain('候选模型');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mockApi.selectModel).toHaveBeenCalledOnce());
    expect(mockApi.selectModel.mock.calls[0]![0].agent.model).toBe('two');
  });

  it('shows a single no-match provider result and keeps search focus', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findAllByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-settings-page="providers"]')!);
    const search = await screen.findByRole('searchbox', { name: '搜索供应商' });
    await user.type(search, '不存在');
    expect(screen.getAllByText('没有匹配的供应商')).toHaveLength(1);
    expect(document.activeElement).toBe(search);
  });
});
