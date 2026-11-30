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
