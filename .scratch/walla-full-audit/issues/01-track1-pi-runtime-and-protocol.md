# 01: Track 1 — Pi 运行时、协议与会话生命周期加固

**What to build:** 修复 Pi 运行时与协议边界的全部 P1/P2 缺陷：拆出 `agent_turn.contextPrompt` 避免撑爆 20,000 字上限；修复 `ephemeral` 临时图在 compaction 后丢失/错挂历史轮、`maxTurns` 误计 SDK `auto_retry`、不可恢复 `stopReason === 'length'` 掩盖截断与 `attribution` 模型归属失真；修复 `PiHost` 前置抢占锁定、`replyLogin` 放行空白 `text` 提示、`dismissAuth` 竞态与 `wx` 写盘、`resident-worker` 启动中止等待与 error 截断、`pi-browser` 透传 `isError: true`、Schema `.strict()` 收口以及共享脱敏/Prompt 去重。

**Blocked by:** None (can start immediately)

**Status:** done

**Item IDs covered:** `[S01-3+S02-5]` (协议/Pi 侧), `[S03-2+S01-5(attr)]` (Pi 侧), `S01-1`, `S01-2`, `S01-4`, `S01-5`, `S01-6`, `S01-7`, `S01-9`, `S01-10`, `S01-12`

**Scope & file ownership:**
- **Owned files/dirs:** `src/core/agent-protocol.ts`, `src/core/agent-contract.ts`, `src/storage/domain.ts` (`UserError.partialText`), `src/pi/pi-contract.ts`, `src/pi/model-failure.ts`, `src/pi/pi-host.ts`, `src/pi/pi-control-worker.ts`, `src/pi/pi-agent.ts`, `src/pi/pi-session.ts`, `src/pi/pi-session-worker.ts`, `src/pi/resident-worker.ts`, `src/pi/resident-process.ts`, `src/pi/pi-browser.ts`, `src/pi/agent-skills.ts`, `test/fixtures/pi-agent-faux.ts`, `test/pi-host.test.ts`, `test/pi-session.test.ts`, `test/pi-browser-runtime.test.ts`, `test/pi-worker-split.test.ts`, `test/model-failure.test.ts`
- **Untouched areas:** `src/core/workbench.ts` (Ticket 02), `src/storage/saved-session-usage.ts` (Ticket 02), `src/electron/*`, `src/voice/*`, `src/renderer/*`, `src/pi/pi-session.ts` 中的 `BROWSER_AGENT_NAME`/`BROWSER_AGENT_TOOL_IDS` (`S01-11` 属 W3+)

**Canonical contracts:**

```ts
// src/core/agent-protocol.ts
// residentInputSchema -> agent_turn:
z.object({
  kind: z.literal('agent_turn'),
  runId: z.uuid(),
  text: z.string().min(1).max(20000),
  contextPrompt: z.string().max(4000).optional(),
  images: z.array(promptImageSchema).optional(),
  ephemeralImages: z.boolean().optional(),
  maxTurns: z.number().int().min(2).max(40),
}).strict()

// residentOutputSchema -> agent_error:
z.object({
  kind: z.literal('agent_error'),
  runId: z.uuid().nullable(),
  error: z.string().max(1000),
  failure: modelFailureSchema.nullable().optional(),
  partialText: z.string().max(100000).optional(),
}).strict()

// src/storage/domain.ts
export class UserError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly failure: ModelFailure | null = null,
    readonly partialText?: string,
  ) { ... }
}
```

**Acceptance criteria:**
- `[S01-3+S02-5]`：`text` 为 20,000 字且携带非空 `contextPrompt`（≤4000 字）时，`residentInputSchema` 与 `pi-session.ts` 正常接收并拼接送模，不触发协议报错杀死 Worker；`contextPrompt` 超出 4,000 字被 `.strict()`/Zod 拒绝。
- `S01-1`：`PiHost` 在 `#inspect`、`testConnection`、`startLogin`、`disconnect` 中于首个 `await this.#stopBackgroundRefresh()` 之前同步校验 `#configIdle()`、抢占操作锁并递增 `#catalogEpoch`；`signal.aborted` 时 `refreshPiCatalog` 不再给供应商挂虚假 `catalogRefreshWarning`，`pi-control-worker` 不回传被中止的 `{ kind: 'catalog' }`。
- `S01-2`：`PiHost.replyLogin('')` 在 `prompt.type === 'text'` 时放行（支持 Copilot 默认 `github.com` / Bedrock 回车确认），仅对 `secret` / `manual_code` 拒绝空白输入。
- `S01-4`：(1) `ephemeral` 临时图通过当轮用户消息 `timestamp` 精确匹配注入；即使 compaction 裁剪掉该用户消息前缀，也不得丢图或误挂历史轮，而是在投影中紧接最新 `compactionSummary`（或索引 0）注入非持久化用户消息投影；(2) `auto_retry_start` / `compaction_end(willRetry)` 触发的 `turn_start` 不计入 `maxTurns`；(3) 不可恢复 `stopReason === 'length'` 不清除为成功，显式抛带 `partialText` 的 `UserError('回复超出单次长度上限已被截断，可让 WALLA 继续。', 400, null, partialText)` 并经 `agent_error.partialText` 回传。
- `[S03-2+S01-5(attr)]` & `S01-5`：`emitUsage` 同时从 `model_change` 与 `assistant` 消息更新 `attribution`；恢复已有会话且所选模型与分支末尾模型不一致时追加 `model_change`；订阅 `compaction_*` / `auto_retry_*` / `summarization_retry_scheduled` 推送状态；`session.abort()` 带 `.catch(() => {})`。
- `S01-6`：`resident-worker.ts` 在 `agent_open` 期间保存 `openPromise`，`close()` 先 `await openPromise` 再关闭并退出，`agent_error.error` 全部 `.slice(0, 1000)` 截断；`pi-session-worker.ts` `disconnect` 等待 `resident` 异步清理收尾后再调用 `finish()`。
- `S01-7`：`dismissAuth()` 拦截 `'cancelling'` 与 `#authDone !== null`；`#perform()` 在 `signal.aborted` 时不发 `channel.send(input)`；`#saveSettings` 使用 `randomUUID()` + `{ flag: 'wx', mode: 0o600 }` + `unlink` 失败清理；`shutdown()` 不覆盖已有单槽 `channel.onExit` 监听器。
- `S01-9`、`S01-10`、`S01-12`：`pi-browser.ts` 在 `result.ok === false` 时返回 `isError: true`；`piPromptSchema`/`piCatalogSchema`/`piWorkerOutputSchema` 全面加 `.strict()`；`PiHost` 复用 `model-failure.ts` 导出的 `redact()`，去重分散的浏览器规则提示语。

**Verification commands:**
- `node --test test/pi-host.test.ts test/pi-session.test.ts test/pi-browser-runtime.test.ts test/pi-worker-split.test.ts test/model-failure.test.ts`
- `npm run check`
