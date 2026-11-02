import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { z } from 'zod';
import { peerResultSchema } from './agent-contract.ts';
import type { PeerAction, PeerResult } from './agent-contract.ts';

export function createCoordinationTools(invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>) {
  const requestSchema = z.object({ definitionId: z.uuid(), message: z.string().trim().min(1).max(20000) }).strict();
  return [
    defineTool({
      name: 'list_agents', label: '查看可用 Agent',
      description: '查看宿主允许参与当前任务的可复用 Agent 配置。返回配置身份，不读取其他任务的会话。简单任务直接完成，不固定委派流水线。',
      parameters: Type.Object({}, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        signal?.throwIfAborted(); z.object({}).strict().parse(raw);
        const result = peerResultSchema.parse(await invoke({ kind: 'list' }, signal));
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: {} };
      },
    }),
    defineTool({
      name: 'request_agent', label: '请求 Agent 协助',
      description: '只在独立职责、上下文隔离、审阅或协调有明确收益时，向可用配置 ID 提交有界工作要求并等待结果。简单任务自己完成，不固定研究→审阅流水线。不选择项目、任务、模型、工具或文件路径。',
      parameters: Type.Object({ definitionId: Type.String({ format: 'uuid' }), message: Type.String({ minLength: 1, maxLength: 20000 }) }, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        signal?.throwIfAborted(); const input = requestSchema.parse(raw);
        const result = peerResultSchema.parse(await invoke({ kind: 'delegate', ...input }, signal));
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: {} };
      },
    }),
  ];
}
