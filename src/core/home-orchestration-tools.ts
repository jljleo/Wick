import { Type } from 'typebox';
import { z } from 'zod';
import { dispatchKindSchema, externalActionInput, peerResultSchema } from './agent-contract.ts';
import type { PeerAction, PeerResult } from './agent-contract.ts';
import { hasRecurringField } from './proactivity-contract.ts';
import { UserError } from '../storage/domain.ts';
import type { CapabilityTool } from '../pi/pi-browser.ts';

const taskSchema = z.object({
  title: z.string().trim().min(1).max(160), prompt: z.string().trim().min(1).max(20000),
}).strict();
const dispatchInput = z.object({ taskKind: dispatchKindSchema, tasks: z.array(taskSchema).min(1).max(8) }).strict();
const continueInput = z.object({
  taskId: z.uuid(), prompt: z.string().trim().min(1).max(20000), summary: z.string().max(4000).optional(),
}).strict();
const listInput = z.object({
  limit: z.number().int().min(1).max(20).optional(), includeArchived: z.boolean().optional(),
}).strict();
const inspectInput = z.object({ taskId: z.uuid() }).strict();
const commitmentInput = z.object({
  action: z.enum(['create', 'cancel']),
  commitmentId: z.uuid().optional(),
  summary: z.string().trim().min(1).max(240).optional(),
  condition: z.string().trim().min(1).max(2000).optional(),
  entityRefs: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
  taskId: z.string().trim().min(1).max(80).nullable().optional(),
  checkAt: z.iso.datetime().optional(),
  expiresAt: z.iso.datetime().optional(),
}).strict();

function reply(result: PeerResult) {
  const validated = peerResultSchema.parse(result);
  // Session ownership is host evidence, never a model-supplied routing handle.
  const text = validated.kind === 'inspect_task'
    ? JSON.stringify(validated, (key, value) => key === 'sessionId' ? undefined : value)
    : JSON.stringify(validated);
  return { content: [{ type: 'text' as const, text }], details: {} };
}

// Home-only orchestration surface: creates and follows up Tasks without exposing browser control.
export function createHomeOrchestrationTools(
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): CapabilityTool[] {
  return [
    {
      name: 'dispatch_tasks', label: '派发后台任务',
      description: '只标明任务类别，执行者由宿主根据用户原话和设置决定。开发与非开发任务分开调用。Codex 按本轮用户原话整体交办一次，无项目线索时直接使用原生默认目录，有候选时由宿主处理确认。补充、查询和打开外部会话使用 list_tasks。向用户转述 notice，developer_route 表示尚未投递，不得自行改派。把已经明确的较大目标拆成 1–8 个相互独立的后台任务；每项写清目标、边界与交付标准。按 outcome 逐项说明交办结果，accepted 仅代表已交办，failed 未能启动，unknown 未确认且不要重发。',
      parameters: Type.Object({
        taskKind: Type.Union([Type.Literal('development'), Type.Literal('general')], { description: '开发和修复项目缺陷用 development，其他任务用 general。' }),
        tasks: Type.Array(Type.Object({
          title: Type.String({ minLength: 1, maxLength: 160 }),
          prompt: Type.String({ minLength: 1, maxLength: 20000 }),
        }, { additionalProperties: false }), { minItems: 1, maxItems: 8 }),
      }, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        signal?.throwIfAborted();
        const input = dispatchInput.parse(raw);
        return reply(await invoke({ kind: 'dispatch_tasks', ...input }, signal));
      },
    },
    {
      name: 'continue_task', label: '续接后台任务',
      description: '在已有后台任务上继续对话或补充要求，不新建任务。按 outcome 判断是否已续接，unknown 时不要重发。',
      parameters: Type.Object({
        taskId: Type.String({ format: 'uuid' }),
        prompt: Type.String({ minLength: 1, maxLength: 20000 }),
        summary: Type.Optional(Type.String({ maxLength: 4000 })),
      }, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        signal?.throwIfAborted();
        const input = continueInput.parse(raw);
        return reply(await invoke({ kind: 'continue_task', ...input }, signal));
      },
    },
    {
      name: 'list_tasks', label: '查看后台任务或操作 Codex 会话',
      description: '默认只读查看内部后台任务、最新结论与历史产物数量。外部会话单独传 externalAction，status 查询跟进中的会话，仅用户明确继续原任务时用 supplement 追加本轮原话与现场，修复眼前的新问题用 dispatch_tasks，open 仅在任务结束并释放后应用户要求打开原生会话。可指定 externalSessionId，指代不清先澄清，禁止猜测最近会话。转述 notice，未确认不要重发。',
      parameters: Type.Object({
        externalAction: Type.Optional(Type.Union([Type.Literal('status'), Type.Literal('supplement'), Type.Literal('open')])),
        externalSessionId: Type.Optional(Type.String({ format: 'uuid' })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
        includeArchived: Type.Optional(Type.Boolean()),
      }, {
        additionalProperties: false,
        if: { required: ['externalAction'] },
        then: { properties: { limit: false, includeArchived: false } },
        else: { properties: { externalSessionId: false } },
      }),
      execute: async (_id, raw, signal) => {
        signal?.throwIfAborted();
        if (typeof raw === 'object' && raw && 'externalAction' in raw) {
          return reply(await invoke({ kind: 'external_session', ...externalActionInput.parse(raw) }, signal));
        }
        return reply(await invoke({ kind: 'list_tasks', ...listInput.parse(raw) }, signal));
      },
    },
    {
      name: 'inspect_task', label: '查看任务详情',
      description: '只读最新轮结论、待处理原因和 runEvidence。hasFileWrites 为 false 时说明未找到本轮写入记录。顶层 artifacts 和 artifactCount 是近期历史，不能证明本轮更新或当前文件内容。',
      parameters: Type.Object({
        taskId: Type.String({ format: 'uuid' }),
      }, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        signal?.throwIfAborted();
        return reply(await invoke({ kind: 'inspect_task', ...inspectInput.parse(raw) }, signal));
      },
    },
    {
      name: 'manage_commitment', label: '管理一次性守约',
      description: '登记或取消一次性守约（到点只读复查一次并汇报），仅支持一次性检查；周期性、cron 或每日重复的日程会被拒绝。创建时写清 summary、condition、checkAt 与 expiresAt。',
      parameters: Type.Object({
        action: Type.Union([Type.Literal('create'), Type.Literal('cancel')]),
        commitmentId: Type.Optional(Type.String({ format: 'uuid' })),
        summary: Type.Optional(Type.String({ minLength: 1, maxLength: 240 })),
        condition: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
        entityRefs: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 8 })),
        taskId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 80 }), Type.Null()])),
        checkAt: Type.Optional(Type.String({ format: 'date-time' })),
        expiresAt: Type.Optional(Type.String({ format: 'date-time' })),
      }, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        signal?.throwIfAborted();
        if (hasRecurringField(raw)) {
          throw new UserError('目前只支持一次性守约，暂不支持周期性或 cron 日程。', 400);
        }
        const input = commitmentInput.parse(raw);
        return reply(await invoke({ kind: 'manage_commitment', ...input }, signal));
      },
    },
  ];
}
