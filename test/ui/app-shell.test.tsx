import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/app/App.tsx';
import { ConfirmExecutionProvider } from '../../src/renderer/hooks/use-confirm-execution.tsx';
import { ConfirmActionProvider } from '../../src/renderer/hooks/use-confirm-action.tsx';
import { UiSettingsProvider } from '../../src/renderer/hooks/use-ui-settings.tsx';
import { DEFAULT_UI_SETTINGS, loadUiSettings, saveUiSettings, UI_SETTINGS_KEY } from '../../src/renderer/lib/ui-settings.ts';
import { LAST_PROJECT_KEY, resetSelectedProjectId, useShell } from '../../src/renderer/stores/shell.ts';
import { agentState, ids, waitingTask, workspace } from './data.ts';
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

  it('renders the active monitor and keeps complete task history separate', async () => {
    const user = userEvent.setup();
    renderApp();
    expect(await screen.findByText('价格调研')).toBeInTheDocument();
    expect(screen.getByText('1 项待处理 · 0 项异常 · 0 项运行中')).toBeInTheDocument();
    expect(screen.getByText(/公开资料范围/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '任务' }));
    expect(await screen.findByRole('heading', { name: '任务' })).toBeInTheDocument();
    expect(screen.getByText('代码审阅')).toBeInTheDocument();
    expect(screen.getByText('活跃任务')).toBeInTheDocument();
    expect(screen.getByText('历史成果与记录')).toBeInTheDocument();
  });

  it('filters by project and returns focus from the project listbox', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderApp();
    await screen.findByText('价格调研');

    const trigger = document.querySelector<HTMLButtonElement>('#project-trigger')!;
    await user.click(trigger);
    const menu = document.querySelector<HTMLElement>('#project-menu')!;
    expect(menu).not.toHaveAttribute('hidden');
    expect(within(menu).getAllByRole('option')).toHaveLength(3);
    await user.click(within(menu).getByRole('option', { name: /CodeLead/ }));

    await waitFor(() => expect(screen.queryByText('价格调研')).not.toBeInTheDocument());
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('CodeLead');
    expect(menu).toHaveAttribute('hidden');

    await user.click(screen.getByRole('button', { name: '任务' }));
    expect(await screen.findByText('代码审阅')).toBeInTheDocument();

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
    await screen.findByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#open-settings')!);
    expect(document.querySelector<HTMLDialogElement>('#settings-dialog')).toHaveAttribute('open');
    expect(screen.getByRole('heading', { name: '设置' })).toBeInTheDocument();

    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('#agent-model-trigger')).not.toBeDisabled());
    await user.click(document.querySelector<HTMLButtonElement>('#agent-model-trigger')!);
    const option = document.querySelector<HTMLButtonElement>('#agent-model-select-option-0')!;
    expect(option).toBeInTheDocument();
    await user.click(option);
    await waitFor(() => expect(mockApi.selectModel).toHaveBeenCalledOnce());
    expect(mockApi.selectModel.mock.calls[0]![0].agent).toEqual({ provider: 'fixture', model: 'one', thinkingLevel: 'medium' });

    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    expect(document.querySelector<HTMLDialogElement>('#settings-dialog')).not.toHaveAttribute('open');
  });

  it('opens settings with the standard keyboard shortcut when no dialog is open', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText('价格调研');

    fireEvent.keyDown(document, { key: ',', metaKey: true });
    expect(document.querySelector<HTMLDialogElement>('#settings-dialog')).toHaveAttribute('open');

    await user.click(document.querySelector<HTMLButtonElement>('#close-settings')!);
    await waitFor(() => expect(document.querySelector<HTMLDialogElement>('#settings-dialog')).not.toHaveAttribute('open'));
    fireEvent.keyDown(document, { key: ',', ctrlKey: true });
    expect(document.querySelector<HTMLDialogElement>('#settings-dialog')).toHaveAttribute('open');
  });

  it('shows a valid thinking option for a new agent without a saved model', async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: 'Agent' }));
    await user.click(await screen.findByRole('button', { name: '新建 Agent' }));
    const thinking = document.querySelector<HTMLSelectElement>('#definition-thinking')!;
    expect(thinking).toBeDisabled();
    expect(thinking).toHaveValue('');
    expect(within(thinking).getByRole('option', { name: '跟随新任务默认模型' })).toBeInTheDocument();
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
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: 'Agent' }));
    await user.click(await screen.findByRole('button', { name: '新建 Agent' }));
    await user.type(document.querySelector<HTMLInputElement>('#definition-name')!, '斜杠模型 Agent');
    await user.selectOptions(document.querySelector<HTMLSelectElement>('#definition-model')!, 'openrouter/anthropic/claude-sonnet-4');
    const thinking = document.querySelector<HTMLSelectElement>('#definition-thinking')!;
    expect(thinking).toBeEnabled();
    expect(thinking).toHaveValue('medium');
    expect([...thinking.options].map(option => option.value)).toEqual(['low', 'medium', 'high']);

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
    await screen.findByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('#message')).toHaveFocus());
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '新任务');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);

    expect(document.querySelector<HTMLDialogElement>('#local-execution-dialog')).toHaveAttribute('open');
    expect(mockApi.createTask).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('#accept-local-execution')!);
    await waitFor(() => expect(mockApi.createTask).toHaveBeenCalledOnce());
    expect(mockApi.createTask.mock.calls[0]![0]).toMatchObject({ projectId: ids.project, title: '新任务' });
    expect(mockApi.sendTaskMessage).toHaveBeenCalledOnce();
  });

  it('keeps the draft when its project is removed during execution confirmation', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderApp();
    await screen.findByText('价格调研');

    await user.click(document.querySelector<HTMLButtonElement>('#toggle-messages')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#message')!, '保留新任务草稿');
    await user.click(document.querySelector<HTMLButtonElement>('#send')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-close="new-task-dialog"]')!);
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
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: '任务' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + ids.task + '"]')!);
    expect(document.querySelector<HTMLDialogElement>('#task-dialog')).toHaveAttribute('open');
    await waitFor(() => expect(within(document.querySelector<HTMLElement>('#task-dialog')!).getByText('公开资料范围？')).toBeInTheDocument());
    const answer = within(document.querySelector<HTMLElement>('#task-dialog')!).getByRole('textbox', { name: '你的回答' });
    const submit = document.querySelector<HTMLButtonElement>('[data-answer-submit]')!;
    expect(submit).toBeDisabled();
    await user.type(answer, '   ');
    expect(submit).toBeDisabled();
    await user.type(answer, '官方网站');
    expect(submit).not.toBeDisabled();
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-pane="conversation"]')!);
    await user.type(document.querySelector<HTMLTextAreaElement>('#task-message')!, 'A 任务草稿');
    await user.click(document.querySelector<HTMLButtonElement>('[data-close="task-dialog"]')!);

    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + ids.task2 + '"]')!);
    await waitFor(() => expect(document.querySelector('#task-title')).toHaveTextContent('代码审阅'));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-pane="conversation"]')!);
    expect(document.querySelector<HTMLTextAreaElement>('#task-message')).toHaveValue('');
  });

  it('exposes one task detail tabpanel labelled by the selected tab', async () => {
    const user = userEvent.setup();
    mockApi.getTask.mockResolvedValue({ task: structuredClone(waitingTask), messages: [], events: [], runs: [] });
    renderApp();
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: '任务' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + ids.task + '"]')!);
    const dialog = document.querySelector<HTMLElement>('#task-dialog')!;
    await waitFor(() => expect(dialog).toHaveAttribute('open'));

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
    await screen.findByText('价格调研');
    await user.click(screen.getByRole('button', { name: '任务' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + ids.task + '"]')!);
    const dialog = document.querySelector<HTMLElement>('#task-dialog')!;
    await waitFor(() => expect(dialog).toHaveAttribute('open'));

    const first = within(dialog).getByRole('tab', { name: '当前状态' });
    const last = within(dialog).getByRole('tab', { name: '完整工作记录' });
    first.focus();
    await user.keyboard('{ArrowLeft}');
    expect(last).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(last).toHaveFocus());

    await user.keyboard('{ArrowRight}');
    expect(first).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(first).toHaveFocus());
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
    await screen.findByText('价格调研');
    await user.click(screen.getByRole('button', { name: '任务' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + ids.task2 + '"]')!);
    const dialog = document.querySelector<HTMLElement>('#task-dialog')!;
    await waitFor(() => expect(dialog).toHaveAttribute('open'));
    await user.click(within(dialog).getByRole('tab', { name: '任务群聊' }));

    const recipient = within(dialog).getByRole('combobox', { name: '任务消息接收者' });
    await user.selectOptions(recipient, researchSessionId);
    const draft = within(dialog).getByRole('textbox', { name: '当前任务消息' });
    await user.type(draft, '继续调研');
    const send = document.querySelector<HTMLButtonElement>('#task-send')!;
    expect(send).toBeDisabled();
    expect(document.querySelector('#task-send-hint')).toHaveTextContent('已停用');
    expect(within(recipient).getByRole('option', { name: /Research.*已停用/ })).toBeInTheDocument();
    expect(mockApi.sendTaskMessage).not.toHaveBeenCalled();

    act(() => queryClient.setQueryData(['workspace'], {
      ...currentWorkspace,
      agents: currentWorkspace.agents.map(agent => agent.id === researchId ? { ...agent, archived: false } : agent),
    }));
    await waitFor(() => expect(send).not.toBeDisabled());
    expect(draft).toHaveValue('继续调研');
    expect(document.querySelector('#task-send-hint')).not.toHaveTextContent('已停用');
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
    let answered = false;
    mockApi.getTask.mockImplementation(async () => ({ task: answered ? { ...structuredClone(task), pending: [] } : structuredClone(task), messages: [], events: [], runs: [] }));
    mockApi.respondToTaskRequest.mockImplementation(async () => { answered = true; });
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
    renderApp();
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: '任务' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + ids.task + '"]')!);
    const pending = await waitFor(() => {
      const form = document.querySelector<HTMLFormElement>('#task-pending form');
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
    await waitFor(() => expect(document.querySelector('#task-pending form')).not.toBeInTheDocument());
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
    let answered = false;
    mockApi.getTask.mockImplementation(async () => ({ task: answered ? { ...structuredClone(task), pending: [] } : structuredClone(task), messages: [], events: [], runs: [] }));
    mockApi.respondToTaskPlan.mockImplementation(async () => { answered = true; });
    localStorage.setItem('goallead-local-execution-v1', 'accepted');
    renderApp();
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: '任务' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-task-id="' + ids.task + '"]')!);
    const pending = await waitFor(() => {
      const form = document.querySelector<HTMLFormElement>('#task-pending form');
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
    await waitFor(() => expect(document.querySelector('#task-pending form')).not.toBeInTheDocument());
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
    await screen.findByText('价格调研');
    await user.click(document.querySelector<HTMLButtonElement>('#project-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-option="' + ids.project2 + '"]')!);
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('CodeLead'));
    await user.click(document.querySelector<HTMLButtonElement>('#project-trigger')!);
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-option="' + ids.project + '"]')!);
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('市场调研'));
    await user.click(document.querySelector<HTMLButtonElement>('#project-delete')!);
    await user.click(document.querySelector<HTMLButtonElement>('#confirm-action-dialog .danger-text')!);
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
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: '添加本机项目' }));
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('新项目'));
    expect(useShell.getState().selectedProjectId).toBe(added.id);

    mockApi.getWorkspace.mockResolvedValue(structuredClone(workspace));
    await queryClient.refetchQueries({ queryKey: ['workspace'] });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('新项目');
    expect(useShell.getState().selectedProjectId).toBe(added.id);

    await user.click(screen.getByRole('button', { name: '新建任务' }));
    await waitFor(() => expect(document.querySelector<HTMLSelectElement>('#new-project')).toHaveValue(added.id));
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
    await screen.findByText('价格调研');

    await user.click(screen.getByRole('button', { name: '添加本机项目' }));
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('待删除项目'));
    await user.click(document.querySelector<HTMLButtonElement>('#project-delete')!);
    await user.click(document.querySelector<HTMLButtonElement>('#confirm-action-dialog .danger-text')!);
    await waitFor(() => expect(document.querySelector('#project-trigger-value')).toHaveTextContent('全部项目'));
    expect(mockApi.deleteProject).toHaveBeenCalledOnce();
    expect(useShell.getState().selectedProjectId).toBe('');
    expect(await projectOptionIds(user)).not.toContain(added.id);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('#project-trigger-value')).toHaveTextContent('全部项目');
  });
});
