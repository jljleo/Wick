import { Type } from 'typebox';
import { z } from 'zod';
import { peerResultSchema } from '../core/agent-contract.ts';
import type { PeerAction, PeerResult } from '../core/agent-contract.ts';
import { UserError } from '../storage/domain.ts';
import { LOCAL_FILES_CAPABILITY_ID, LOCAL_FILE_READ_TOOL_IDS, LOCAL_FILE_TOOL_IDS } from '../local/local-contract.ts';
import type { LocalFileToolId } from '../local/local-contract.ts';
import type { CapabilityTool, CapabilityToolkit } from './pi-browser.ts';

const rawObjectSchema = z.record(z.string(), z.unknown()).refine(value => !('name' in value));

type ToolSpec = {
  name: LocalFileToolId;
  label: string;
  description: string;
  parameters: ReturnType<typeof Type.Object>;
};

const TOOL_SPECS: Record<LocalFileToolId, ToolSpec> = {
  fs_list: {
    name: 'fs_list',
    label: '列出本地文件',
    description: '列出可读取的本地文件：Home 为本轮附带的文件 Context；后台任务为受管产物目录、本轮 Context 与已授权文件夹（已授权文件夹免逐次审批）。path 省略时：Home 返回已附带 Context，后台任务返回自己的受管产物目录。返回每项的绝对路径与类型。后台任务传入用户指定的项目绝对目录时，若无权限，宿主会请求该目录的读写授权。只读资料请让用户附带文件。',
    parameters: Type.Object({
      path: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
      depth: Type.Optional(Type.Integer({ minimum: 1, maximum: 3 })),
    }, { additionalProperties: false }),
  },
  fs_read: {
    name: 'fs_read',
    label: '读取本地文件',
    description: '只读读取一个本地文本文件（Home 限本轮附带 Context；后台任务可用受管产物目录、本轮 Context 与已授权文件夹，免逐次审批），单次最多 256 KiB 或 500 行；可用 offsetLine / limitLines 分页。二进制文件只返回类型与字节数，不返回乱码。读取项目文件优先用本工具而不是 shell cat/head/tail。',
    parameters: Type.Object({
      path: Type.String({ minLength: 1, maxLength: 2000 }),
      offsetLine: Type.Optional(Type.Integer({ minimum: 1 })),
      limitLines: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
    }, { additionalProperties: false }),
  },
  fs_search: {
    name: 'fs_search',
    label: '搜索本地文件',
    description: '在可读取的本地文件边界内按字面文本搜索，返回路径、行号与匹配行。Home 搜索本轮附带 Context；后台任务可搜索受管产物目录、本轮 Context 与已授权文件夹（免逐次审批）。搜索已授权项目目录请显式传 path，后台省略 path 搜索受管产物目录与本轮 Context。',
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 500 }),
      path: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
      maxResults: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    }, { additionalProperties: false }),
  },
  fs_write: {
    name: 'fs_write',
    label: '写入受管产物',
    description: '在后台任务自己的受管产物目录或已授权文件夹内创建或覆盖文本文件。相对路径写入受管目录，项目文件传绝对路径。目录授权和大文件覆盖由宿主审批。',
    parameters: Type.Object({
      path: Type.String({ minLength: 1, maxLength: 2000 }),
      content: Type.String({ maxLength: 1_000_000 }),
      overwrite: Type.Optional(Type.Boolean()),
    }, { additionalProperties: false }),
  },
  fs_edit: {
    name: 'fs_edit',
    label: '编辑受管产物',
    description: '替换受管产物或授权项目文件中的文本。项目文件传绝对路径，oldText 包含足以定位的上下文，newText 写最终文本。默认替换首处，replaceAll 为 true 时替换全部。目录授权和大文件覆盖由宿主审批。',
    parameters: Type.Object({
      path: Type.String({ minLength: 1, maxLength: 2000 }),
      oldText: Type.String({ minLength: 1, maxLength: 20_000 }),
      newText: Type.String({ maxLength: 200_000 }),
      replaceAll: Type.Optional(Type.Boolean()),
    }, { additionalProperties: false }),
  },
  fs_move: {
    name: 'fs_move',
    label: '移动本地文件',
    description: '在受管产物目录或已授权文件夹内移动或重命名文件；目标已存在时不会覆盖。',
    parameters: Type.Object({
      from: Type.String({ minLength: 1, maxLength: 2000 }),
      to: Type.String({ minLength: 1, maxLength: 2000 }),
    }, { additionalProperties: false }),
  },
  fs_trash: {
    name: 'fs_trash',
    label: '移入废纸篓',
    description: '把受管产物目录或已授权文件夹内的文件移入系统废纸篓。每次调用都必须经用户逐次审批，不会永久删除；被拒绝时文件保持原样。',
    parameters: Type.Object({
      path: Type.String({ minLength: 1, maxLength: 2000 }),
    }, { additionalProperties: false }),
  },
};

export type LocalFilesRole = 'home' | 'task';

export function createLocalFileTool(
  name: LocalFileToolId,
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): CapabilityTool {
  const spec = TOOL_SPECS[name];
  return {
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parameters: spec.parameters,
    execute: async (_id: string, raw: unknown, signal: AbortSignal | undefined) => {
      signal?.throwIfAborted();
      const fields = rawObjectSchema.parse(raw);
      const result = peerResultSchema.parse(await invoke({
        kind: 'capability',
        capability: LOCAL_FILES_CAPABILITY_ID,
        action: { ...fields, name: spec.name },
      }, signal));
      if (result.kind !== 'capability') throw new UserError('本地文件动作返回类型无效。');
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        details: {},
        ...(!result.ok ? { isError: true } : {}),
      };
    },
  };
}

/** Home gets only the three read-only tools; Task gets the full managed set. */
export function localFilesToolkit(
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
  role: LocalFilesRole,
): CapabilityToolkit {
  const names = role === 'home'
    ? LOCAL_FILE_READ_TOOL_IDS
    : LOCAL_FILE_TOOL_IDS;
  return {
    id: LOCAL_FILES_CAPABILITY_ID,
    tools: names.map(name => createLocalFileTool(name, invoke)),
    systemPrompt: '',
  };
}
