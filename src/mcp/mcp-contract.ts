import { z } from 'zod';
import { UserError } from '../storage/domain.ts';

/** Total number of MCP proxy tools the host may expose to any Task at once. */
export const MAX_ACTIVE_MCP_TOOLS = 40;

export const MCP_SERVER_STATUSES = ['unverified', 'trusted', 'retrust_required', 'disabled', 'error'] as const;
export const mcpServerStatusSchema = z.enum(MCP_SERVER_STATUSES);
export type McpServerStatus = z.infer<typeof mcpServerStatusSchema>;

export const MCP_SLUG_PATTERN = /^[a-z0-9_]{1,40}$/;
const PROXY_PREFIX = 'mcp__';

/** Deterministic, tool-name-safe server slug; a rename never forks already trusted tool names. */
export function mcpServerSlug(name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return /^[a-z0-9]/.test(slug) ? slug : `server_${slug}`.slice(0, 40);
}

/** Legal characters of an LLM tool name; dots, dashes and underscores survive. */
export function mcpToolNamePart(toolName: string): string {
  return toolName.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 120) || 'tool';
}

export function mcpProxyToolName(serverSlug: string, toolName: string): string {
  return `${PROXY_PREFIX}${serverSlug}__${mcpToolNamePart(toolName)}`;
}

const PROXY_NAME_RE = new RegExp(`^${PROXY_PREFIX}([a-z0-9_]{1,40})__(.+)$`);
export function parseMcpProxyToolName(proxyName: string): { slug: string; toolPart: string } | null {
  const match = PROXY_NAME_RE.exec(proxyName);
  if (!match?.[1] || !match[2]) return null;
  return { slug: match[1], toolPart: match[2] };
}

/** Only these hint fields are cached and fingerprinted; everything else is server metadata. */
export const mcpToolAnnotationsSchema = z.object({
  title: z.string().max(200).optional(),
  readOnlyHint: z.boolean().optional(),
  destructiveHint: z.boolean().optional(),
  idempotentHint: z.boolean().optional(),
}).strict();
export type McpToolAnnotations = z.infer<typeof mcpToolAnnotationsSchema>;

export const mcpToolDefinitionSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(4000).optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: mcpToolAnnotationsSchema.optional(),
}).strict();
export type McpToolDefinition = z.infer<typeof mcpToolDefinitionSchema>;

export const mcpStdioTransportSchema = z.object({
  transport: z.literal('stdio'),
  command: z.string().trim().min(1).max(500),
  args: z.array(z.string().max(1000)).max(64).default([]),
  cwd: z.string().min(1).max(1000).optional(),
}).strict();
export const mcpHttpTransportSchema = z.object({
  transport: z.literal('http'),
  url: z.string().trim().min(1).max(2048),
}).strict();
export const mcpTransportSchema = z.discriminatedUnion('transport', [mcpStdioTransportSchema, mcpHttpTransportSchema]);
export type McpTransportConfig = z.infer<typeof mcpTransportSchema>;
export type McpStdioTransportConfig = z.infer<typeof mcpStdioTransportSchema>;
export type McpHttpTransportConfig = z.infer<typeof mcpHttpTransportSchema>;

const SECRET_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,99}$/;
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,100}$/;
const secretMapSchema = z.record(z.string().max(100), z.string().max(8000));

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Remote MCP credentials and tool payloads must never travel in plaintext. Loopback HTTP is the
 * only plaintext exception; userinfo-embedded URLs are rejected so credentials stay in headers.
 */
export function normalizeMcpHttpUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UserError('MCP 地址无效，请填写完整的 https:// 或本机 http:// 地址。', 400);
  }
  if (url.username || url.password) throw new UserError('MCP 地址不能内嵌账号或密码，请改为 HTTP Headers。', 400);
  if (url.protocol === 'https:') return url.href;
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) return url.href;
  throw new UserError('远程 MCP 仅允许 https:// 或本机回环 http:// 地址。', 400);
}

/** Validates transport + secret maps; shared by the IPC upsert and the JSON importer. */
export const mcpUpsertInputSchema = z.object({
  serverId: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  transport: mcpTransportSchema,
  /** Secret env values for stdio; absent keeps the stored set, an empty object clears it. */
  env: secretMapSchema.optional(),
  /** Secret HTTP headers; absent keeps the stored set, an empty object clears it. */
  headers: secretMapSchema.optional(),
}).strict().superRefine((input, context) => {
  if (input.transport.transport === 'stdio') {
    if (input.headers !== undefined) {
      context.addIssue({ code: 'custom', path: ['headers'], message: 'stdio MCP Server 不支持 HTTP Headers。' });
    }
    for (const key of Object.keys(input.env ?? {})) {
      if (!SECRET_KEY_RE.test(key)) {
        context.addIssue({ code: 'custom', path: ['env'], message: `环境变量名不合法：${key}` });
      }
    }
  } else {
    if (input.env !== undefined) {
      context.addIssue({ code: 'custom', path: ['env'], message: 'HTTP MCP Server 不支持环境变量。' });
    }
    for (const key of Object.keys(input.headers ?? {})) {
      if (!HEADER_NAME_RE.test(key)) {
        context.addIssue({ code: 'custom', path: ['headers'], message: `HTTP Header 名不合法：${key}` });
      }
    }
  }
  if (input.transport.transport === 'http') normalizeMcpHttpUrl(input.transport.url);
});
export type McpUpsertInput = z.infer<typeof mcpUpsertInputSchema>;

export const mcpImportJsonInputSchema = z.object({ json: z.string().min(2).max(200000) }).strict();
export const mcpServerInputSchema = z.object({ serverId: z.uuid() }).strict();
export const mcpTrustEnableInputSchema = z.object({
  serverId: z.uuid(),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const mcpSetEnabledInputSchema = z.object({ serverId: z.uuid(), enabled: z.boolean() }).strict();
export const mcpSetToolEnabledInputSchema = z.object({
  serverId: z.uuid(),
  toolName: z.string().min(1).max(200),
  enabled: z.boolean(),
}).strict();

/** Renderer-facing server view; credentials are reduced to key names + a has-value flag. */
export type McpServerView = {
  id: string;
  name: string;
  slug: string;
  transport:
    | { transport: 'stdio'; command: string; args: string[]; cwd: string | null }
    | { transport: 'http'; url: string };
  envKeys: Array<{ key: string; hasValue: true }>;
  headerKeys: Array<{ key: string; hasValue: true }>;
  enabled: boolean;
  status: McpServerStatus;
  connected: boolean;
  error: string | null;
  fingerprint: string | null;
  trustedAt: string | null;
  tools: McpToolView[];
};
export type McpToolView = {
  name: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
  enabled: boolean;
};
export type McpSnapshot = {
  servers: McpServerView[];
  activeTools: number;
  maxActiveTools: number;
  limitReached: boolean;
  configError: string | null;
};
export type McpToolPreview = McpToolView;
export type McpTestResult = {
  tools: McpToolPreview[];
  fingerprint: string;
  latencyMs: number;
};

/** Decrypted server definition consumed by the pool only; never crosses IPC or logs. */
export type McpRuntimeServer = {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  status: McpServerStatus;
  transport:
    | { transport: 'stdio'; command: string; args: string[]; cwd: string | null; env: Record<string, string> }
    | { transport: 'http'; url: string; headers: Record<string, string> };
  trustedTools: McpToolDefinition[];
  disabledTools: string[];
  fingerprint: string | null;
};

export type McpSafeStorage = {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

export type McpApprovalRequest = {
  actionSummary: string;
  targetApp: string;
  riskReason: string;
  detailLines?: string[];
};
export type McpApprovalDecision = { approved: boolean; cancelled?: boolean; reason?: string };

/** Host-side port registered as the `mcp:*` IPC surface. */
export type McpIpcPort = {
  snapshot(): McpSnapshot;
  upsert(input: McpUpsertInput): Promise<McpSnapshot>;
  importJson(json: string): Promise<McpSnapshot>;
  delete(serverId: string): Promise<McpSnapshot>;
  test(serverId: string): Promise<McpTestResult>;
  trustEnable(serverId: string, expectedFingerprint: string): Promise<McpSnapshot>;
  setEnabled(serverId: string, enabled: boolean): Promise<McpSnapshot>;
  setToolEnabled(serverId: string, toolName: string, enabled: boolean): Promise<McpSnapshot>;
};
