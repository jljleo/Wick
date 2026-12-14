import { Type } from 'typebox';
import { z } from 'zod';
import { peerResultSchema } from '../core/agent-contract.ts';
import type { PeerAction, PeerResult } from '../core/agent-contract.ts';
import { UserError } from '../storage/domain.ts';
import { COMMAND_CAPABILITY_ID, RUN_COMMAND_TOOL_ID } from '../local/command-contract.ts';
import type { CapabilityTool, CapabilityToolkit } from './pi-browser.ts';

const rawObjectSchema = z.record(z.string(), z.unknown()).refine(value => !('name' in value));

/**
 * Task-only `run_command`. Tier 1 read-only commands run without Approval; anything else pauses on
 * the host approval card with the exact command, cwd, writable dirs and network state.
 */
export function runCommandTool(
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): CapabilityTool {
  return {
    name: RUN_COMMAND_TOOL_ID,
    label: '执行受控命令',
    description: '在后台任务中执行受控命令。只读白名单（ls/stat/file/wc/head/tail/cat/rg/find/du/shasum/md5/git 只读子命令）在可读边界内免审批；解释器、shell 管道、写入或联网命令会先弹出审批卡展示完整命令。直调程序用 executable + args；shell 命令用 command 并同时设置 shell: true。不要用它删除文件（改用 fs_trash）。',
    parameters: Type.Object({
      executable: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
      command: Type.Optional(Type.String({ minLength: 1, maxLength: 8000 })),
      args: Type.Optional(Type.Array(Type.String({ maxLength: 4000 }), { maxItems: 200 })),
      cwd: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
      shell: Type.Optional(Type.Boolean()),
      allowNetwork: Type.Optional(Type.Boolean()),
      writable: Type.Optional(Type.Boolean()),
    }, { additionalProperties: false }),
    execute: async (_id: string, raw: unknown, signal: AbortSignal | undefined) => {
      signal?.throwIfAborted();
      const fields = rawObjectSchema.parse(raw);
      const result = peerResultSchema.parse(await invoke({
        kind: 'capability',
        capability: COMMAND_CAPABILITY_ID,
        action: { ...fields, name: RUN_COMMAND_TOOL_ID },
      }, signal));
      if (result.kind !== 'capability') throw new UserError('受控命令返回类型无效。');
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        details: {},
        ...(!result.ok ? { isError: true } : {}),
      };
    },
  };
}

/** Task-only; Home never assembles this toolkit. */
export function commandToolkit(
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): CapabilityToolkit {
  return {
    id: COMMAND_CAPABILITY_ID,
    tools: [runCommandTool(invoke)],
    systemPrompt: '',
  };
}
