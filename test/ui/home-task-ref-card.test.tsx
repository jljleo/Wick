import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { HomeTaskRefCard, ExternalReceiptCard } from '../../src/renderer/workbench/HomeTaskRefCard.tsx';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

describe('HomeTaskRefCard', () => {
  test('S05-2：运行中任务显示「执行中」并可暂停或取消，可续接记录提供「改为新任务」', () => {
    const onPause = vi.fn();
    const onCancel = vi.fn();
    const onReassign = vi.fn();
    render(
      <HomeTaskRefCard
        item={{
          dispatchId: 'dispatch-1', eventId: 1, at: '2026-01-01T00:00:00.000Z', kind: 'continued',
          tasks: [{ taskId: 'task-1', title: '运行任务', status: 'running', archived: false, outcome: 'failed' }],
          canReassign: true, targetTaskId: 'task-1', targetRunId: 'run-1',
        }}
        onOpenTask={() => {}}
        onPauseTask={onPause}
        onCancelTask={onCancel}
        onReassignTask={onReassign}
      />,
    );
    expect(screen.getByText('当时未能启动')).toBeTruthy();
    expect(screen.getByText('执行中')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '改为新任务' }));
    expect(onPause).toHaveBeenCalledWith('task-1');
    expect(onCancel).toHaveBeenCalledWith('task-1');
    expect(onReassign).toHaveBeenCalledWith('dispatch-1');
  });

  test('已删除任务显示独立徽标且不可打开', () => {
    render(
      <HomeTaskRefCard
        item={{
          dispatchId: 'dispatch-2', eventId: 2, at: '2026-01-01T00:00:00.000Z', kind: 'spawned',
          tasks: [{ taskId: 'task-2', title: '已清理任务', status: 'deleted', archived: false }],
          canReassign: false,
        }}
        onOpenTask={() => { throw new Error('不应打开已删除任务'); }}
        onPauseTask={() => {}}
        onCancelTask={() => {}}
        onReassignTask={() => {}}
      />,
    );
    expect(screen.getByText('交办未确认')).toBeTruthy();
    expect(screen.getByText('已删除')).toBeTruthy();
    expect(screen.getByRole('button', { name: '打开任务 已清理任务' })).toBeDisabled();
  });
});

test('外部回执区分本轮与排队，终端受阻可复制，停止跟进不取消', async () => {
  const fake = new FakeWickBridge();
  const uninstall = fake.installAsWindowGlobal();
  const writeText = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const command = "cd -- '/tmp/project' && codex resume thread";
  const session = { externalSessionId: 'session', title: '加载失败', lastKnownStatus: 'running', followState: 'following' } as const;
  const stop = vi.spyOn(fake,'externalSessionsSetFollow');
  vi.spyOn(fake,'externalSessionsOpenNative').mockResolvedValue({
    target: 'manual_command', command, projectPath: '/tmp/project', externalThreadId: 'thread', message: '终端被拒绝',
  });
  try {
    const { rerender } = render(<ExternalReceiptCard session={session} receipt={{ deliveryMode: 'appended_current_turn', receiptState: 'running' }} />);
    expect(screen.getByText('本轮已收到')).toBeVisible();
    rerender(<ExternalReceiptCard session={session} receipt={{ deliveryMode: 'queued_next_turn', receiptState: 'queued' }} />);
    expect(screen.getByText('已排入下一轮，当前执行仍可能继续')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '打开原会话' }));
    fireEvent.click(await screen.findByRole('button', { name: '复制恢复命令' }));
    expect(writeText).toHaveBeenCalledWith(command);
    await screen.findByText('已复制');
    fireEvent.click(screen.getByRole('button', { name: '停止跟进' }));
    expect(stop).toHaveBeenCalledWith({ externalSessionId: 'session', followState: 'stopped' });
  } finally { vi.unstubAllGlobals(); uninstall(); }
});
