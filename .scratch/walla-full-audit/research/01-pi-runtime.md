# Slice 01: Pi Runtime
Revision: 0eba8ad

> SDK headers & JS verified under `node_modules/@earendil-works/pi-coding-agent` and `node_modules/@earendil-works/pi-ai` (`pi-agent-core` / `pi-ai` / `pi-coding-agent` `1.6.0`).

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| src/pi/agent-skills.ts | 45 | 2 findings | `SKILL_CATALOG` + `load_skill`; S01-11, S01-12 |
| src/pi/model-failure.ts | 83 | OK | Structured failure classifier & `redact` helper; no direct defects |
| src/pi/pi-agent.ts | 302 | 2 findings | `ModelRuntime` factory, OpenAI OAuth catalog & `probePiModel`; S01-1, S01-8 |
| src/pi/pi-auth.ts | 38 | 1 finding | OAuth/login failure mapper; S01-8 |
| src/pi/pi-browser.ts | 129 | 2 findings | `CapabilityToolkit` & browser tools; S01-9, S01-12 |
| src/pi/pi-contract.ts | 73 | 1 finding | Settings/catalog/auth/worker Zod contracts; S01-10 |
| src/pi/pi-control-worker.ts | 126 | 1 finding | Control-plane worker (`net.fetch`, OAuth, catalog, probe); S01-1 |
| src/pi/pi-host.ts | 344 | 4 findings | `PiHost` control lifecycle, lock/epoch, persistence, shutdown; S01-1, S01-2, S01-7, S01-12 |
| src/pi/pi-session-worker.ts | 23 | 1 finding | Session worker entrypoint (`net.fetch`, disconnect); S01-6 |
| src/pi/pi-session.ts | 295 | 5 findings | `AgentSession` wrapper, ephemeral image guard, prompt, turn loop; S01-3, S01-4, S01-5, S01-11, S01-12 |
| src/pi/resident-process.ts | 91 | OK | Host-side `AgentProcess` channel/turn/exit lifecycle verified clean |
| src/pi/resident-worker.ts | 81 | 1 finding | Worker-side session/turn/peer state machine; S01-6 |

## Findings

### [S01-1] [P1] [编码与生命周期缺陷] `PiHost` stops background refresh before claiming lock/epoch, letting aborted refresh pollute `#catalog` and race callers
- **Location**: `src/pi/pi-host.ts:L110-L142`, `L146-L190`, `L248-L254`; `src/pi/pi-control-worker.ts:L79-L86`, `L106-L108`; `src/pi/pi-agent.ts:L227-L260` (verified-static)
- **Evidence**: `pi-host.ts:L117-L119`: `if (mode !== 'auto' && this.#backgroundRefresh) await this.#stopBackgroundRefresh(); this.#configIdle(); const epoch = this.#claimCatalog();` (same ordering in `testConnection` `L147-L149`, `startLogin` `L188-L190`, `disconnect` `L249-L251`). Meanwhile `ModelRuntime.refresh()` (`model-runtime.js:L614-L638`) resolves `{ aborted: true, errors }` rather than rejecting when aborted, so `pi-agent.ts:L240-L243,L257-L258` attaches `catalogRefreshWarning` to every configured provider and `pi-control-worker.ts:L106` posts `{ kind: 'catalog', catalog }` before `#catalogEpoch` is incremented.
- **Impact**: Stopping a background `auto` refresh for `startLogin`/`disconnect`/`testConnection`/`force` causes `#inspect('auto')` to apply warning-polluted `#catalog` entries and overwrite `#detail` (`L129-L135`); scoped refreshes (`providers: [providerId]`) then leave unrelated configured providers stuck with false network warnings. Simultaneously, awaiting `#stopBackgroundRefresh()` before `#configIdle()`/`#mutating` opens a window where two concurrent callers (`configure`/`startLogin`/`testConnection`) both pass `#configIdle()` and interleave.
- **Recommendation**: Call `#configIdle()` and `#claimCatalog()` (and reserve the operation lock) *before* awaiting `#stopBackgroundRefresh()`; skip `abortedProviders` warning decoration in `pi-agent.ts` and `post({ kind: 'catalog' })` in `pi-control-worker.ts` when `signal.aborted` is true.

### [S01-2] [P1] [MVP 遗留 / 能力阉割] `PiHost.replyLogin` rejects blank `text` prompts, breaking SDK login flows with optional/Enter-to-continue steps
- **Location**: `src/pi/pi-host.ts:L235-L241` (vs `@earendil-works/pi-ai/dist/auth/oauth/github-copilot.js:L329-L338`, `providers/amazon-bedrock.js:L47-L51`) (verified-static)
- **Evidence**: `pi-host.ts:L239`: `if (this.#auth.prompt.type !== 'select' && !value.trim()) throw new UserError('请输入非空的认证信息，不能直接跳过 API Key。');`. Upstream `loginGitHubCopilot` (`github-copilot.js:L330-L332`) uses `{ type: "text", message: "GitHub Enterprise URL/domain (blank for github.com)" }` and Amazon Bedrock `credential-chain` (`amazon-bedrock.js:L47-L50`) uses `{ type: "text", message: "Configure AWS credentials, then press Enter to continue" }`.
- **Impact**: Users cannot submit blank input to authenticate standard `github.com` Copilot accounts or Amazon Bedrock credential-chain auth; login remains blocked until cancelled or timed out.
- **Recommendation**: Only require `!value.trim()` for `secret` and `manual_code` prompts (or when the active `authType` / prompt explicitly disallows empty values), allowing empty `text` responses for optional/confirmation SDK prompts.

### [S01-3] [P1] [编码与生命周期缺陷] `browserTarget` context prepending pushes max-length prompts past `agent_turn` / `pi-session.ts` 20,000-char limit and kills the resident worker
- **Location**: `src/pi/pi-session.ts:L251`, `src/core/agent-protocol.ts:L7`, `src/pi/resident-worker.ts:L45-L46` (caller: `src/core/workbench.ts:L431,L815`, `src/browser/browser-capability.ts:L31-L51`) (verified-static)
- **Evidence**: `workbench.ts:L431` accepts user text up to `20000` chars (`ipc-actions.ts:L214`), then `workbench.ts:L815` prepends `contextPrompt` (`formatBrowserTargetPrompt`): `const runText = contextPrompt ? \`${contextPrompt}${turn.text}\` : turn.text;`. Yet `agent-protocol.ts:L7` validates `text: z.string().min(1).max(20000)` and `pi-session.ts:L251` parses `z.string().trim().min(1).max(20000).parse(request.text)`. When validation fails in `resident-worker.ts:L45-L46`, it posts `agent_error` (`'Agent 请求格式无效。'`) and calls `await close()`.
- **Impact**: Sending a near-20,000-char prompt (within UI/IPC limits) with a selected `browserTarget` fails schema validation inside the resident worker and terminates the worker session mid-run.
- **Recommendation**: Pass `browserTarget` (or bounded `contextPrompt`) as a distinct validated field on `agent_turn`, or set internal `agent_turn` / `pi-session` prompt caps to accommodate the worst-case `formatBrowserTargetPrompt` wrapper overhead above the 20,000-char user cap.

### [S01-4] [P1] [编码与生命周期缺陷] `pi-session.ts` ephemeral image injection breaks under compaction, `maxTurns` counts SDK retries, and `stopReason === 'length'` masks truncation as success
- **Location**: `src/pi/pi-session.ts:L174-L185`, `L222`, `L228-L241` (`agent-loop.js:L74`, `agent-session.js:L482-L491,L1522-L1535,L1616-L1634,L2543-L2578,L3205-L3234`, `compaction.js:L633-L641`) (verified-static)
- **Evidence**:
  1. `L177-L184`: `transformContext` re-attaches `requestImages` to `transformed.findLastIndex(... block.text === EPHEMERAL_IMAGE_PLACEHOLDER)`. When SDK `threshold`/`overflow` compaction (`compaction.js:L633-L641`) summarizes that user turn prefix, the current turn's placeholder leaves `projection.messages`, causing `findLastIndex` to return `-1` (dropping active ephemeral images on continuation/retry) or match an earlier historical turn's placeholder.
  2. `L222`: `if (event.type === 'turn_start') { count = 0; if (++turns > maxTurns) { overBudget = true; abort(); } }`. `runAgentLoopContinue` (`agent-loop.js:L74`) emits `turn_start` on every SDK retry (`maxRetries: 2`) and overflow continuation (`agent-session.js:L1527,L1617,L1632`), so two transient `429`/`503` retries on turn 1 count as 3 turns and breach `maxTurns` (valid min is `2` in `pi-contract.ts:L14`).
  3. `L230-L238`: Only `'error' | 'aborted'` sets `providerFailure`; unrecoverable `stopReason === 'length'` (`agent-session.js:L2550-L2569`) clears `providerFailure = null`, returning partial output as completed success (or `'Agent 没有返回有效回复。'` if empty).
- **Impact**: Ephemeral images can vanish or attach to the wrong historical turn after compaction; transient provider errors cause false `maxTurns` failures; output-token truncation silently delivers incomplete answers as complete.
- **Recommendation**: Correlate `requestImages` with the active turn's exact user message identity rather than scanning all history for `EPHEMERAL_IMAGE_PLACEHOLDER`; exclude retry-triggered `turn_start` events from `maxTurns` (e.g., via `auto_retry_start` / failed-error tracking); treat unrecoverable `stopReason === 'length'` as an explicit truncated failure instead of clearing `providerFailure`.

### [S01-5] [P2] [MVP 遗留 / 能力阉割] `pi-session.ts` ignores SDK retry/compaction lifecycle events, misattributes resumed-model compaction usage, and leaves `session.abort()` unguarded
- **Location**: `src/pi/pi-session.ts:L105-L116`, `L166-L170`, `L218-L245` (`agent-session.d.ts:L63-L107`, `sdk.js:L292-L303`, `agent-session.js:L345-L347,L2691`, `session-manager.d.ts:L46-L59`) (verified-static)
- **Evidence**:
  - `L219-L245`: Subscribes only to `turn_start`, `turn_end`, `tool_execution_start`, `message_end`, `message_update`, ignoring `compaction_start`, `compaction_end`, `auto_retry_start`, `auto_retry_end`, and `summarization_retry_*` (`agent-session.d.ts:L63-L107`).
  - `L218`: `const abort = () => { void session.abort(); };` lacks `.catch(() => {})` (unlike `close()` at `L287`).
  - `L105-L116` & `L166`: `CompactionEntry` carries `usage?: Usage` with no `provider`/`model` (`session-manager.d.ts:L46-L59`). On session resume (`hasExistingSession === true`), `sdk.js:L292-L296` does not append `model_change` for `options.model`, and `_recordModelSelection` (`agent-session.js:L345-L347`) skips non-virtual models; `emitUsage` (`L110`) only updates `attribution` on `model_change` entries, never on `assistant` entries or `input.settings`.
- **Impact**: UI gives zero progress feedback during multi-second backoff retries or compaction (`compaction_end` errors are also unseen until run failure); if a task switches models across resume and triggers compaction, compaction tokens are billed to the prior session's `model_change` model instead of the active model.
- **Recommendation**: Emit status progress updates for `auto_retry_*` and `compaction_*`; add `.catch(() => {})` to `abort()`; sync `model_change` (or update `attribution` from resumed active model / latest assistant message) before running turns when the selected model differs from the branch's recorded selection.

### [S01-6] [P2] [编码与生命周期缺陷] `resident-worker.ts` exits mid-`agent_open` on `close()`, `pi-session-worker.ts` hard-kills in 20ms on `disconnect`, and `agent_error` omits 1000-char clamp
- **Location**: `src/pi/resident-worker.ts:L25-L28`, `L54-L60`, `L72-L74`; `src/pi/pi-session-worker.ts:L13`, `L22` (`src/core/agent-protocol.ts:L22`, `src/pi/resident-process.ts:L35-L36`) (verified-static)
- **Evidence**:
  - `resident-worker.ts:L25-L28`: `const close = async () => { closing = true; active?.controller.abort(); await active?.done; await session?.close(); exit(); };` does not track or await an in-flight `open(...)` promise when `opening === true && !session`, calling `exit()` immediately (`L57`'s `if(closing){await session.close();exit();}` executes too late after `finish()`'s 20ms timer).
  - `pi-session-worker.ts:L22`: `process.on('disconnect', () => { resident.disconnect(); finish(); });` invokes `finish()` (`setTimeout(() => process.exit(0), 20)`) immediately alongside async `resident.disconnect()`.
  - `resident-worker.ts:L59,L73`: posts `error: error.message` unclamped, whereas `residentOutputSchema` (`agent-protocol.ts:L22`) requires `error: z.string().max(1000)`.
- **Impact**: Closing during initialization or parent IPC disconnect can kill the worker before `session.dispose()` / `settleCredentialWrites()` completes; any `UserError` over 1,000 chars fails Zod parsing in `resident-process.ts:L35-L36`, killing the worker with `'Agent 进程返回无效协议。'` and losing the real message/failure metadata.
- **Recommendation**: Store and await `openPromise` inside `close()`; let `resident.disconnect()` trigger `finish()` after cleanup completes in `pi-session-worker.ts:L22`; clamp `agent_error.error` to `.slice(0, 1000)`.

### [S01-7] [P2] [编码与生命周期缺陷 / 信任边界、隐私与安全] `PiHost` lets `dismissAuth()` race `cancelling`, sends after abort in `#perform`, overwrites `onExit` slots in `shutdown()`, and uses non-`wx` `.tmp` writes
- **Location**: `src/pi/pi-host.ts:L90-L95`, `L225`, `L242-L247`, `L318-L322`, `L335-L341` (verified-static)
- **Evidence**:
  - `L242-L246`: `dismissAuth()` only guards `if (this.#auth.state === 'running')`, permitting reset to `'idle'` while `state === 'cancelling'` (`#authDone !== null`), after which `.catch` (`L225`) flips `#auth` back to `'cancelled'`.
  - `L320-L321`: `if (signal.aborted) abort(); try { channel.send(input); }` still dispatches `input` after `abort()` ran.
  - `L92-L93`: `await writeFile(\`${this.#file}.tmp\`, ..., { mode: 0o600 }); await rename(\`${this.#file}.tmp\`, this.#file);` lacks random UUID + `flag: 'wx'` + `unlink` cleanup on rename failure (unlike `writeOpenAIAccountCache` in `pi-agent.ts:L68-L73`).
  - `L337`: `children.map(channel => new Promise<void>(resolve => channel.onExit(() => resolve())))` attaches a second `onExit` listener on channels already listened to by `residentProcess` (`resident-process.ts:L28`) / `#perform` (`L318`), overwriting single-slot `onExit` implementations.
- **Impact**: Cancelling auth can regress UI auth state; `#perform` sends commands after abort; pre-existing `.tmp` files/symlinks would not be rejected by `O_EXCL` or reset to `0o600`; single-slot channel implementations drop exit notifications during `shutdown()`.
- **Recommendation**: Reject `dismissAuth()` while `this.#authDone !== null` (or `'cancelling'`); `return` instead of calling `channel.send(input)` when `signal.aborted`; use `randomUUID()` + `{ flag: 'wx', mode: 0o600 }` + `unlink` in `#saveSettings`; avoid attaching a second `onExit` listener in `shutdown()` (or guarantee multi-listener fan-out in `PiChannel`).

### [S01-8] [P2] [编码与生命周期缺陷] `refreshPiCatalog` ignores `options.providers` on OpenAI OAuth discovery; `probePiModel` drops `error.cause`; `pi-auth.ts` misses Anthropic/EADDRINUSE OAuth errors
- **Location**: `src/pi/pi-agent.ts:L165-L191`, `L232-L238`, `L292-L295`; `src/pi/pi-auth.ts:L14-L37` (`@earendil-works/pi-ai/dist/auth/oauth/anthropic.js:L98`, `openai-chatgpt.js:L200-L202`) (verified-static)
- **Evidence**:
  - `pi-agent.ts:L232-L238`: `refreshPiCatalog` forwards `options.providers` to `runtime.refresh` (`L227`) but omits it from `piCatalog(...)`, causing `L165-L191` to execute a forced OpenAI OAuth `getAuth` + `https://api.openai.com/v1/models` fetch even on single-provider `login`/`logout`/`probe` for another provider.
  - `pi-agent.ts:L293-L295`: `probePiModel` catch reads only `error.message` without walking `error.cause` (unlike `classifyProviderError` `L86-L91`).
  - `pi-auth.ts:L14-L37`: token-exchange regex requires `((4|5)\d{2})`, missing Anthropic's actual error string (`Token exchange request failed. url=...; details=...`, `anthropic.js:L98`) and OpenAI ChatGPT's local callback port conflict (`Port 1455 is in use...`, `openai-chatgpt.js:L202`).
- **Impact**: Non-OpenAI `login`/`probe` operations can stall or fail on unrelated OpenAI OAuth network requests; connection probes turn underlying `ECONNREFUSED`/`ENOTFOUND` errors in `error.cause` into opaque `fetch failed`; Anthropic token exchange & port-conflict OAuth failures map to generic errors.
- **Recommendation**: Pass `providers` filter into `piCatalog` so OpenAI OAuth network discovery uses cache when `'openai'` is excluded; walk `error.cause` in `probePiModel` catch; add Anthropic token-exchange and `Port \d+ is in use` (`EADDRINUSE`) matchers to `pi-auth.ts`.

### [S01-9] [P2] [编码与生命周期缺陷] `pi-browser.ts` omits `isError: true` when a capability call returns `{ ok: false }`
- **Location**: `src/pi/pi-browser.ts:L42-L44` (vs `@earendil-works/pi-agent-core/dist/types.d.ts:L383-L386`, `L432-L433`) (verified-static)
- **Evidence**: `pi-browser.ts:L42-L44`: `const result = peerResultSchema.parse(await invoke({ kind: 'capability', capability: 'browser', action }, signal)); ... return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: {} };`. `AgentTool.execute` contract (`types.d.ts:L432-L433`) specifies: `Throw on failure, or return a result with isError: true; do not only describe the failure in content.`
- **Impact**: Tool failures returned via capability (`STALE_REF`, `TIMEOUT`, blocked URL, etc., where `result.ok === false`) are recorded in session history and presented to the model/SDK as successful tool executions (`isError: false`).
- **Recommendation**: Return `{ content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: {}, ...(!result.ok ? { isError: true } : {}) }`.

### [S01-10] [P2] [信任边界、隐私与安全] `piWorkerOutputSchema` omits `.strict()` on control-worker IPC schemas
- **Location**: `src/pi/pi-contract.ts:L39-L49`, `L64-L72` (verified-static)
- **Evidence**: `piWorkerInputSchema` (`L55-L62`) and `residentInputSchema`/`residentOutputSchema` (`agent-protocol.ts:L5-L26`) apply `.strict()` on every variant, whereas `piWorkerOutputSchema` (`L64-L72`), `piCatalogSchema` (`L39-L44`), and `piPromptSchema` (`L46-L49`) omit `.strict()`.
- **Impact**: Unvalidated extra properties on control-worker-to-host IPC payloads silently pass `piWorkerOutputSchema.safeParse` into `PiHost` state and renderer snapshots.
- **Recommendation**: Add `.strict()` to all `piWorkerOutputSchema`, `piCatalogSchema`, and `piPromptSchema` object schemas.

### [S01-11] [W3+] [MVP 遗留 / 定位偏移] `pi-session.ts` and `agent-skills.ts` hardcode `Browser Agent` identity, tools, and skills into the system prompt
- **Location**: `src/pi/pi-session.ts:L118`, `L135-L142`, `L150-L162`; `src/pi/agent-skills.ts:L18` (verified-static)
- **Evidence**: `pi-session.ts:L118,L150-L151`: `const boundSkills = BROWSER_AGENT_SKILL_IDS;` and `getSystemPrompt: () => \`你是 WALLA 当前任务的${BROWSER_AGENT_NAME}。\n工具权限由宿主固定授予：${BROWSER_AGENT_TOOL_IDS.join('、')}。...\``; `agent-skills.ts:L18`: `'...当前 Browser Agent 不创建、请求或委派其他 Agent。'`. Note `L135-L141` already composes `toolkits` dynamically (`capabilityPrompt`, `toolkits.flatMap(...)`), but `L118` and `L150-L151` ignore `toolkits`/`tools`.
- **Impact**: Reinforces stale `Browser Agent` framing on general/Home/multimodal tasks and creates a Wave 3–5 handoff trap: adding Screen, Local File, Command, or MCP toolkits to `toolkits` will leave those tools omitted from the system prompt's tool list (`L151`) and constrained to `BROWSER_AGENT_SKILL_IDS`.
- **Recommendation**: Use `WALLA` assistant wording instead of `Browser Agent` in `pi-session.ts` and `agent-skills.ts`, derive the declared tool list from `tools.map(t => t.name)`, and resolve `boundSkills` from capability/session configuration rather than `BROWSER_AGENT_SKILL_IDS`.

### [S01-12] [P2] [设计与坏味道] Duplicated secret redaction and scattered prompt/capability rules
- **Location**: `src/pi/pi-host.ts:L20-L26` vs `src/pi/model-failure.ts:L27-L36`; `src/pi/pi-session.ts:L152-L160`, `src/pi/pi-browser.ts:L15,L76-L88`, `src/pi/agent-skills.ts:L12,L18` (verified-static)
- **Evidence**: `sanitizeConnectionMessage` (`pi-host.ts:L20-L26`) reimplements a subset of `redact` (`model-failure.ts:L27-L36`), omitting query-string tokens (`?key=`, `?access_token=`), `session_token`, `client_secret`, and AWS secret keys. Separately, browser operational workflow rules (`observe` / `STALE_REF` / `openedTab` / captcha `request_user_input`) and planning/clarification instructions are repeated across `pi-session.ts:L154-L160`, `pi-browser.ts:L15`, `pi-browser.ts:L76-L88`, and `agent-skills.ts:L12,L18`.
- **Impact**: Connection probe errors (`testConnection`) can leak query-string secrets already handled by `model-failure.ts`; updating browser or interaction rules requires Shotgun Surgery across 4 places while inflating per-turn prompt tokens.
- **Recommendation**: Reuse `redact` (exported from `model-failure.ts`) inside `PiHost.testConnection`; keep capability execution rules in `CapabilityToolkit.systemPrompt` + tool schemas and keep `SKILL_CATALOG` / base system prompt orthogonal.

## Clean Areas / Notes
- **Pi SDK option & capability audit (`createAgentSession` / `SettingsManager` / `SessionManager` / `ModelRuntime`)**: `pi-session.ts:L146-L171` cleanly locks down host trust boundaries via `noTools: 'builtin'`, explicit `customTools`, a non-discovering `ResourceLoader` (`extensions/skills/prompts/themes/agentsFiles` all empty), `cacheWarming: 'off'`, `allowModelNetwork: false`, sequential tool execution (`toolExecution = 'sequential'`), and `expandPromptTemplates: false`. SDK `compaction: { enabled: true }` and `retry: { enabled: true, maxRetries: 2 }` remain enabled (other SDK defaults such as `branchSummary`, `retry.baseDelayMs`/`maxRetryDelayMs`, and `compaction.reserveTokens`/`keepRecentTokens` use upstream defaults). `steeringMode`/`followUpMode` are intentionally unused because `residentWorker` allows one active turn per session.
- **Ephemeral image zero-disk & JSONL integrity**: `pi-session.ts:L93-L103` redacts images inside `manager.appendMessage` before in-memory entry creation and JSONL write, `sessionManager()` (`L25-L50`) validates directory non-symlink (`lstat`) and pre-validates existing JSONL via `readValidatedSessionEntries`, and `pi-control-worker.ts` / `pi-session-worker.ts` route `globalThis.fetch` through Electron `net.fetch` and settle credential writes (`L102,L111,L121`; `pi-session.ts:L290`).
- **`resident-process.ts` & `model-failure.ts`**: `residentProcess` properly separates process readiness from turn execution, confirms OS exit before resolving `close()`, guards stale `peer_request` callbacks against turn completion/abort, and cleans up timers/listeners. `model-failure.ts` safely redacts secrets and clamps `detail` to `1000` chars.
- **Trust-boundary cleanliness**: No `src/pi/` path spawns shells, edits arbitrary host files, or closes user browsers/tabs; `piInstallationId` and `writeOpenAIAccountCache` (`pi-agent.ts:L18-L29,L65-L74`) use `flag: 'wx'` + `mode: 0o600` + atomic rename/link.
