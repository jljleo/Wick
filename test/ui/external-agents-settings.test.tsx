import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { SettingsView } from '../../src/renderer/settings/SettingsView.tsx';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

test('首次连接可取消，确认后可调整默认工具，撤销再连接无需重复确认', async () => {
  const fake = new FakeWickBridge();
  const uninstall = fake.installAsWindowGlobal();
  try {
    const user = userEvent.setup();
    render(<SettingsView section="external-agents" onSelectSection={() => {}} />);
    const toggle = await screen.findByRole('checkbox', { name: '连接 Codex' });
    await user.click(toggle);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/当轮原话.*现场.*看屏图像.*保存/);
    await user.keyboard('{Escape}');
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: '同意并连接' }));
    expect(await screen.findByText(/0.178.0.*已登录/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '将 Codex设为首选' }));
    expect(await screen.findByRole('button', { name: '将 Wick 内置设为首选' })).toBeEnabled();
    expect((await fake.externalAgentsGetState()).developerToolOrder).toEqual(['codex', 'wick']);
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  } finally { uninstall(); }
});

test('损坏设置不展示可写开关，修复后可刷新重试', async () => {
  const fake = new FakeWickBridge();
  fake.setNextCallError('externalAgentsGetState', { message: '开发工具设置读取失败，原文件已保留。' });
  const uninstall = fake.installAsWindowGlobal();
  try {
    render(<SettingsView section="external-agents" onSelectSection={() => {}} />);
    expect(await screen.findByText(/开发工具设置读取失败/)).toBeVisible();
    expect(screen.queryByRole('checkbox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '刷新状态' }));
    expect(await screen.findByRole('checkbox', { name: '连接 Codex' })).not.toBeChecked();
  } finally { uninstall(); }
});
