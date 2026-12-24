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
    taskId: 'receipt', title: 'Codex 17 · 登录', summary: '核对结果',
    external: { canOpenNative:true, externalSessionId: 'session', turnId: 'turn', verification: {
      reportedItems: verified ? ['未改接口。访客登录失败，暂不可上线。\n\n**根因**为样式错误', '补查无记录'] : ['未改接口'],
      verifiedItems: verified ? ['命令记录（协议）· pwd · 退出码 0', '测试通过（协议）· npm test · 退出码 0'] : [], unverifiedGaps: ['移动端验证记录'],
      pendingNextTurnSupplements: ['不能改样式'], needsUserDecision: ['是否继续'], requirements: ['修复登录'],
      read: false, wickTokens: 0 as const, externalTokens: null, followupId: null,
    } } };
  fake.companionState.projection.groupedQueue.deliveries = [card];
  useAppStore.setState({ companionState: fake.companionState });
  render(<><IslandDeliveryCard card={card} /><PermanentChatView draft={{ text: '', target: null, todo: false }}
    operation={{ current: null }} setDraft={vi.fn()} unconfigured={false} onOpenSettings={vi.fn()} onSelectTask={vi.fn()} /></>);
  const island = within(screen.getByTestId('island-delivery-card'));
  const main = within(screen.getByRole('region', { name: '工作简报' }));
  expect(main.getByText('登录')).toBeVisible();
  expect(main.queryByText(/Codex 17/)).toBeNull();
  for (const view of [island, main]) {
    const report = view.getByText('完整报告');
    expect(report.closest('details')).not.toHaveAttribute('open');
    expect(view.getByText(/未改接口.*自报/)).toBeVisible();
    if (verified) expect(view.getByText(/暂不可上线/)).toBeVisible();
    expect(view.getByText(/未核实.*移动端/)).toBeVisible();
    expect(view.getByText(/下一轮/)).toBeVisible();
    expect(view.getByText(/待决定.*是否继续/)).toBeVisible();
    expect(view.queryByText(/命令记录|退出码/)).toBeNull();
    if (verified) expect(view.getByText('测试通过')).toBeVisible();
    else expect(view.queryByText('测试通过')).toBeNull();
    fireEvent.click(report);
    await view.findByText('不能改样式');
    if (verified) {
      const summary = view.getByText(/命令记录.*2 条/);
      expect(summary.closest('details')).not.toHaveAttribute('open');
      expect(view.getByText(/npm test · 退出码 0/)).not.toBeVisible();
      fireEvent.click(summary);
      expect(view.getByText(/pwd · 退出码 0/)).toBeVisible();
      expect(view.getByText(/npm test · 退出码 0/)).toBeVisible();
    } else expect(view.queryByText(/命令记录/)).toBeNull();
    expect(view.getByText('不能改样式')).toBeVisible();
    if (verified) {
      expect(view.getByText('根因')).toBeVisible();
      expect(view.getByText('补查无记录')).toBeVisible();
    }
    fireEvent.click(report);
    expect(ack).not.toHaveBeenCalled();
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
  expect(island.getByRole('button', { name: '已读' })).toBeEnabled();
  await act(async () => fireEvent.click(main.getByRole('button', { name: '标为已读' })));
  expect(ack).toHaveBeenCalledWith({ externalSessionId: 'session', turnId: 'turn' });
});
