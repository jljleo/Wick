# 03: Pi 前后台角色拆分、系统提示词瘦身与 Cache-Friendly `<runtime_context>` 投影（`S01-11`）

**What to build:** 彻底消除 `Browser Agent` 硬编码与 3–4 遍堆叠重复的系统提示词，将 Pi 会话拆分为 `Home`（轻前台伙伴）与 `Task`（后台执行体）两套 100% 静态系统提示词与对应工具集，并通过 `transformContext` 仅在当轮最新 `user` 消息尾部投影非持久 `<runtime_context>`，在支持自动拆任务/续接的同时 100% 保护 Prompt Cache 前缀命中。

**Blocked by:** 01

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned files:
  - `src/core/agent-contract.ts`
  - `src/core/home-orchestration-tools.ts`（新建）
  - `src/core/task-interaction.ts`
  - `src/pi/agent-skills.ts`
  - `src/pi/pi-browser.ts`（仅精简 `BROWSER_CAPABILITY_PROMPT` 去重，不动 Ticket 02 的 `open_tab` schema）
  - `src/pi/pi-session.ts`
  - `src/pi/resident-protocol.ts`
  - `src/pi/resident-worker.ts`
  - `src/pi/resident-process.ts`
  - `src/storage/workspace-contract.ts`（放宽角色/工具/技能读写兼容，保留历史 `'Browser Agent'` 宽容读取）
  - `test/pi-session.test.ts`
  - `test/agent-skills.test.ts`
- Untouched areas: `src/core/workbench.ts`、`src/electron/*`、`src/renderer/*`、`src/storage/store.ts`（SQLite 保持 v8）、`extensions/chromium/*`。

**Canonical contracts:**

```ts
// src/core/agent-contract.ts
export const agentRoleSchema = z.enum(['home', 'task']);
export type AgentRole = z.infer<typeof agentRoleSchema>;

export const HOME_ORCHESTRATION_TOOL_IDS = ['dispatch_tasks', 'continue_task', 'list_tasks'] as const;

// Extend agentOpenSchema with optional role defaulting to 'task' for backwards compatibility:
// role: agentRoleSchema.default('task')

// Extend peerActionSchema discriminated union with Home orchestration actions:
// 1. { kind: 'dispatch_tasks', tasks: Array<{ title: string; prompt: string }> } (1..8 items)
// 2. { kind: 'continue_task', taskId: z.uuid(), prompt: string, summary?: string }
// 3. { kind: 'list_tasks', limit?: number (1..20), includeArchived?: boolean }
// Extend peerResultSchema with corresponding strict result variants:
// 1. { kind: 'dispatch_tasks', tasks: Array<{ taskId: string; title: string; status: string }> }
// 2. { kind: 'continue_task', taskId: string, title: string, runId: string, status: string }
// 3. { kind: 'list_tasks', tasks: Array<{ taskId: string; title: string; status: string; updatedAt: string }> }
```

```ts
// src/pi/resident-protocol.ts & src/core/agent-contract.ts
// Extend AgentProcess.run / agent_turn input with non-persisted dynamic runtime context:
// runtimeContext?: string  (max 4000 chars, projected ONLY in transformContext onto latest user message, NEVER written to session.jsonl)
```

```ts
// src/core/home-orchestration-tools.ts
export function createHomeOrchestrationTools(
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): ToolDefinition[];
```

## Acceptance criteria

- [x] `S01-11` / `src/core/agent-contract.ts`、`src/pi/resident-protocol.ts`、`src/pi/resident-worker.ts`、`src/pi/resident-process.ts` 完成 `role: 'home' | 'task'`、`runtimeContext?: string` 以及 `dispatch_tasks` / `continue_task` / `list_tasks` 跨进程 Zod `.strict()` 协议透传，未传 `role` 时向后兼容默认 `'task'`。
- [x] `S01-11` / `src/core/home-orchestration-tools.ts` 提供 `dispatch_tasks`（1–8 项，每项 `title` 1–160 字 + `prompt` 1–20000 字）、`continue_task`（`taskId` UUID + `prompt`）与 `list_tasks`（只读分页上限 20）三个工具，所有入参严格校验并经 `invoke` 交宿主执行；工具定义不在主进程引入 Pi SDK 运行时。
- [x] `S01-11` / `src/pi/pi-session.ts` 拆出两套 **100% 静态** 系统提示词（`role === 'home'` 与 `role === 'task'`）：
  - 全文不含禁用词 `Browser Agent`；
  - 不拼接冗余工具名清单、不套娃 `JSON.stringify(input.instructions)`、不重复 `request_user_input` 大段澄清规范与浏览器 `STALE_REF` 细节（单一真源留在各 tool `description`）；
  - `Home` 角色仅挂载 `web_fetch`、`dispatch_tasks`、`continue_task`、`list_tasks`、`submit_plan`、`request_user_input`（**零交互浏览器工具、零 `load_skill`**）；
  - `Task` 角色挂载 `web_fetch`、10 个浏览器工具、`submit_plan`、`request_user_input`、`load_skill`。
- [x] `S01-11` / `src/core/task-interaction.ts`、`src/pi/pi-browser.ts`、`src/pi/agent-skills.ts` 同步清理 `Browser Agent` 文案与重复指令（`planning` 技能不再称 `Browser Agent`，浏览器提示与工具描述精简去重且不丢失 `observe`/`STALE_REF`/验证码安全规则）。
- [x] `src/storage/workspace-contract.ts` 支持 `WALLA` 与历史 `'Browser Agent'` 参与者快照的宽容读取（严格写、宽容读），新增 `TaskStatus` `'queued'` 与 `web_fetch`/Home 工具 ID 定义，不改变 SQLite `SCHEMA_VERSION = 8`。
- [x] Prompt Cache 保护不变式（`src/pi/pi-session.ts`）：`runtimeContext` **绝不拼入 `getSystemPrompt()`**，也**绝不写入 `session.jsonl`**；仅通过 `session.agent.transformContext` 附加到当前轮最新一条 `user` 消息尾部（与 `ephemeralImages` 投影共存兼容、compaction 后亦安全投影）。
- [x] `test/pi-session.test.ts` 与 `test/agent-skills.test.ts` 使用真实 Pi SDK `1.6.0` + `fauxProvider` 验证：
  - `Home` 与 `Task` 系统提示词均不含 `Browser Agent`、跨多轮字节完全不变；
  - `Home` 暴露的工具列表不包含任何 `list_tabs`/`open_tab`/`click` 等交互浏览器工具，但包含 `web_fetch` 与 3 个编排工具；
  - 连续两轮传入不同 `runtimeContext` 时，模型当轮均能收到最新 `<runtime_context>`，而持久化 `session.jsonl` 中零 `<runtime_context>` 字符串，且第 1 轮历史消息前缀在第 2 轮请求中字节级不变；
  - `dispatch_tasks` / `continue_task` / `list_tasks` 经 `onPeerAction` 正确回调宿主并返回结构化结果。
- [x] Pi SDK 边界护栏：仍保持仅允许文档约定的 5 个适配文件直接导入 Pi SDK 运行时（`home-orchestration-tools.ts` 与 `pi-web-fetch.ts` 仅 `import type` 或经 `pi-browser`/`task-interaction` 边界遵守 `check:pi-sdk`）。
- [x] Verification commands pass: `npm run check && node --test test/pi-session.test.ts test/agent-skills.test.ts test/pi-worker-split.test.ts`。

> 完票前在文末追加 `Owned file / Item ID → automated test / verification evidence` 证据表并单独提交本切片，再进入下游票据。


## Evidence

| Owned file / Item ID | Automated test / verification evidence |
| --- | --- |
| `src/core/agent-contract.ts`, `src/core/agent-protocol.ts`, `src/pi/resident-process.ts`, `src/pi/resident-worker.ts`: role default `task`, strict orchestration actions/results, `runtimeContext` ≤4000 across process | `test/pi-worker-split.test.ts` — "residentProcess 与 residentWorker 完整透传五张图片、阅后即焚标记和纯文本轮次" now sends `runtimeContext` and asserts it reaches worker; `test/pi-session.test.ts` — Home/Task role tools and orchestration round-trip through real SDK |
| `src/core/home-orchestration-tools.ts`: `dispatch_tasks` 1–8, `continue_task` UUID+prompt, `list_tasks` limit 1–20, all via `invoke`, no Pi SDK runtime import | `test/pi-session.test.ts` — "Home 角色只暴露网页与编排工具…" executes all three through fauxProvider and asserts `onPeerAction` kinds `['dispatch_tasks','continue_task','list_tasks']`; `npm run check:pi-sdk` still passes with only the 5 allowed files |
| `src/pi/pi-session.ts`: two 100% static role prompts, no `Browser Agent`, no tool-name list, no `JSON.stringify(instructions)` | "Task 角色只暴露固定工具…" asserts system bytes equal across turns, starts with `TASK_SYSTEM_PROMPT`, no `Browser Agent`; "Home 角色…" asserts same for `HOME_SYSTEM_PROMPT` |
| Home tool surface = `web_fetch`, `dispatch_tasks`, `continue_task`, `list_tasks`, `submit_plan`, `request_user_input`; zero browser/`load_skill` | Home test asserts sorted `toolsAdded` equals `HOME_AGENT_TOOL_IDS`, serialized context has no `list_tabs`, no `Browser Agent` |
| Task tool surface = `web_fetch` + 10 browser + `submit_plan` + `request_user_input` + `load_skill` | Task test asserts sorted `toolsAdded` equals `TASK_AGENT_TOOL_IDS` (14) and `load_skill` remains callable |
| `src/pi/pi-session.ts`: `runtimeContext` only via `transformContext` on latest user, never system/session.jsonl, compaction-safe, coexists with ephemeral images | "runtimeContext 仅投影到最新用户消息…" three turns: latest user carries 状态乙, previous user lacks 状态甲, system lacks both, disk has zero `<runtime_context>`; second/third request prefixes equal first-turn history; existing "S01-4(1)…" image+compaction test still passes |
| `src/storage/workspace-contract.ts`: accept `WALLA` + legacy `Browser Agent`, known-id filtering, `queued`, web_fetch/Home ids | `npm run check` passes all existing workspace/electron type checks; `test/pi-session.test.ts` uses new `HOME_AGENT_TOOL_IDS`/`TASK_AGENT_TOOL_IDS`; companion status maps add `排队中` to keep exhaustive UI records valid |
| Prompt cleanup: `planning` skill no `Browser Agent`; browser prompt slimmed without losing observe/STALE_REF/captcha rules | `test/agent-skills.test.ts` asserts no skill content contains `Browser Agent`; Task test still matches `网页操作规则`, `openedTab`, `切勿跨轮复用旧 ref`, `request_user_input`/captcha text |
| Verification commands | `npm run check` ✅; `node --test test/pi-session.test.ts test/agent-skills.test.ts test/pi-worker-split.test.ts` ✅ 36/36 pass |
