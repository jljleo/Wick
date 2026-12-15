import { Type } from 'typebox';
import { z } from 'zod';
import { peerResultSchema } from '../core/agent-contract.ts';
import type { PeerAction, PeerResult } from '../core/agent-contract.ts';
import { UserError } from '../storage/domain.ts';
import { desktopToolInputSchema, type DesktopToolName } from '../desktop/desktop-contract.ts';
import type { CapabilityToolkit } from './pi-browser.ts';
import { DESKTOP_TOOL_IDS } from '../storage/workspace-contract.ts';

export { DESKTOP_TOOL_IDS };

/** Static routing guidance: fetch first, then the connected browser, then L2.5, then L3. */
export const DESKTOP_PROMPT = `桌面工具（仅 Home 前台）：按 web_fetch > 已连接的 Chrome 扩展标签页 > L2.5（desktop_observe/desktop_open/desktop_ax_action）> L3（desktop_click/desktop_type/desktop_scroll）的顺序选择最轻的手段，能读网页就不要操控桌面。desktop_observe 返回前台应用的可访问性元素（ref）与截图像素坐标基准；desktop_click/desktop_scroll 的 x/y 必须是该截图内的像素坐标。优先用 desktop_ax_action 点按 ref 而不是盲点坐标；不要重复点击、不要在未观察前猜坐标。桌面操控期间用户会看到灵动岛急停条并可能在任意时刻接管键鼠：一旦工具返回 user_takeover 或 run 被停止，立即停止操控并如实说明当前状态，绝不静默重试。对外部应用的不可逆写入（发送消息、提交表单、删除、购买、覆盖保存）必须传 requiresApproval: true 与 riskReason，由用户批准后才执行。`;


const rawObjectSchema = z.record(z.string(), z.unknown()).refine(value => !('tool' in value));

type DesktopToolSpec = {
  name: DesktopToolName;
  label: string;
  description: string;
  parameters: ReturnType<typeof Type.Object>;
};

const approvalProperties = {
  requiresApproval: Type.Optional(Type.Boolean({ description: '不可逆外部写入前置 true，交给用户批准' })),
  riskReason: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
};

const TOOL_SPECS: DesktopToolSpec[] = [
  {
    name: 'desktop_observe', label: '观察桌面应用',
    description: '读取前台应用（或指定 pid）的可访问性元素树，并附带一张截图；返回的元素 ref 供 desktop_ax_action 使用。',
    parameters: Type.Object({
      pid: Type.Optional(Type.Integer({ minimum: 1 })),
      includeScreenshot: Type.Optional(Type.Boolean()),
    }, { additionalProperties: false }),
  },
  {
    name: 'desktop_open', label: '打开桌面应用',
    description: '通过应用名、bundle id 或 URL 打开或聚焦一个桌面应用。',
    parameters: Type.Object({
      appName: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
      bundleId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
      url: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
      ...approvalProperties,
    }, { additionalProperties: false }),
  },
  {
    name: 'desktop_ax_action', label: '执行可访问性动作',
    description: '对 desktop_observe 返回的 ref 执行 press/set_value/focus/select。',
    parameters: Type.Object({
      pid: Type.Integer({ minimum: 1 }),
      ref: Type.String({ minLength: 1, maxLength: 40 }),
      action: Type.Union([Type.Literal('press'), Type.Literal('set_value'), Type.Literal('focus'), Type.Literal('select')]),
      value: Type.Optional(Type.String({ maxLength: 4000 })),
      ...approvalProperties,
    }, { additionalProperties: false }),
  },
  {
    name: 'desktop_click', label: '点击桌面坐标',
    description: '在最近一次 desktop_observe 截图内按像素坐标点击；没有观察帧时会被拒绝。',
    parameters: Type.Object({
      x: Type.Number(), y: Type.Number(),
      button: Type.Optional(Type.Union([Type.Literal('left'), Type.Literal('right')])),
      clickCount: Type.Optional(Type.Union([Type.Literal(1), Type.Literal(2)])),
      ...approvalProperties,
    }, { additionalProperties: false }),
  },
  {
    name: 'desktop_type', label: '输入文本或按键',
    description: '向当前焦点输入文本或按键组合；中文与非 ASCII 文本会自动走剪贴板粘贴。',
    parameters: Type.Object({
      text: Type.Optional(Type.String({ maxLength: 8000 })),
      key: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
      modifiers: Type.Optional(Type.Array(Type.Union([Type.Literal('command'), Type.Literal('shift'),
        Type.Literal('option'), Type.Literal('control')]), { maxItems: 4 })),
      ...approvalProperties,
    }, { additionalProperties: false }),
  },
  {
    name: 'desktop_scroll', label: '滚动',
    description: '在最近一次 desktop_observe 截图内的像素坐标处滚动。',
    parameters: Type.Object({
      x: Type.Number(), y: Type.Number(),
      deltaX: Type.Optional(Type.Number()),
      deltaY: Type.Number(),
    }, { additionalProperties: false }),
  },
];

function createDesktopTool(
  spec: DesktopToolSpec,
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): CapabilityToolkit['tools'][number] {
  return {
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parameters: spec.parameters,
    execute: async (_id: string, raw: unknown, signal: AbortSignal | undefined) => {
      signal?.throwIfAborted();
      const fields = rawObjectSchema.parse(raw);
      const action = desktopToolInputSchema.parse({ ...fields, tool: spec.name });
      const result = peerResultSchema.parse(await invoke({ kind: 'capability', capability: 'desktop', action }, signal));
      if (result.kind !== 'capability') throw new UserError('桌面动作返回类型无效。');
      const image = result.ok ? imageFrom(result.data) : null;
      const payload = image ? stripImage(result) : result;
      return {
        content: [
          { type: 'text' as const, text: JSON.stringify(payload) },
          ...(image ? [{ type: 'image' as const, mimeType: image.mimeType, data: image.dataBase64 }] : []),
        ],
        details: {},
        ...(!result.ok ? { isError: true } : {}),
      };
    },
  };
}

function imageFrom(data: unknown): { mimeType: string; dataBase64: string } | null {
  if (!data || typeof data !== 'object' || !('image' in data)) return null;
  const image = (data as { image?: unknown }).image;
  if (!image || typeof image !== 'object') return null;
  const { mimeType, dataBase64 } = image as { mimeType?: unknown; dataBase64?: unknown };
  return typeof mimeType === 'string' && typeof dataBase64 === 'string' ? { mimeType, dataBase64 } : null;
}

function stripImage(result: PeerResult & { kind: 'capability' }): PeerResult {
  if (!result.ok || !result.data || typeof result.data !== 'object') return result;
  const { image: _image, ...data } = result.data as Record<string, unknown>;
  return { ...result, data };
}

export function desktopToolkit(invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>): CapabilityToolkit {
  return { id: 'desktop', tools: TOOL_SPECS.map(spec => createDesktopTool(spec, invoke)), systemPrompt: DESKTOP_PROMPT };
}
