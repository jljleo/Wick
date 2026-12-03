import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { App } from '../../src/renderer/App.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';
let uninstall: (() => void) | undefined;
afterEach(() => { uninstall?.(); useAppStore.getState().resetForTest(); window.history.replaceState({}, '', '/'); });
test('伴侣窗口无主窗口导航', async () => {
  const fake = new FakeGoalLeadBridge(); uninstall = fake.installAsWindowGlobal(); window.history.replaceState({}, '', '/?window=companion');
  render(<App />); expect(await screen.findByTestId('companion-root')).toBeInTheDocument(); expect(screen.queryByTestId('nav-workbench')).not.toBeInTheDocument();
});
test('主窗口导航、主题和任务选择跨设置切换保留', async () => {
  const fake = new FakeGoalLeadBridge(); const task = fake.seedTask({ title: '已有任务' }); uninstall = fake.installAsWindowGlobal(); window.history.replaceState({}, '', '/?window=main');
  render(<App />); expect(screen.getByRole('heading', { name: 'WALLA' })).toBeInTheDocument(); await screen.findByRole('button', { name: /已有任务/ });
  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'workbench', taskId: task.id }));
  expect(await screen.findByLabelText('任务标题')).toHaveValue('已有任务');
  await userEvent.click(screen.getByTestId('nav-settings')); expect(await screen.findByText('模型与用量', { selector: 'h1' })).toBeInTheDocument();
  await userEvent.click(screen.getByTestId('nav-workbench')); expect(screen.getByLabelText('任务标题')).toHaveValue('已有任务');
  await userEvent.click(screen.getByRole('button', { name: '切换浅色主题' })); await waitFor(() => expect(fake.recordCalls('setAppPreferences')[0]).toEqual([{ theme: 'light' }]));
  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'settings', settingsSection: 'browser' }));
  expect(await screen.findByRole('heading', { name: '日常浏览器' })).toBeInTheDocument();
});

test('顶栏展示默认模型并可进入设置，投喂口保留命令调用', async () => {
  const fake = new FakeGoalLeadBridge();
  const model = 'gpt-with-a-very-long-model-name-for-narrow-topbar';
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model, thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);

  const modelButton = await screen.findByRole('button', { name: `默认模型 ${model}` });
  expect(modelButton).toHaveTextContent(model);
  expect(modelButton.firstElementChild?.nextElementSibling).toHaveClass('min-w-0', 'truncate');
  await userEvent.click(modelButton);
  expect(await screen.findByRole('heading', { name: '模型与用量' })).toBeInTheDocument();
  await userEvent.click(screen.getByTestId('nav-workbench'));
  await userEvent.click(screen.getByRole('button', { name: '唤出投喂口' }));
  expect(fake.recordCalls('setCompanionMode')).toContainEqual([{ mode: 'command', focus: true }]);
});

test('顶部错误条可关闭或自动清除，快捷键切换任务面板并持久化，导航自动收起预览', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '预览任务', action: '摘要' });
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);
  await screen.findByTestId('nav-workbench');
  await userEvent.click(await screen.findByRole('button', { name: /预览任务/ }));
  await userEvent.click(await screen.findByRole('button', { name: '直接预览' }));
  expect(await screen.findByRole('dialog', { name: '任务预览' })).toBeInTheDocument();
  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'settings', settingsSection: 'general' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '任务预览' })).not.toBeInTheDocument());

  await userEvent.click(screen.getByTestId('nav-workbench'));
  await userEvent.keyboard('{Meta>}\\{/Meta>}');
  await waitFor(() => expect(fake.recordCalls('setAppPreferences')).toContainEqual([{ todoPanelOpen: false }]));

  fake.setNextCallError('getWorkspace', { message: '同步异常' });
  act(() => fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('同步异常');
  await userEvent.click(screen.getByRole('button', { name: '关闭错误提示' }));
  expect(screen.queryByText('同步异常')).not.toBeInTheDocument();
});

test('首次加载任一快照失败后点击重试会重跑完整初始化恢复全部状态', async () => {
  const fake = new FakeGoalLeadBridge();
  fake.setNextCallError('getAgentState', { code: 'GOALLEAD_500', message: '初始化失败' });
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);

  expect(await screen.findByRole('alert')).toHaveTextContent('初始化失败');
  expect(useAppStore.getState().agentState).toBeNull();
  const agentCallsBeforeRetry = fake.recordCalls('getAgentState').length;

  await userEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(fake.recordCalls('getAgentState').length).toBeGreaterThan(agentCallsBeforeRetry));
  await waitFor(() => expect(useAppStore.getState().agentState).not.toBeNull());
  expect(screen.queryByText('初始化失败')).not.toBeInTheDocument();
});

test('切换顶层工作台与设置视图时保留未保存的模型设置草稿', async () => {
  const fake = new FakeGoalLeadBridge();
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);

  await userEvent.click(await screen.findByTestId('nav-settings'));
  await userEvent.click(await screen.findByRole('button', { name: /高级参数/ }));
  const timeoutInput = await screen.findByLabelText('超时（分钟）');
  await userEvent.clear(timeoutInput);
  await userEvent.type(timeoutInput, '9');
  expect(await screen.findByText('有未保存更改')).toBeInTheDocument();

  await userEvent.click(screen.getByTestId('nav-workbench'));
  await screen.findByTestId('create-task');
  await userEvent.click(screen.getByTestId('nav-settings'));

  expect(await screen.findByText('有未保存更改')).toBeInTheDocument();
  expect(screen.getByLabelText('超时（分钟）')).toHaveValue('9');
});
