import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { HomeTaskRefCard } from '../../src/renderer/workbench/HomeTaskRefCard.tsx';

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
