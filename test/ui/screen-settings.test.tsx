import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { SettingsView } from '../../src/renderer/settings/SettingsView.tsx';
import { ArtifactGallery } from '../../src/renderer/workbench/ArtifactGallery.tsx';
import { ExecutionTimeline } from '../../src/renderer/workbench/ExecutionTimeline.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

const at = '2026-01-01T00:00:00.000Z';
let uninstall: (() => void) | undefined;

afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  useAppStore.getState().resetForTest();
});

function mountScreenSettings(fake: FakeGoalLeadBridge) {
  uninstall = fake.installAsWindowGlobal();
  render(<SettingsView section="screen" onSelectSection={() => {}} />);
}

test('按需看屏读取真实留存设置与权限状态，不再显示即将推出', async () => {
  const fake = new FakeGoalLeadBridge();
  fake.screenSettings = { version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: true };
  fake.screenPermission = 'denied';
  mountScreenSettings(fake);

  expect(await screen.findByRole('checkbox', { name: '仅当轮内存发送、不落盘保存' })).toBeChecked();
  expect(screen.getByText('未授权')).toBeInTheDocument();
  expect(screen.queryByText('即将推出')).not.toBeInTheDocument();
  expect(screen.queryByText(/第二全局热键|热键呼出自动/)).not.toBeInTheDocument();
  expect(fake.recordCalls('getScreenSettings')).toHaveLength(1);
  expect(fake.recordCalls('getScreenPermission')).toHaveLength(1);
});

test('按需看屏开关保存独立设置', async () => {
  const fake = new FakeGoalLeadBridge();
  mountScreenSettings(fake);

  const toggle = await screen.findByRole('checkbox', { name: '仅当轮内存发送、不落盘保存' });
  expect(toggle).not.toBeChecked();
  await userEvent.click(toggle);

  await waitFor(() => expect(fake.recordCalls('setScreenSettings')).toEqual([[{ ephemeral: true }]]));
  expect(toggle).toBeChecked();
  expect(fake.screenSettings).toEqual({ version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: true });
});

test('按需看屏可刷新权限并打开系统设置', async () => {
  const fake = new FakeGoalLeadBridge();
  fake.screenPermission = 'denied';
  mountScreenSettings(fake);

  expect(await screen.findByText('未授权')).toBeInTheDocument();
  fake.screenPermission = 'granted';
  await userEvent.click(screen.getByRole('button', { name: '刷新状态' }));
  expect(await screen.findByText('已授权')).toBeInTheDocument();
  for (const [status, label] of [['restricted', '受系统限制'], ['not-determined', '待首次授权'], ['unknown', '未知']] as const) {
    fake.screenPermission = status;
    await userEvent.click(screen.getByRole('button', { name: '刷新状态' }));
    expect(await screen.findByText(label)).toBeInTheDocument();
  }

  await userEvent.click(screen.getByRole('button', { name: '打开系统设置' }));
  expect(fake.recordCalls('openScreenPermissionSettings')).toHaveLength(1);
});

test('ExecutionTimeline 区分已落盘屏幕附件与阅后即焚记录并可预览', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '看屏时间轴', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.events = [
    {
      id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'status', text: '已附带 1 张图片。', exitCode: null,
      screenAttachments: [{
        id: crypto.randomUUID(), source: 'screen', label: '光标所在屏幕', mimeType: 'image/png',
        path: 'screen-persisted.png', ephemeral: false,
      }],
    },
    {
      id: 2, agentId: task.primarySessionId, runId: null, at, kind: 'status', text: '已附带 1 张图片。', exitCode: null,
      screenAttachments: [{
        id: crypto.randomUUID(), source: 'paste', label: '粘贴图片', mimeType: 'image/png',
        path: null, ephemeral: true,
      }],
    },
  ];
  fake.screenshots.set('screen-persisted.png', 'data:image/png;base64,iVBORw0KGgo=');
  uninstall = fake.installAsWindowGlobal();
  render(<ExecutionTimeline detail={detail} runId={null} />);

  await userEvent.click(screen.getByText('已执行 2 步 · 含 1 张截图'));
  expect(screen.getByText('已仅当轮发送 1 张图片（未落盘）')).toBeInTheDocument();
  const preview = await screen.findByRole('button', { name: '预览截图' });
  expect(fake.recordCalls('getTaskScreenshot')).toEqual([[
    { taskId: task.id, sessionId: task.primarySessionId, eventId: 1, path: 'screen-persisted.png' },
  ]]);
  expect(screen.queryByText('截图不可用')).not.toBeInTheDocument();

  await userEvent.click(preview);
  expect(await screen.findByRole('dialog', { name: '截图预览' })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: '截图预览' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
});

test('ArtifactGallery 收录屏幕附件且跳过阅后即焚记录', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '看屏画廊', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.events = [
    {
      id: 3, agentId: task.primarySessionId, runId: null, at, kind: 'status', text: '已附带 2 张图片。', exitCode: null,
      screenAttachments: [
        {
          id: crypto.randomUUID(), source: 'window', label: '目标窗口', mimeType: 'image/png',
          path: 'screen-window.png', ephemeral: false,
        },
        {
          id: crypto.randomUUID(), source: 'drop', label: '拖入图片', mimeType: 'image/jpeg',
          path: null, ephemeral: true,
        },
      ],
    },
  ];
  fake.screenshots.set('screen-window.png', 'data:image/png;base64,iVBORw0KGgo=');
  uninstall = fake.installAsWindowGlobal();
  const view = render(<ArtifactGallery detail={detail} />);

  expect(await screen.findByRole('button', { name: '预览截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);
  expect(fake.recordCalls('getTaskScreenshot')[0]).toEqual([
    { taskId: task.id, sessionId: task.primarySessionId, eventId: 3, path: 'screen-window.png' },
  ]);

  const other = fake.seedTask({ title: '其他任务', status: 'succeeded' });
  const otherDetail = await fake.getTask({ taskId: other.id });
  view.rerender(<ArtifactGallery detail={otherDetail} />);
  view.rerender(<ArtifactGallery detail={detail} />);
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);
  await screen.findByRole('button', { name: '预览截图' });
});
