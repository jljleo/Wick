import { z } from 'zod';

export const workerId = z.uuid().brand<'WorkerId'>();
export const executionId = z.uuid().brand<'ExecutionId'>();
export const browserExecutionSchema = z.object({
  executionId,
  code: z.string().min(1).max(50_000),
  session: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
  timeoutMs: z.number().int().min(1000).max(1_800_000).default(300_000),
}).strict();
export type BrowserExecution = z.infer<typeof browserExecutionSchema>;
export type BrowserExecutionResult = {
  outcome: 'completed' | 'failed' | 'timed_out' | 'cancelled' | 'unavailable';
  exitCode: number | null;
  stdout: string;
  stderr: string;
  screenshots: string[];
  truncated: boolean;
  message: string | null;
};
export type WorkerExecutionResult = BrowserExecutionResult & { executionId: BrowserExecution['executionId'] };
export type BrowserExecutor = ((request: BrowserExecution, signal: AbortSignal) => Promise<BrowserExecutionResult>) & { close?: () => Promise<void> };
type ActiveExecution = { executionId: string; controller: AbortController; done?: Promise<WorkerExecutionResult> };

export type BrowserWorker = ReturnType<typeof createBrowserWorker>;

export function createBrowserWorker(input: { id: string; executor: BrowserExecutor }) {
  const id = workerId.parse(input.id);
  let closed = false;
  let active: ActiveExecution | undefined;

  function unavailable(executionIdValue: BrowserExecution['executionId'], message: string): WorkerExecutionResult {
    return { executionId: executionIdValue, outcome: 'unavailable', exitCode: null,
      stdout: '', stderr: '', screenshots: [], truncated: false, message };
  }

  function execute(raw: unknown): Promise<WorkerExecutionResult> {
    const request = browserExecutionSchema.parse(raw);
    if (closed) return Promise.resolve(unavailable(request.executionId, 'Worker 已关闭。'));
    if (active) return Promise.resolve(unavailable(request.executionId, 'Worker 正在执行另一项任务。'));
    const controller = new AbortController();
    const current: ActiveExecution = { executionId: request.executionId, controller };
    active = current;
    current.done = (async () => {
      try {
        const result = await input.executor(request, controller.signal);
        return { executionId: request.executionId, ...result };
      } catch (error) {
        if (controller.signal.aborted) return { executionId: request.executionId, outcome: 'cancelled', exitCode: null,
          stdout: '', stderr: '', screenshots: [], truncated: false, message: null };
        return unavailable(request.executionId, error instanceof Error ? error.message : 'Worker 执行环境不可用。');
      } finally {
        if (active === current) active = undefined;
      }
    })();
    return current.done;
  }

  return {
    id,
    execute,
    async cancel(raw: unknown) {
      const target = executionId.parse(raw);
      if (active?.executionId === target) active.controller.abort();
    },
    async close() {
      closed = true;
      if (active) {
        active.controller.abort();
        await active.done;
      }
      await input.executor.close?.();
    },
  };
}
