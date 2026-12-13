import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { CapabilityAdapter, CapabilityOutcome, CapabilityPreparedAttachments, CapabilityRun } from '../core/capability-hub.ts';
import { McpDriftError } from './mcp-pool.ts';
import type { McpPool, McpVerifiedConnection } from './mcp-pool.ts';
import type {
  McpApprovalDecision, McpApprovalRequest, McpRuntimeServer,
} from './mcp-contract.ts';

export type McpCapabilityStore = {
  resolveProxyTool(proxyName: string): { server: McpRuntimeServer; tool: { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } } } | null;
  markRetrust(serverId: string): Promise<void>;
  markError(serverId: string, message: string): Promise<void>;
};

const payloadSchema = z.object({
  toolName: z.string().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).default({}),
}).strict();

const SECRET_ARG_RE = /token|secret|password|api[-_]?key|authorization|cookie/i;
const MAX_ARG_SUMMARY = 400;

/** Approval detail must stay short and must never echo obvious credentials. */
export function summarizeMcpArguments(value: unknown): string {
  const redact = (input: unknown, depth: number): unknown => {
    if (depth > 4) return '[…]';
    if (Array.isArray(input)) return input.slice(0, 20).map(item => redact(item, depth + 1));
    if (input && typeof input === 'object') {
      return Object.fromEntries(Object.entries(input as Record<string, unknown>).map(([key, item]) => [
        key, SECRET_ARG_RE.test(key) ? '***' : redact(item, depth + 1),
      ]));
    }
    return input;
  };
  let text: string;
  try {
    text = JSON.stringify(redact(value, 0)) ?? '{}';
  } catch {
    text = '{}';
  }
  return text.length > MAX_ARG_SUMMARY ? `${text.slice(0, MAX_ARG_SUMMARY)}…` : text;
}

/**
 * The `mcp` capability: resolves a proxy tool name to its host-owned server identity, enforces
 * per-action approval for everything that is not verifiably read-only, and records audit evidence.
 */
export class McpCapability implements CapabilityAdapter {
  readonly id = 'mcp';
  readonly #store: McpCapabilityStore;
  readonly #pool: McpPool;
  readonly #awaitApproval: (run: CapabilityRun, request: McpApprovalRequest) => Promise<McpApprovalDecision>;

  constructor(input: {
    store: McpCapabilityStore;
    pool: McpPool;
    awaitApproval: (run: CapabilityRun, request: McpApprovalRequest) => Promise<McpApprovalDecision>;
  }) {
    this.#store = input.store;
    this.#pool = input.pool;
    this.#awaitApproval = input.awaitApproval;
  }

  formatContextPrompt(): string | null { return null; }

  async resolveArtifactPath(): Promise<string | null> { return null; }

  async captureMilestone(): Promise<AgentEvent | null> { return null; }

  isOutcomeUncertain(): boolean { return false; }

  async cleanupSession(): Promise<void> {}

  async shutdown(): Promise<void> {
    this.#pool.stopIdleReaper();
    await this.#pool.closeAll();
  }

  async prepareRunAttachments(): Promise<CapabilityPreparedAttachments | null> { return null; }

  async execute(run: CapabilityRun, payload: unknown): Promise<CapabilityOutcome> {
    const action = payloadSchema.parse(payload);
    // Task-only by construction: Home has no MCP tools and `#peer` refuses the capability.
    if (!run.taskId) throw new UserError('MCP 工具只能在后台任务中调用。', 403);
    const resolved = this.#store.resolveProxyTool(action.toolName);
    if (!resolved) throw new UserError('该 MCP 工具不在已信任清单中，请先在设置中测试并信任。', 403);
    const { server, tool } = resolved;
    run.signal.throwIfAborted();

    const expectedFingerprint = server.fingerprint;
    if (!expectedFingerprint) {
      throw new UserError('该 MCP Server 尚未信任，请先在设置中测试并信任。', 409);
    }
    // Canonical order: verify the live tool surface BEFORE any approval card can appear, so a
    // drifted server can never ask the user to approve an unverified tool.
    let connection: McpVerifiedConnection;
    try {
      connection = await this.#pool.ensure(server, expectedFingerprint);
    } catch (error) {
      if (error instanceof McpDriftError) {
        await this.#store.markRetrust(server.id).catch(() => {});
        throw new UserError('MCP Server 的工具清单与已信任指纹不一致，已阻断本次调用并标记待重新信任。', 409);
      }
      if (error instanceof UserError) {
        if (error.status === 409) throw error;
        await this.#store.markError(server.id, error.message).catch(() => {});
        return {
          event: this.#event(server, tool.name, 'failed', `MCP 调用失败：${error.message}`.slice(0, 1000)),
          error: { code: 'mcp_call_failed', message: error.message },
        };
      }
      throw error;
    }

    const readOnly = tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true;
    if (!readOnly) {
      const decision = await this.#awaitApproval(run, {
        actionSummary: `调用 MCP 工具「${server.name} · ${tool.name}」`.slice(0, 300),
        targetApp: server.name.slice(0, 120),
        riskReason: '该 MCP 工具未被声明为只读，可能修改外部系统或数据。',
        detailLines: [
          `MCP Server：${server.name}`.slice(0, 300),
          `工具：${tool.name}`.slice(0, 300),
          `参数：${summarizeMcpArguments(action.arguments)}`.slice(0, 300),
        ],
      });
      if (!decision.approved) {
        return {
          event: this.#event(server, tool.name, 'denied',
            decision.cancelled ? 'MCP 调用已取消。' : 'MCP 调用被拒绝。'),
          error: {
            code: 'approval_denied',
            message: decision.cancelled ? 'MCP 调用已取消，未执行任何服务端操作。' : '用户拒绝了该 MCP 调用，未执行任何服务端操作。',
          },
        };
      }
    }
    run.signal.throwIfAborted();
    // The human wait can outlive trust: a disable/config change must block execution, not run on
    // the identity the user reviewed earlier.
    const stillTrusted = this.#store.resolveProxyTool(action.toolName);
    if (!stillTrusted || stillTrusted.server.id !== server.id || stillTrusted.server.fingerprint !== expectedFingerprint) {
      throw new UserError('MCP Server 的信任状态在审批期间已变化，请重新测试并信任。', 409);
    }
    try {
      const result = await connection.callTool({
        toolName: tool.name,
        arguments: action.arguments,
        signal: run.signal,
      });
      if (result.isError) {
        return {
          event: this.#event(server, tool.name, 'failed', `MCP 工具返回错误：${tool.name}`),
          error: { code: 'mcp_tool_error', message: `MCP 工具「${tool.name}」返回错误。` },
        };
      }
      return {
        event: this.#event(server, tool.name, 'completed', `已调用 MCP 工具：${tool.name}`),
        data: { server: server.name, tool: tool.name, content: result.content,
          ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }) },
      };
    } catch (error) {
      if (error instanceof McpDriftError) {
        // Rug Pull: the live tool surface no longer matches what the user trusted.
        await this.#store.markRetrust(server.id).catch(() => {});
        throw new UserError('MCP Server 的工具清单与已信任指纹不一致，已阻断本次调用并标记待重新信任。', 409);
      }
      if (error instanceof UserError) {
        if (error.status === 409) throw error;
        await this.#store.markError(server.id, error.message).catch(() => {});
        return {
          event: this.#event(server, tool.name, 'failed', `MCP 调用失败：${error.message}`.slice(0, 1000)),
          error: { code: 'mcp_call_failed', message: error.message },
        };
      }
      throw error;
    }
  }

  #event(server: McpRuntimeServer, toolName: string, outcome: 'completed' | 'failed' | 'denied', summary: string): AgentEvent {
    return {
      kind: outcome === 'completed' ? 'status' : 'error',
      text: summary.slice(0, 16000),
      exitCode: null,
      mcpAction: {
        serverId: server.id, serverName: server.name.slice(0, 120), toolName: toolName.slice(0, 200),
        outcome, summary: summary.slice(0, 1000),
      },
    };
  }
}
