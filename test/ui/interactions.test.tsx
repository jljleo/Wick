import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
      page: 'home',
      selectedProjectId: '',
      taskId: null,
      taskOrigin: null,
      settingsOpen: false,
      settingsPage: 'general',
      newTaskOpen: false,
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

  it('supports keyboard navigation in the new-task model menu without saving a default', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText('价格调研');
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
    await screen.findByText('价格调研');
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
    await screen.findByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '保留这份任务草稿');
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#model-trigger')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('model-search'));

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#model-popover')).not.toBeInTheDocument());
    expect(document.querySelector<HTMLDialogElement>('#new-task-dialog')).toHaveAttribute('open');
    expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveValue('保留这份任务草稿');
  });

  it('returns to the model trigger on Shift+Tab without moving forward', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText('价格调研');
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

  it('closes a settings choice without closing the settings dialog', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#agent-model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-trigger')!);
    await waitFor(() => expect(document.querySelector('#agent-model-select-options')).toBeInTheDocument());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('#agent-model-select-options')).not.toBeInTheDocument());
    expect(document.querySelector<HTMLDialogElement>('#settings-dialog')).toHaveAttribute('open');
    await waitFor(() => expect(document.activeElement?.id).toBe('agent-model-trigger'));
  });

  it('fills the default model when AgentState arrives after the task dialog opens', async () => {
    const user = userEvent.setup();
    let release!: (value: typeof agentState) => void;
    const pending = new Promise<typeof agentState>(resolve => { release = resolve; });
    mockApi.getAgentState.mockReturnValue(pending);
    renderApp();
    await screen.findByText('价格调研');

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
    await screen.findByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);

    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#model-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('#model-option-1')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('model-trigger'));
    expect(document.querySelector('#model-trigger-label')).toHaveTextContent('候选模型');

    const refreshed = structuredClone(agentState);
    refreshed.catalog[0]!.name = '刷新后的供应商';
    act(() => queryClient.setQueryData(['agent-state'], refreshed));
    await waitFor(() => expect(document.querySelector('#model-trigger-label')).toHaveTextContent('候选模型'));

    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '使用任务内模型');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await waitFor(() => expect(document.querySelector('#local-execution-dialog')).toHaveAttribute('open'));
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({
      projectId: workspace.projects[0]!.id,
      title: '使用任务内模型',
      model: { provider: 'fixture', model: 'two', thinkingLevel: 'medium' },
    });
  });

  it('cancels a destructive action without closing its parent task', async () => {
    const user = userEvent.setup();
    const task = structuredClone(workspace.tasks[1]!);
    task.participants = task.participants.map(participant => ({ ...participant, status: 'exited' }));
    mockApi.getTask.mockResolvedValue({ task, messages: [], events: [], runs: [] });
    renderApp();
    await screen.findByText('价格调研');
    await user.click(screen.getByRole('button', { name: '任务' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + workspace.tasks[1]!.id + '"]')!);
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#task-delete')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#task-delete')!);
    expect(document.querySelector<HTMLDialogElement>('#confirm-action-dialog')).toHaveAttribute('open');
    fireEvent.keyDown(document.querySelector<HTMLDialogElement>('#confirm-action-dialog')!, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector<HTMLDialogElement>('#confirm-action-dialog')).not.toHaveAttribute('open'));
    expect(document.querySelector<HTMLDialogElement>('#task-dialog')).toHaveAttribute('open');
    expect(mockApi.deleteTask).not.toHaveBeenCalled();
  });

  it('supports keyboard selection in settings choices', async () => {
    const user = userEvent.setup();
    mockApi.selectModel.mockResolvedValue(structuredClone(agentState));
    renderApp();
    await screen.findByText('价格调研');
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
    await screen.findByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-settings-page="providers"]')!);
    const search = await screen.findByRole('searchbox', { name: '搜索供应商' });
    await user.type(search, '不存在');
    expect(screen.getAllByText('没有匹配的供应商')).toHaveLength(1);
    expect(document.activeElement).toBe(search);
  });
});
