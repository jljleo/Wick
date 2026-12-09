import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { HomeTaskRefCard } from '../../src/renderer/workbench/HomeTaskRefCard.tsx';

describe('HomeTaskRefCard', () => {
  test('S05-2：排队任务显示「排队中」并可取消，可续接记录提供「改为新任务」', () => {
    const onCancel = vi.fn();
    const onReassign = vi.fn();
    render(
      <HomeTaskRefCard
        item={{
          dispatchId: 'dispatch-1', eventId: 1, at: '2026-01-01T00:00:00.000Z', kind: 'continued',
          tasks: [{ taskId: 'task-1', title: '排队任务', status: 'queued', archived: false }],
          canReassign: true, targetTaskId: 'task-1', targetRunId: 'run-1',
        }}
        onOpenTask={() => {}}
        onPauseTask={() => {}}
        onCancelTask={onCancel}
        onReassignTask={onReassign}
      />,
    );
    expect(screen.getByText('排队中')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '改为新任务' }));
    expect(onCancel).toHaveBeenCalledWith('task-1');
    expect(onReassign).toHaveBeenCalledWith('dispatch-1');
  });
});
