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
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<SettingsView section="local-files" onSelectSection={() => {}} />);
}

test('本地文件与授权设置页展示受管产物目录、长期授权与安全边界', async () => {
  const fake = new FakeWickBridge();
  fake.localCapabilities = {
    artifactRoot: '/Users/test/walla/artifacts',
    folderGrants: [
      { id: '11111111-1111-4111-8111-111111111111', path: '/Users/test/Projects/demo', addedAt: '2026-01-02T00:00:00.000Z' },
    ],
    commandsEnabled: true,
    externalSkillDirs: [],
    commandSandbox: { available: true, platform: 'darwin' },
  };
  await mount(fake);

  expect(screen.getByRole('heading', { name: '本地文件与授权' })).toBeInTheDocument();
  expect(screen.queryByText('即将推出')).not.toBeInTheDocument();
  expect(await screen.findByText('/Users/test/walla/artifacts')).toBeInTheDocument();
  expect(await screen.findByText('/Users/test/Projects/demo')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '长期文件夹授权' })).toBeInTheDocument();
  await userEvent.click(screen.getByText('查看文件安全边界'));
  expect(screen.getByText(/系统根目录、用户主目录/)).toBeInTheDocument();
  expect(screen.getAllByText(/移入系统废纸篓/).length).toBeGreaterThan(0);

  await userEvent.click(screen.getByRole('button', { name: '在访达中显示 /Users/test/Projects/demo' }));
  expect(fake.recordCalls('revealLocalPath')).toEqual([[
    { path: '/Users/test/Projects/demo' },
  ]]);

  await userEvent.click(screen.getByRole('button', { name: '在访达中显示' }));
  expect(fake.recordCalls('revealLocalPath').at(-1)).toEqual([{ path: '/Users/test/walla/artifacts' }]);
});

test('添加与撤销长期 Folder Grant 均经 IPC 并即时刷新列表', async () => {
  const fake = new FakeWickBridge();
  fake.pickedFolderGrantPath = '/Users/test/Projects/new-folder';
  await mount(fake);

  expect(screen.getByText(/尚未授权任何文件夹/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '添加文件夹' }));
  expect(fake.recordCalls('addFolderGrant')).toEqual([[{}]]);
  expect(await screen.findByText('/Users/test/Projects/new-folder')).toBeInTheDocument();
  expect(await screen.findByText('已添加长期文件夹授权。')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '撤销 /Users/test/Projects/new-folder' }));
  expect(fake.recordCalls('revokeFolderGrant')).toHaveLength(1);
  expect(await screen.findByText(/尚未授权任何文件夹/)).toBeInTheDocument();
  expect(await screen.findByText('已撤销该文件夹授权。')).toBeInTheDocument();
});

test('授权过宽目录或取消选择时给出清晰反馈', async () => {
  const fake = new FakeWickBridge();
  fake.pickedFolderGrantPath = null;
  await mount(fake);

  await userEvent.click(screen.getByRole('button', { name: '添加文件夹' }));
  expect(await screen.findByText('未添加新的文件夹授权。')).toBeInTheDocument();

  fake.setNextCallError('addFolderGrant', {
    code: 'WICK_400', message: '该目录范围过大，不能授权为本地文件根目录。',
  });
  await userEvent.click(screen.getByRole('button', { name: '添加文件夹' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('该目录范围过大，不能授权为本地文件根目录。');
});
