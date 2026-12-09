import type { HomeTaskRef } from '../../storage/workspace-contract.ts';
import { TASK_STATUS_META } from '../components/ai-elements/task-status.ts';
import { Badge } from '../components/ui/badge.tsx';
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
    <div className="home-task-ref rounded-xl bg-[var(--bg-card)]/75 px-3 py-2.5" data-dispatch-id={item.dispatchId}>
      <div className="flex flex-col gap-1.5">
        {item.tasks.map(task => {
          const status = task.status === 'deleted'
            ? { label: '已删除', variant: 'idle' as const }
            : TASK_STATUS_META[task.status];
          const active = task.status === 'running' || task.status === 'queued';
          return (
            <div key={task.taskId} className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label={`打开任务 ${task.title}`}
                disabled={task.status === 'deleted'}
                onClick={() => { if (task.status !== 'deleted') onOpenTask(task.taskId); }}
                className="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-[12px] font-medium text-[var(--text-primary)] hover:underline"
              >
                {task.title}
              </button>
              <Badge variant={status.variant}>{status.label}</Badge>
              {active && (
                <>
                  {task.status === 'running' && (
                    <Button type="button" variant="ghost" size="xs" onClick={() => onPauseTask(task.taskId)}>暂停</Button>
                  )}
                  <Button type="button" variant="ghost" size="xs" onClick={() => onCancelTask(task.taskId)}>取消</Button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {item.canReassign && (
        <div className="mt-1.5 flex justify-end">
          <Button type="button" variant="secondary" size="xs" onClick={() => onReassignTask(item.dispatchId)}>
            改为新任务
          </Button>
        </div>
      )}
    </div>
  );
}
