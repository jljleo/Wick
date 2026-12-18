import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { IslandApprovalCard } from '../../src/renderer/companion/IslandApprovalCard.tsx';
import { PermanentChatView } from '../../src/renderer/workbench/PermanentChatView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: () => void;
afterEach(() => {
  uninstall();
  useAppStore.getState().resetForTest();
});

function mount(external: 'open' | 'approval') {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  const card = { kind: 'approval' as const, external, taskId: 'external-id', interventionKey: 'key',
    title: 'Codex · 检查', summary: external === 'open' ? 'Codex 正在等待确认' : 'npm test' };
  const state = fake.companionState;
  state.projection.groupedQueue.approvals = [card];
  state.projection.focusCard = card;
  useAppStore.setState({ companionState: structuredClone(state) });
  render(<><IslandApprovalCard /><PermanentChatView draft={{ text: '', target: null, todo: false }}
    operation={{ current: null }} setDraft={vi.fn()} unconfigured={false} onOpenSettings={vi.fn()} onSelectTask={vi.fn()} /></>);
  return { fake, card, state };
}

test('双窗展示同一审批，新到卡不替换焦点，决断绑定原键', async () => {
  const { fake, card, state } = mount('approval');
  const decide = vi.spyOn(fake, 'externalSessionsRespondApproval');
  expect(screen.getAllByText('Codex · 检查')).toHaveLength(2);
  state.projection.groupedQueue.approvals.unshift({ ...card, interventionKey: 'new', summary: 'other' });
  act(() => useAppStore.setState({ companionState: structuredClone(state) }));
  const island = within(screen.getByTestId('island-approval-card'));
  expect(island.getByText('npm test')).toBeTruthy();
  await act(async () => fireEvent.click(island.getByRole('button', { name: '批准本次' })));
  expect(decide).toHaveBeenCalledWith({ interventionKey: 'key', approved: true });
  const brief = within(screen.getByRole('region', { name: '工作简报' }));
  await act(async () => fireEvent.click(brief.getAllByRole('button', { name: '拒绝' })[0]!));
  expect(decide).toHaveBeenCalledWith({ interventionKey: 'new', approved: false });
});

test('不可代理时双窗仅引导打开原会话', async () => {
  const { fake } = mount('open');
  const open = vi.spyOn(fake, 'externalSessionsOpenNative');
  expect(screen.getAllByText('Codex 正在等待确认')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /批准|拒绝/ })).toBeNull();
  const buttons = screen.getAllByRole('button', { name: '打开原会话' });
  expect(buttons).toHaveLength(2);
  await act(async () => fireEvent.click(buttons[0]!));
  expect(open).toHaveBeenCalledWith({ externalSessionId: 'external-id' });
});

test('外部打开失败双窗提供同样的复制恢复命令提示', async () => {
  const { fake } = mount('open');
  vi.spyOn(fake, 'externalSessionsOpenNative').mockResolvedValue({
    target: 'manual_command', command: 'codex resume thread', message: '终端被拒绝', projectPath: '/demo', externalThreadId: 'thread',
  });
  for (const button of screen.getAllByRole('button', { name: '打开原会话' })) {
    await act(async () => fireEvent.click(button));
  }
  expect(screen.getAllByText('终端被拒绝')).toHaveLength(2);
  expect(screen.getAllByRole('button', { name: '复制恢复命令' })).toHaveLength(2);
});
