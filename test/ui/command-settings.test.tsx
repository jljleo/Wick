import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { SettingsView } from '../../src/renderer/settings/SettingsView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  unsubscribe?.(); uninstall?.();
  unsubscribe = undefined; uninstall = undefined;
  useAppStore.getState().resetForTest();
});

async function mount(fake: FakeWickBridge) {
  unsubscribe = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<SettingsView section="commands-skills-mcp" onSelectSection={() => {}} />);
}

test('命令权限区块展示总开关、Seatbelt 状态与安全边界，切换即时持久化', async () => {
  const fake = new FakeWickBridge();
  await mount(fake);

  expect(screen.getByRole('heading', { name: '命令、技能与 MCP' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '命令权限' })).toBeInTheDocument();
  expect(await screen.findByText('Seatbelt 已启用')).toBeInTheDocument();
  expect(screen.getByText(/macOS Seatbelt 内核沙箱已启用/)).toBeInTheDocument();
  const safetyDetails = screen.getByText('查看命令安全边界').closest('details') as HTMLDetailsElement;
  expect(safetyDetails.open).toBe(false);
  await userEvent.click(screen.getByText('查看命令安全边界'));
  expect(safetyDetails.open).toBe(true);
  expect(screen.getByText('安全读取')).toBeInTheDocument();
  expect(screen.getByText('执行前确认')).toBeInTheDocument();
  expect(screen.getByText('始终禁止')).toBeInTheDocument();
  expect(screen.getByText(/直接 rm\/rmdir 删除/)).toBeInTheDocument();
  expect(screen.queryByText('即将推出')).not.toBeInTheDocument();

  const master = await screen.findByRole('checkbox', { name: '受控命令总开关' });
  expect(master).toBeChecked();
  await userEvent.click(master);
  expect(fake.recordCalls('setCommandsEnabled')).toEqual([[{ enabled: false }]]);
  expect(master).not.toBeChecked();
});

test('无 OS 沙箱时明确展示降级徽标与无内核隔离说明', async () => {
  const fake = new FakeWickBridge();
  fake.localCapabilities.commandSandbox = {
    available: false, platform: 'linux', reason: '仅 macOS 提供 Seatbelt 内核沙箱',
  };
  await mount(fake);

  expect(await screen.findByText('沙箱降级')).toBeInTheDocument();
  expect(screen.getByText(/当前没有可用的 OS 沙箱（仅 macOS 提供 Seatbelt 内核沙箱）/)).toBeInTheDocument();
  expect(screen.getByText(/绝不会静默降级/)).toBeInTheDocument();
});

test('持久化失败时显示错误并保留原开关状态', async () => {
  const fake = new FakeWickBridge();
  await mount(fake);
  fake.setNextCallError('setCommandsEnabled', {
    code: 'WICK_500', message: '本地能力设置读取失败，原文件已保留。',
  });
  const master = await screen.findByRole('checkbox', { name: '受控命令总开关' });
  await userEvent.click(master);
  expect(await screen.findByRole('alert')).toHaveTextContent('本地能力设置读取失败，原文件已保留。');
  expect(master).toBeChecked();
});
