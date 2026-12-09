# 01: `WebFetchCapability` — 主进程只读公开网页抓取与 SSRF 安全边界

**What to build:** 为 WALLA 落地不依赖 Chrome 扩展、不弹调试条、不改 CSP 的主进程只读公开网页抓取能力。在 `CapabilityHub` 中注册 `web_fetch` 适配器，并向 Pi 会话提供 `web_fetch` 原子工具，使公开网页查询开箱即用，且遇登录墙、反爬或空壳 SPA 时返回结构化升级提示。

**Blocked by:** None (can start immediately)

**Status:** done

**Scope & file ownership:**
- Owned files:
  - `src/web/web-fetch-contract.ts`（新建）
  - `src/web/web-fetch-capability.ts`（新建）
  - `src/pi/pi-web-fetch.ts`（新建）
  - `test/web-fetch.test.ts`（新建）
- Untouched areas: `src/electron/csp.mjs`、`src/browser/*`、`extensions/chromium/*`、`src/renderer/*`、`src/storage/*`、`src/pi/pi-session.ts`（`pi-session` 装配归 Ticket 03，`Workbench` 注册归 Ticket 04）。

**Canonical contracts:**

```ts
// src/web/web-fetch-contract.ts
export const WEB_FETCH_CAPABILITY_ID = 'web_fetch' as const;
export const WEB_FETCH_MAX_BYTES = 5 * 1024 * 1024;
export const WEB_FETCH_TIMEOUT_MS = 15_000;
export const WEB_FETCH_MAX_REDIRECTS = 5;
export const WEB_FETCH_MAX_TEXT_CHARS = 24_000;

export const webFetchActionSchema = z.object({
  name: z.literal('web_fetch'),
  url: z.string().trim().min(1).max(2048),
  maxChars: z.number().int().min(500).max(WEB_FETCH_MAX_TEXT_CHARS).optional(),
}).strict();
export type WebFetchAction = z.infer<typeof webFetchActionSchema>;

export const webFetchEscalationHintSchema = z.enum([
  'login_required',
  'anti_bot',
  'dynamic_spa_empty',
  'unsupported_content',
]);
export type WebFetchEscalationHint = z.infer<typeof webFetchEscalationHintSchema>;

export type WebFetchResult = {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  title: string;
  text: string;
  truncated: boolean;
  links: Array<{ text: string; url: string }>;
  escalationHint?: WebFetchEscalationHint;
};

export type WebFetchLookup = (hostname: string) => Promise<Array<{ address: string; family: 4 | 6 }>>;
export type WebFetchTransport = {
  lookup: WebFetchLookup;
  fetch: typeof globalThis.fetch;
};
```

```ts
// src/web/web-fetch-capability.ts
export function isBlockedIpAddress(address: string): boolean;
export function extractReadableHtml(html: string, baseUrl: string, maxChars?: number): {
  title: string;
  text: string;
  truncated: boolean;
  links: Array<{ text: string; url: string }>;
  looksLikeEmptySpa: boolean;
};
export class WebFetchCapability implements CapabilityAdapter {
  readonly id = WEB_FETCH_CAPABILITY_ID;
  constructor(options?: { transport?: WebFetchTransport; timeoutMs?: number; maxBytes?: number; maxRedirects?: number });
}
```

```ts
// src/pi/pi-web-fetch.ts
export const WEB_FETCH_TOOL_ID = 'web_fetch' as const;
export function webFetchToolkit(
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): CapabilityToolkit;
```

## Acceptance criteria

- [x] `src/web/web-fetch-contract.ts` 定义严格的 `webFetchActionSchema`（`.strict()`），仅导出契约与校验辅助，零 Electron 或 Pi SDK 运行时导入。
- [x] `src/web/web-fetch-capability.ts` 实现 `CapabilityAdapter` 接口（`id = 'web_fetch'`），在注册到 `CapabilityHub` 后经 `CapabilityHub.execute(run, 'web_fetch', payload)` 可独立完成抓取；`formatContextPrompt` / `resolveArtifactPath` / `captureMilestone` 返回 `null`，`isOutcomeUncertain` 返回 `false`，`cleanupSession` 为幂等空操作。
- [x] URL 边界校验：拒绝 `file:`、`data:`、`javascript:`、`ftp:` 等非 `http:`/`https:` 协议，拒绝带内嵌 `username`/`password` 的 URL（如 `https://user:pass@example.com`），返回结构化 `error`（不抛未捕获异常）。
- [x] SSRF 拦截（`isBlockedIpAddress` + 每跳 DNS 解析）：拦截 IPv4 环回 `127.0.0.0/8`、未指定 `0.0.0.0/8`、RFC1918（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`）、CGNAT `100.64.0.0/10`、链路本地/云元数据 `169.254.0.0/16`；拦截 IPv6 `::1`、`::`、`fe80::/10`、`fc00::/7` 及 IPv4-mapped IPv6（如 `::ffff:127.0.0.1`、`::ffff:169.254.169.254`）；多 A/AAAA 记录中任意一条命中私网即拒绝。
- [x] 重定向逐跳复检：使用 `redirect: 'manual'` 手动跟随 `301`/`302`/`303`/`307`/`308`，每一跳都重新执行协议与 DNS SSRF 检查，超过 `WEB_FETCH_MAX_REDIRECTS`（5 跳）返回明确错误码。
- [x] 资源上限与中止：`15s` 超时或外部 `run.signal` 中止时立即中断请求；流式读取超过 `5 MiB` 时立即取消响应流并返回明确错误码；二进制内容（如 `application/octet-stream`、`image/png`、`application/pdf`）返回 `escalationHint: 'unsupported_content'`。
- [x] 轻量正文提取与升级提示：正确剥离 `<script>`/`<style>`/`<noscript>`/`<svg>` 并提取 `<title>`、干净正文（遵守 `maxChars` 截断与 `truncated: true`）与规范化 `http(s)` 链接；对 HTTP `401`/`403` 返回 `escalationHint: 'login_required'`，对 Cloudflare/验证码拦截特征返回 `anti_bot`，对高脚本占比几乎无可见正文的 SPA 空壳返回 `dynamic_spa_empty`。
- [x] `src/pi/pi-web-fetch.ts` 导出 `webFetchToolkit(invoke)`，将 `web_fetch` 工具调用转发为 `peerAction{ kind: 'capability', capability: 'web_fetch', action }`，工具描述精炼说明适用边界与升级条件，并在 `!result.ok` 时设置 `isError: true`。
- [x] `test/web-fetch.test.ts` 通过注入 `{ lookup, fetch }` 端口离线覆盖上述全部正反向与安全边界，零真实外网请求。
- [x] 红线核验：`src/electron/csp.mjs` 零改动、`package.json` 零新增运行时依赖、`src/web/` 零 `electron` 或 Pi SDK 导入。
- [x] Verification commands pass: `npm run check && node --test test/web-fetch.test.ts`。

> 完票前在文末追加 `Owned file / Criterion → automated test / verification evidence` 证据表并单独提交本切片，再进入下游票据。

## Evidence

| Owned file / Criterion | Automated test / verification evidence |
| --- | --- |
| `src/web/web-fetch-contract.ts`: strict `webFetchActionSchema`; constants; zero Electron/Pi SDK imports | `test/web-fetch.test.ts` — "web_fetch 动作只接受无凭据的 http/https 地址与有界正文长度"; `npm run check` (tsc + check:pi-sdk) |
| `src/web/web-fetch-capability.ts`: `CapabilityAdapter` methods; `CapabilityHub.execute(run, 'web_fetch', payload)` | "通过 CapabilityHub 注册后可独立执行 web_fetch"; "成功读取产生可持久化的 status 事件与完整结果" |
| URL boundary: reject `file:`/`data:`/`javascript:`/`ftp:`/credentials with structured error | "非 http/https 与带凭据地址在执行边界返回结构化错误" |
| SSRF: IPv4 loopback/unspecified/RFC1918/CGNAT/link-local, IPv6 `::1`/`::`/`fe80::/10`/`fc00::/7`/IPv4-mapped, any private A/AAAA record | "SSRF guard 拦截本机、内网、链路本地、CGNAT 与 IPv4 映射地址"; "字面量内网地址在发起请求前被拒绝并返回结构化错误"; "域名解析到内网地址时拒绝，并逐跳校验重定向目标" |
| Redirect re-validation per hop, `redirect: 'manual'`, 5-hop cap | "相对重定向在每一跳重新校验后跟随，最终返回 finalUrl"; "重定向次数超过上限时返回 TOO_MANY_REDIRECTS" |
| 15s timeout / external abort; 5 MiB streaming cap; binary `unsupported_content` | "请求超时与外部取消分别返回 TIMEOUT 和 ABORTED"; "响应超过 5 MiB 字节上限时中途终止并返回 RESPONSE_TOO_LARGE"; "登录墙、反爬页、纯前端空壳与二进制内容返回对应 escalationHint" |
| HTML projection: title, script/style/noscript/svg stripped, links, `maxChars`/`truncated`; 401/403 + anti-bot + SPA hints | "HTML 提取标题、正文与绝对链接，移除脚本样式并遵守 maxChars"; "登录墙、反爬页、纯前端空壳与二进制内容返回对应 escalationHint" |
| `src/pi/pi-web-fetch.ts`: `webFetchToolkit`, peerAction forwarding, `isError` | "Pi 工具把 web_fetch 动作映射为 capability peer 调用，失败时标记 isError"; "Pi 工具拒绝未授权参数且不直接依赖 Pi SDK" |
| Red lines: `src/electron/csp.mjs` untouched, no new deps, no Electron/Pi SDK under `src/web/` | `git diff --name-only` (slice); `npm run check` includes `check:pi-sdk`; test asserts no `@earendil-works/pi-` import in pi tool |
| Verification commands | `npm run check` ✅; `node --test test/web-fetch.test.ts` ✅ 15/15 pass |
