import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { IslandDeliveryCard } from '../../src/renderer/companion/IslandDeliveryCard.tsx';
import { PermanentChatView } from '../../src/renderer/workbench/PermanentChatView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: () => void;
afterEach(() => { uninstall(); useAppStore.getState().resetForTest(); });

test.each([true, false])('双窗按证据分层，按轮确认和打开原会话，已核实 %s', async verified => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  const ack = vi.spyOn(fake, 'externalSessionsAck');
  const open = vi.spyOn(fake, 'externalSessionsOpenNative');
  const card = { kind: 'delivery' as const, status: 'succeeded' as const, reviewRequired: false,
    taskId: 'receipt', title: 'Codex · 登录', summary: '核对结果',
    external: { canOpenNative:true, externalSessionId: 'session', turnId: 'turn', verification: {
      reportedItems: ['未改接口'], verifiedItems: verified ? ['测试通过（协议）'] : [], unverifiedGaps: ['移动端验证记录'],
      pendingNextTurnSupplements: ['不能改样式'], needsUserDecision: ['是否继续'], requirements: ['修复登录'],
      read: false, wickTokens: 0 as const, externalTokens: null, followupId: null,
    } } };
  fake.companionState.projection.groupedQueue.deliveries = [card];
  useAppStore.setState({ companionState: fake.companionState });
  render(<><IslandDeliveryCard card={card} /><PermanentChatView draft={{ text: '', target: null, todo: false }}
    operation={{ current: null }} setDraft={vi.fn()} unconfigured={false} onOpenSettings={vi.fn()} onSelectTask={vi.fn()} /></>);
  const island = within(screen.getByTestId('island-delivery-card'));
  const main = within(screen.getByRole('region', { name: '工作简报' }));
  for (const view of [island, main]) {
    expect(view.getByText(/Codex 自报.*未改接口/)).toBeTruthy();
    expect(!!view.queryByText(/我核对了.*测试通过/)).toBe(verified);
    expect(view.getByText(/未核实.*移动端验证记录/)).toBeTruthy();
    expect(view.getByText(/尚未在本轮生效.*不能改样式/)).toBeTruthy();
    expect(view.getByText(/待决定.*是否继续/)).toBeTruthy();
    await act(async () => fireEvent.click(view.getByRole('button', { name: '打开原会话' })));
    expect(open).toHaveBeenCalledWith({ externalSessionId: 'session' });
    expect(ack).toHaveBeenCalledWith({ externalSessionId: 'session', turnId: 'turn' });
    ack.mockClear();
  }
  open.mockResolvedValue({target:'manual_command',command:'codex resume thread',message:'终端被拒绝',projectPath:'/demo',externalThreadId:'thread'});
  for (const view of [island,main]) {
    await act(async () => fireEvent.click(view.getByRole('button', { name: '打开原会话' })));
    expect(view.getByText('终端被拒绝')).toBeTruthy();
    expect(view.getByRole('button', { name:'复制恢复命令' })).toBeTruthy();
  }
  expect(ack).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(main.getByRole('button', { name: '已读' })));
  expect(ack).toHaveBeenCalledWith({ externalSessionId: 'session', turnId: 'turn' });
});
