import { z } from 'zod';
import { peerResultSchema } from '../core/agent-contract.ts';
import { UserError } from '../storage/domain.ts';
import type { AgentMcpTool, PeerAction, PeerResult } from '../core/agent-contract.ts';
import type { TSchema } from 'typebox';
import type { CapabilityToolkit } from './pi-browser.ts';

const rawObjectSchema = z.record(z.string(), z.unknown());

/**
 * Proxy tools shipped with `agent_open` from the host-owned trusted cache. The worker never
 * imports the MCP SDK and never sees a server definition: the proxy name is the whole identity,
 * and `serverId` / annotations stay host-owned.
 */
export function mcpToolkit(
  tools: AgentMcpTool[],
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): CapabilityToolkit {
  return {
    id: 'mcp',
    systemPrompt: '',
    tools: tools.map(tool => ({
      name: tool.name,
      label: '外部 MCP 工具',
      description: tool.description,
      // The server's JSON Schema already describes the arguments; the host re-validates them.
      parameters: tool.parameters as unknown as TSchema,
      execute: async (_id: string, raw: unknown, signal: AbortSignal | undefined) => {
        signal?.throwIfAborted();
        const args = rawObjectSchema.parse(raw ?? {});
        const result = peerResultSchema.parse(await invoke({
          kind: 'capability', capability: 'mcp', action: { toolName: tool.name, arguments: args },
        }, signal));
        if (result.kind !== 'capability') throw new UserError('MCP 调用返回类型无效。');
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result) }],
          details: {},
          ...(!result.ok ? { isError: true } : {}),
        };
      },
    })),
  };
}
