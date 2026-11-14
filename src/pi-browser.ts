import { randomUUID } from 'node:crypto';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { AgentEvent } from './domain.ts';
import { browserExecutionSchema } from './worker-runtime.ts';
import type { BrowserWorker } from './worker-runtime.ts';

const toolInputSchema = browserExecutionSchema.omit({ executionId: true });
const outcomeText = { completed: '完成', failed: '失败', timed_out: '超时', cancelled: '已取消', unavailable: '不可用' };

export function createBrowserTool(worker: BrowserWorker, emit: (event: AgentEvent) => void) {
  return defineTool({
    name: 'browser_exec', label: '执行浏览器工作',
    description: '在独立本地 Chromium 中执行完整 Python。相同 session 保留浏览器状态但不保留 Python 变量；本地代码拥有当前 OS 用户权限。要在应用中登记截图，把 PNG/JPEG/WebP 保存到当前工作区，并用 print() 将 capture_screenshot() 返回的绝对路径独占一行输出到 stdout。completed 仅表示进程成功，不代表网页目标已独立验证。',
    parameters: Type.Object({
      session: Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' }),
      code: Type.String({ minLength: 1, maxLength: 50_000 }),
      timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 1_800_000 })),
    }, { additionalProperties: false }),
    execute: async (_id, raw, signal) => {
      signal?.throwIfAborted();
      const input = toolInputSchema.parse(raw);
      const id = randomUUID();
      const base = { executionId: id, workerId: worker.id, session: input.session };
      emit({ kind: 'status', text: `浏览器执行已开始 · ${input.session}`, exitCode: null,
        browser: { ...base, phase: 'started', outcome: null, screenshots: [], truncated: false } });
      const abort = () => { void worker.cancel(id); };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        signal?.throwIfAborted();
        const result = await worker.execute({ executionId: id, ...input });
        emit({ kind: result.outcome === 'completed' ? 'change' : result.outcome === 'cancelled' ? 'status' : 'error',
          text: `浏览器执行${outcomeText[result.outcome]} · ${input.session}`, exitCode: result.exitCode,
          browser: { ...base, phase: 'finished', outcome: result.outcome, screenshots: result.screenshots, truncated: result.truncated } });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: {} };
      } finally { signal?.removeEventListener('abort', abort); }
    },
  });
}
