import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { App } from '../../src/renderer/App.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';
let uninstall: (() => void) | undefined;
afterEach(() => { uninstall?.(); useAppStore.getState().resetForTest(); window.history.replaceState({}, '', '/'); });
test('伴侣窗口无主窗口导航', async () => {
  const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal(); window.history.replaceState({}, '', '/?window=companion');
  render(<App />); expect(await screen.findByTestId('companion-root')).toBeInTheDocument(); expect(screen.queryByTestId('nav-workbench')).not.toBeInTheDocument();
});
test('主窗口导航、主题和任务选择跨设置切换保留', async () => {
  const fake = new FakeWickBridge(); const task = fake.seedTask({ title: '已有任务' }); uninstall = fake.installAsWindowGlobal(); window.history.replaceState({}, '', '/?window=main');
  render(<App />); expect(screen.getByRole('heading', { name: 'Wick' })).toBeInTheDocument(); await screen.findByRole('button', { name: /已有任务/ });
  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'workbench', taskId: task.id }));
  expect(await screen.findByLabelText('任务标题')).toHaveValue('已有任务');
  await userEvent.click(screen.getByTestId('nav-settings')); expect(await screen.findByText('模型与用量', { selector: 'h1' })).toBeInTheDocument();
  await userEvent.click(screen.getByTestId('nav-workbench')); expect(screen.getByLabelText('任务标题')).toHaveValue('已有任务');
  await userEvent.click(screen.getByRole('button', { name: '切换浅色主题' })); await waitFor(() => expect(fake.recordCalls('setAppPreferences')[0]).toEqual([{ theme: 'light' }]));
  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'settings', settingsSection: 'browser' }));
  expect(await screen.findByRole('heading', { name: '日常浏览器' })).toBeInTheDocument();
});

test('顶栏仅保留主题与侧栏切换，不再展示浏览器状态或默认模型', async () => {
  const fake = new FakeWickBridge();
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);

  await screen.findByTestId('nav-workbench');
  expect(screen.getByRole('heading', { name: 'Wick' }).querySelector('.wick-mark')).toHaveAttribute('aria-hidden', 'true');
  expect(screen.queryByRole('button', { name: /默认模型/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '唤出投喂口' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '切换浅色主题' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '切换任务面板' })).toBeInTheDocument();

  expect(screen.queryByRole('button', { name: /浏览器 0/ })).not.toBeInTheDocument();
});

test('顶部错误条可关闭或自动清除，快捷键切换任务面板并持久化，导航自动收起预览', async () => {
  const fake = new FakeWickBridge();
  fake.seedTask({ title: '预览任务', action: '摘要' });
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
  const fake = new FakeWickBridge();
  fake.setNextCallError('getAgentState', { code: 'WICK_500', message: '初始化失败' });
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

test('切换顶层工作台与设置视图时保留自动保存的模型限制', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);

  await userEvent.click(await screen.findByTestId('nav-settings'));
  await userEvent.click(await screen.findByText('运行限制（高级）'));
  const timeoutInput = await screen.findByLabelText('单轮超时（分钟）');
  await userEvent.clear(timeoutInput);
  await userEvent.type(timeoutInput, '9');
  fireEvent.blur(timeoutInput);
  await waitFor(() => expect(fake.recordCalls('selectModel').at(-1)?.[0]).toMatchObject({ timeoutMinutes: 9 }));

  await userEvent.click(screen.getByTestId('nav-workbench'));
  expect(await screen.findByLabelText('Wick 消息')).toBeVisible();
  expect(screen.queryByRole('button', { name: /新建任务/ })).toBeNull();
  await userEvent.click(screen.getByTestId('nav-settings'));

  expect(screen.queryByText('有未保存更改')).not.toBeInTheDocument();
  expect(screen.getByLabelText('单轮超时（分钟）')).toHaveValue('9');
});

test('workbench 导航按显式意图选择或保留任务，resetTask 回到专属对话', async () => {
  const fake = new FakeWickBridge();
  fake.seedTask({ title: '第一个任务' });
  const second = fake.seedTask({ title: '第二个任务' });
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /第一个任务/ }));
  expect(screen.getByLabelText('任务标题')).toHaveValue('第一个任务');

  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'workbench' }));
  await waitFor(() => expect(screen.getByLabelText('任务标题')).toHaveValue('第一个任务'));

  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'workbench', taskId: second.id }));
  await waitFor(() => expect(screen.getByLabelText('任务标题')).toHaveValue('第二个任务'));

  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'workbench', resetTask: true }));
  expect(await screen.findByLabelText('Wick 消息')).toBeVisible();
  expect(screen.queryByRole('button', { name: /新建任务/ })).toBeNull();
  expect(screen.queryByLabelText('任务标题')).not.toBeInTheDocument();
});

test('无关的 workbench 导航不会丢弃未保存的任务预览', async () => {
  const fake = new FakeWickBridge();
  fake.seedTask({ title: '预览任务', action: '摘要' });
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /预览任务/ }));
  await userEvent.click(await screen.findByRole('button', { name: '直接预览' }));
  expect(await screen.findByRole('dialog', { name: '任务预览' })).toBeInTheDocument();

  act(() => fake.emitCompanionEvent({ kind: 'navigate', view: 'workbench' }));
  await waitFor(() => expect(screen.getByRole('dialog', { name: '任务预览' })).toBeInTheDocument());
});

test('主窗点击非语音按钮区域时立即收起语音错误，不影响语音按钮触发和正常聆听', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);
  const mic = await screen.findByRole('button', { name: '语音输入' });

  await act(async () => {
    (fake as unknown as {
      patchVoiceState(next: Partial<import('../../src/voice/voice-contract.ts').VoiceStateSnapshot>): void;
    }).patchVoiceState({
      phase: 'error',
      error: {
        code: 'native_speech_requires_packaged_app',
        message: '开发模式无法请求系统语音识别，请下载本地模型或运行打包版',
        action: 'open_voice_settings',
      },
    });
  });

  // 点击语音触发按钮本身不得先被全局 pointerdown 拦截成 cancel。
  fireEvent.pointerDown(mic);
  expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(0);

  // 点击主窗其它位置立即消退语音错误。
  fireEvent.pointerDown(screen.getByRole('heading', { name: 'Wick' }));
  await waitFor(() => expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1));

  // 正常聆听态点击主窗不得打断采集。
  await act(async () => {
    (fake as unknown as {
      patchVoiceState(next: Partial<import('../../src/voice/voice-contract.ts').VoiceStateSnapshot>): void;
    }).patchVoiceState({ phase: 'listening', error: null });
  });
  fireEvent.pointerDown(screen.getByRole('heading', { name: 'Wick' }));
  expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(1);
});

test('工作台冻结红线：系统权限未授权时主窗口不渲染权限提醒横幅或卡片', async () => {
  const fake = new FakeWickBridge();
  fake.desktopPermissions = { accessibility: 'denied', screenRecording: 'denied' };
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);

  await screen.findByTestId('nav-workbench');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByText(/开启辅助功能/)).not.toBeInTheDocument();
  expect(screen.queryByText(/开启录屏权限/)).not.toBeInTheDocument();
});

test('工作台普通点击保留未复制的听写，不能重新开麦覆盖', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  window.history.replaceState({}, '', '/?window=main');
  render(<App />);
  const mic = await screen.findByRole('button', { name: '语音输入' });
  await act(async () => {
    (fake as unknown as { patchVoiceState(next: Partial<import('../../src/voice/voice-contract.ts').VoiceStateSnapshot>): void })
      .patchVoiceState({ phase: 'error', error: { code: 'dictation_unconfirmed', message: '未回填' },
        dictation: { appName: '文稿', uninsertedText: '尚未回填' } });
  });
  expect(mic).toBeDisabled();
  fireEvent.pointerDown(screen.getByRole('heading', { name: 'Wick' }));
  expect(fake.recordCalls('cancelVoiceCapture')).toHaveLength(0);
});
