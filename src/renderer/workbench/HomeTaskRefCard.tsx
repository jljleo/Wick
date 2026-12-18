import type { HomeTaskRef } from '../../storage/workspace-contract.ts';
import { TASK_STATUS_META } from '../components/ai-elements/task-status.ts';
import { ArrowRight } from 'reicon-react';
import { Button } from '../components/ui/button.tsx';

export type HomeTaskRefCardProps = {
  item: HomeTaskRef;
  onOpenTask: (taskId: string) => void;
  onPauseTask: (taskId: string) => void;
  onCancelTask: (taskId: string) => void;
  onReassignTask: (dispatchId: string) => void;
};

/** Persisted Home ↔ Task card shared by the workbench and the island drawer. */
export function HomeTaskRefCard({ item, onOpenTask, onPauseTask, onCancelTask, onReassignTask }: HomeTaskRefCardProps) {
  return (
    <div className="home-task-ref flex min-w-0 flex-wrap items-center gap-2 border-l-2 border-[var(--accent-solid)]/60 pl-4 py-1" data-dispatch-id={item.dispatchId}>
      <div className="flex min-w-0 flex-1 basis-52 flex-col gap-2">
        {item.tasks.map(task => {
          const status = task.status === 'deleted'
            ? { label: '已删除', variant: 'idle' as const }
            : TASK_STATUS_META[task.status];
          const active = task.status === 'running';
          return (
            <div key={task.taskId} className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label={`打开任务 ${task.title}`}
                disabled={task.status === 'deleted'}
                onClick={() => { if (task.status !== 'deleted') onOpenTask(task.taskId); }}
                className="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-[14px] font-medium text-[var(--text-primary)] hover:underline"
              >
                {task.title}
              </button>
              {task.outcome !== 'accepted' && (
                <span className="text-[12px] text-[var(--text-secondary)]">
                  {task.outcome === 'failed' ? '当时未能启动' : '交办未确认'}
                </span>
              )}
              <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">{status.label}</span>
              {active && (
                <>
                  <Button type="button" variant="ghost" size="xs" onClick={() => onPauseTask(task.taskId)}>暂停</Button>
                  <Button type="button" variant="ghost" size="xs" onClick={() => onCancelTask(task.taskId)}>取消</Button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {item.canReassign && (
        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="xs" onClick={() => onReassignTask(item.dispatchId)}>
            改为新任务 <ArrowRight size={14} aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
