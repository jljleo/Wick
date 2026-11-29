---
id: WF-02-research
ticket: ../issues/02-pi-sdk-and-repo-engine-capabilities.md
status: verified
---

# WF-02 调研报告：Pi SDK 与现有引擎对多能力工具、扩展与并发的支撑边界

> **前置事实修正**：`package.json:31-32` 实际依赖并精确锁定的包为 `@earendil-works/pi-ai`（`"1.6.0"`）与 `@earendil-works/pi-coding-agent`（`"1.6.0"`），而非 `@mariozechner/pi-coding-agent`（`node_modules/@mariozechner` 不存在）。`scripts/check-pi-sdk.mjs:7-19, 47-74, 129-149` 强制校验两包版本精确一致，并将所有 `@earendil-works/pi-*` 直接导入限制在 `ALLOWED_PI_IMPORT_FILES`（仅 `src/pi/agent-skills.ts`、`src/pi/pi-agent.ts`、`src/pi/pi-browser.ts`、`src/pi/pi-session.ts`、`src/core/task-interaction.ts`）。

---

## 1. Pi SDK (`1.6.0`) 工具、扩展、MCP 与多模态能力，及 `pi-session.ts` 现状

### 1.1 Pi SDK 原生能力清单

| 能力域 | 一手来源与符号 | 原生机制说明 |
| --- | --- | --- |
| **内置工具集** | `node_modules/@earendil-works/pi-coding-agent/dist/core/tools/index.d.ts:23-42`<br>`dist/core/sdk.d.ts:30, 38-39` | 提供 8 个内置工具：`read`、`bash`、`powershell`、`edit`、`write`、`grep`、`find`、`ls`。未指定 `noTools`/`tools` 时默认启用 `read, bash, edit, write`。每个工具均支持注入自定义 `operations`（`ReadOperations`、`WriteOperations`、`EditOperations`、`BashOperations`、`FindOperations`、`GrepOperations`、`LsOperations`，见 `tools/read.d.ts:41-64`、`tools/bash.d.ts:35-81` 等），可用于在宿主层强制校验白名单路径、只读边界或沙箱代理。 |
| **自定义工具** | `dist/core/sdk.d.ts:56`<br>`dist/core/extensions/types.d.ts:473-539` | `createAgentSession({ customTools })` 与 `ExtensionAPI.registerTool()` 接收 `ToolDefinition`（TypeBox `parameters`、可选 `outputSchema`、`prepareLoadout`、`executionMode?: 'sequential' \| 'parallel'`、`execute()`）。 |
| **Extension 体系** | `dist/core/resource-loader.d.ts:34-64, 81-88`<br>`dist/core/extensions/types.d.ts:1004-1059, 1228-1275, 1433-1437` | 通过 `ResourceLoader.getExtensions()` 或 `DefaultResourceLoader` 的 `extensionFactories` / 文件发现加载。`ExtensionAPI` 支持 `registerTool`、`registerCommand`、`registerMcpServer`/`unregisterMcpServer`、`registerProvider`、`registerVirtualModel`，以及拦截事件：`project_trust`、`session_start`、`before_agent_start`、`tool_call`（可阻塞或原地修改 `event.input`）、`tool_result`（可改写或脱敏返回内容）、`context` 等。 |
| **原生 MCP 支持** | `dist/extensions/mcp/index.d.ts:1-79`<br>`dist/extensions/codemode/index.d.ts:1-21`<br>`dist/extensions/tool-search/index.d.ts:1-12`<br>`docs/mcp.md:30-274`<br>`examples/sdk/14-codemode-mcp.ts:26-50` | SDK 会话**默认不加载**内置扩展（`docs/sdk.md:116`）；需显式向 `DefaultResourceLoader({ extensionFactories })` 注入 `createMcpExtension()`，按需搭配 `createCodemodeExtension()` / `createToolSearchExtension()` 并调用 `session.bindExtensions({})`。支持 `stdio`（`command`/`args`/`env`/`cwd`）与 `streamable-http`（含 OAuth，拒绝 legacy `sse`），读取 `~/.pi/agent/mcp.json`、受信任项目 `.pi/mcp.json` 及 `pi.registerMcpServer()`。工具统一注册为 `mcp__<server>__<tool>`，支持 4 种暴露模式：`codemode`（默认）、`deferred`（配合 `tool_search`）、`direct`、`hidden`，支持单工具 `toolExposure` 覆盖与 MCP Resources 工具（`list_mcp_resources`/`list_mcp_resource_templates`/`read_mcp_resource`）。每次 MCP 调用均走 Pi 工具管线，可被 `tool_call`/`tool_result` 钩子及 `annotations`（`readOnlyHint`、`destructiveHint` 等）做权限门控。 |
| **多模态图片输入** | `node_modules/@earendil-works/pi-ai/dist/types.d.ts:273-277, 377-381, 434-449`<br>`dist/core/agent-session.d.ts:179-184, 573`<br>`dist/core/agent-session.js:1676-1787, 1871-1930`<br>`dist/core/tools/read.js:204-229`<br>`dist/core/sdk.js:162-190` | 协议层 `ImageContent`（`{ type: 'image', data, mimeType }`）可用于 `UserMessage.content` 与 `ToolResultMessage.content`。两条原生传入模型的路径：<br>1) **用户消息入口**：`session.prompt(text, { images })`（以及 `steer`/`followUp`）经 `_normalizePromptImages` 自动按模型 `inputLimits.images.resize` 缩放并编码；<br>2) **工具返回入口**：工具 `execute()` 返回的 `content` 数组可直接包含 `{ type: 'image', data, mimeType }`（如内置 `read` 工具读图片时调用 `processImage` 返回 text + image，见 `tools/read.js:210-228`）。`SettingsManager.getBlockImages()` 可全局屏蔽图片块。 |

### 1.2 `src/pi/pi-session.ts` 当前注册、过滤与截图现状

1. **工具强白名单与隔离**：`src/pi/pi-session.ts:164-196` 传入 `noTools: 'builtin'`、`tools: tools.map(tool => tool.name)`、`customTools: tools` 及全空自定义 `resourceLoader`（`getExtensions` 返回 `[]`，`getSkills`/`getPrompts`/`getThemes`/`getAgentsFiles` 全为空）。因此 SDK 内置文件/Shell 工具、MCP、Extension、本地自动发现均被**完全禁用**。
2. **当前固定 13 工具**：仅注册 `createTaskInteractionTools`（`submit_plan`、`request_user_input`）+ `createBrowserTools`（`list_tabs`、`open_tab`、`focus_tab`、`navigate`、`observe`、`click`、`fill`、`press`、`scroll`、`wait_for`）+ `createSkillTool`（`load_skill`）（`src/pi/pi-session.ts:164-168`、`src/storage/workspace-contract.ts:13-19`）。
3. **工具执行串行化**：`src/pi/pi-session.ts:197` 硬编码 `session.agent.toolExecution = 'sequential'`。
4. **多模态/截图传递缺口**：
   - `residentInputSchema` 的 `agent_turn` 仅含 `text: string`（`src/core/agent-protocol.ts:7`）；`runTurn` 调用 `session.prompt(..., { expandPromptTemplates: false })` 未传 `images`（`src/pi/pi-session.ts:237`）。
   - `BrowserPeerSession.saveScreenshot`（`src/browser/browser-peer.ts:177, 228-233`）将截图 PNG 落盘到任务工作区并返回相对路径 `browser-<uuid>.png`，而 `createBrowserTools`（`src/pi/pi-browser.ts:31`）仅向模型返回 `{ type: 'text', text: JSON.stringify(result) }`。**模型目前无法在上下文中直接“看到”浏览器截图或任何图片附件**（截图仅通过 `Workbench.readScreenshot` 经 IPC `getTaskScreenshot` 供前端展示与人工核对，`src/core/workbench.ts:421-450`）。

---

## 2. 技能与扩展体系现状及缺口

### 2.1 仓库当前实现

- **静态目录与隔离**：`src/pi/agent-skill-catalog.ts:5-21` 硬编码 4 条内置技能常量（`browser-use`、`research`、`review`、`planning`），刻意不引用 Pi SDK 以便主进程直接列出。
- **单工具受限读取**：`src/pi/agent-skills.ts:9-23` 注册 `load_skill`，用 Zod `.strict()` 校验 `{ skillId }`，仅在 `boundIds`（固定为 `BROWSER_AGENT_SKILL_IDS`，`src/pi/pi-session.ts:144`）内查表返回纯文本，明确不接受文件路径。
- **提示词与命令关闭**：`pi-session.ts:174, 179` 中 `resourceLoader.getSkills()` 返回空，改在系统提示词内联全部 4 个技能摘要 JSON；`pi-session.ts:237` 设 `expandPromptTemplates: false`，禁用 `/skill:name` 命令。

### 2.2 接入用户自定义本地 Skill 或 MCP 的现状缺口

1. **契约层枚举死锁**：`src/storage/workspace-contract.ts:11, 24, 35-37` 用 `z.enum(['browser-use', 'research', 'review', 'planning'])` 与固定 4 元组约束 `SkillId` 与 `browserAgentSnapshotSchema.skillIds`，无法存储或校验动态发现的本地 Skill ID。
2. **缺少本地发现与规范解析**：当前未使用 SDK 原生 `loadSkills` / `loadSkillsFromDir`（`dist/core/skills.js:121-403`）及其目录/frontmatter（`name`、`description`、`disable-model-invocation`）校验与冲突诊断；也未按 `formatSkillsForPrompt(..., 'indirect')`（`dist/core/skills.js:278-303`）生成标准 XML 索引。
3. **缺少附属资源读取通道**：Agent Skills 规范允许技能目录内包含 `references/`、`assets/`、`scripts/`（`docs/skills.md:13-40`）。在 `noTools: 'builtin'` 且 `load_skill` 拒绝文件路径的前提下，本地 Skill 无法引用配套文档或脚本。
4. **缺少扩展运行时与信任边界**：
   - `pi-session.ts:172-191` 未使用 `DefaultResourceLoader`，未接入 `createMcpExtension` / `createCodemodeExtension` / `createToolSearchExtension` 与 `session.bindExtensions({})`。
   - 宿主（`src/electron/main.ts`、`src/electron/ipc-actions.ts`）缺少用户级/目录级 `mcp.json` 配置管理、`ProjectTrustStore`（`dist/core/trust-manager.d.ts`）项目信任审批、以及 MCP / Extension 动态工具调用的宿主审计与确认门控（目前 `PeerAction` 仅认识 `plan` / `user_input` / `browser`，`src/core/agent-contract.ts:80-84`）。

---

## 3. 并发与进程隔离机制及 2–4 任务并发瓶颈

### 3.1 现有生命周期与进程隔离架构

- **1 会话 = 1 常驻子进程**：每个任务主会话（`sessionId`）按需通过 `PiHost.openAgent` 启动独立的 Electron `utilityProcess`（`pi-worker.mjs`，`src/electron/main.ts:334-343`），由主进程 `residentProcess`（`src/pi/resident-process.ts:7-88`）与子进程 `residentWorker`（`src/pi/resident-worker.ts:17-85`）一一对应绑定单个 `AgentSession`。空闲 `idleMs`（默认 `10 * 60_000` ms，`src/core/workbench.ts:130, 550-558`）后自动退出。
- **常驻进程池上限已为 4**：`Workbench.#ensure`（`src/core/workbench.ts:473`）已存在 `if (this.#residents.size >= 4) throw new UserError('最多同时运行 4 个 Agent，请先退出空闲 Agent。', 409);`。

### 3.2 放开为 2–4 任务并发的关键瓶颈

| 瓶颈层级 | 精确位置 | 阻塞行为与并发风险 |
| --- | --- | --- |
| **1. Workbench 全局单执行锁（最直接阻塞）** | `src/core/workbench.ts:140-142, 209, 567, 855, 890` | `#hasExecuting()` 判断 `this.#active.size > 0`。`createTask`、`#sendMessage`、离线恢复分支的 `respondToPlan` 与 `respondToRequest` 均在 `#hasExecuting()` 为真时直接报错 `409`。不仅阻止并行执行，**连处于 `waiting`（等待人工确认）的任务因仍持有 `#active` 中的 Promise（`workbench.ts:697, 747-752`），也会锁死所有其他任务创建与运行**。 |
| **2. PiHost 全局设置/认证锁** | `src/core/workbench.ts:134-138`<br>`src/pi/pi-host.ts:54, 60`<br>`src/electron/ipc-actions.ts:50-52` | `Workbench.isBusy()` 在 `#residents.size > 0 \|\| #active.size > 0` 时即返回 `true`，导致哪怕只有空闲常驻进程存活，`selectModel`、`refreshProviders`、`connectProvider`、`disconnectProvider` 等全局设置操作均被锁定。 |
| **3. 浏览器桥接无按任务/标签页隔离（核心共享资源冲突）** | `src/browser/browser-bridge.ts:61, 294-358`<br>`src/browser/browser-peer.ts:109, 142-164`<br>`src/browser/cdp-relay.ts:108-111`<br>`src/core/workbench.ts:592, 676` | `BrowserBridgeServer` 全局共享单 WebSocket 服务，按 `browserSession.attachedTabs`（`Set<number>`）追踪调试会话，**无 `taskId`/`sessionId` 排他归属**：<br>- **同标签页冲突**：`attachDebugger` 幂等跳过（`browser-bridge.ts:323`），而任一任务 turn 结束调用 `closeBrowser()`（`workbench.ts:676` -> `cdp-relay.ts:110` -> `detachDebugger`）会直接断开共享 `tabId` 的调试器，导致另一并发任务崩断；并发 `click`/`fill` 也会互相破坏 ref 与 DOM。<br>- **跨标签页焦点抢占**：`open_tab`/`focus_tab` 会改变浏览器全局前台激活页，多个任务交替 `focus_tab` 会造成界面焦点的相互干扰。 |
| **4. 跨 Worker 共享 `data/pi/` 与用户工作目录** | `src/core/workbench.ts:456-458, 487`<br>`src/pi/pi-agent.ts:34-35`<br>`src/pi/pi-session.ts:268` | 多个 `pi-worker` 共享 `data/pi/`（`auth.json`、`models.json`、`models-cache.json`），虽然 `ModelRuntime` 自带文件锁（`pi-agent.ts:32-35`），但多进程并发 OAuth token 刷新与写入竞争仍需重点压测。此外，目前每个任务目录隔离在 `data/browser-tasks/<sessionId>`（`workbench.ts:457`）；若未来开放用户授权的本地工作目录，多任务并发写入同一目录缺少跨进程文件变更队列（SDK 内置 `withFileMutationQueue` 仅限单进程内）。 |
| **5. 单会话内部串行约束（正常边界）** | `src/pi/resident-process.ts:64`<br>`src/pi/resident-worker.ts:66`<br>`src/pi/pi-session.ts:257`<br>`src/storage/agent-store.ts:173` | 单个 `sessionId` 同一时刻只允许 1 个 active turn；拆解并发时应维持「跨 `sessionId` 并发、单 `sessionId` 内串行」的边界。 |

---

## 4. 存储与契约耦合点，及用户数据/历史用量隔离边界

### 4.1 「单任务绑定固定 Browser Agent」的硬编码耦合点

1. **静态快照与任务参与者契约（`src/storage/workspace-contract.ts`）**：
   - `BROWSER_AGENT_NAME`、`BROWSER_AGENT_INSTRUCTIONS`、`BROWSER_AGENT_TOOL_IDS`、`BROWSER_AGENT_SKILL_IDS` 全为固定常量（`L17-24`）。
   - `browserAgentSnapshotSchema`（`L30-39`）把 `name` 锁定为 `z.literal('Browser Agent')`，将 `toolIds` 强制 `.transform(() => [...BROWSER_AGENT_TOOL_IDS])`，将 `skillIds` 锁定为 4 元组；`taskParticipantSchema`（`L47-50`）直接嵌套该 schema。
   - `taskRecordSchema`（`L41-45`）与 `TaskSummary`（`L58-62`）直接耦合 `primarySessionId`、`browserOutcomeReviewedRunId` 与 `browserOutcomeUncertain`。
2. **任务创建硬编码（`src/storage/workspace-store.ts`）**：
   - `createTask`（`L87-109`）在创建 `workspace_tasks` 时强制生成 1 条绑定 `BROWSER_AGENT_*` 的 `agents` 与 `task_participants` 记录，未为工作目录授权、能力档位（tool profile）或动态技能集预留字段。
3. **事件与交互契约（`src/storage/domain.ts`、`src/storage/agent-store.ts`、`src/core/agent-contract.ts`）**：
   - `eventSchema`（`domain.ts:70-88`）仅有 `browser`（且 `agent-store.ts:214` 校验 `value.browser.workerId !== id`）与 `browserAction`（枚举写死 10 个浏览器工具，`domain.ts:76`），缺少文件读写、Shell 命令、屏幕上下文引用、MCP 调用的结构化事件模型。
   - `PeerAction` / `PeerResult`（`agent-contract.ts:80-93`）仅覆盖 `plan`、`user_input`、`browser`。
4. **SQLite Schema 版本门禁无迁移路径（`src/storage/store.ts`）**：
   - `CURRENT_SCHEMA_VERSION = 8`（`store.ts:8`）；`rejectUnsupported`（`store.ts:18-25`）对任何非 v8 且有表的数据库直接抛 `409` 拒绝启动，尚无 `v8 -> v9+` 增量迁移框架。

### 4.2 保留用户配置、认证与历史用量账本的隔离边界

| 数据资产 | 物理位置与归属 | 隔离机制与 v9+ 演进红线 |
| --- | --- | --- |
| **Pi 设置、认证与模型目录** | `data/pi/settings.json`（`src/pi/pi-host.ts:37`）<br>`data/pi/auth.json`、`models.json`、`models-cache.json`（`src/pi/pi-agent.ts:34-35`）<br>`data/pi/device-id`、`openai-account-models.json`（`src/pi/pi-agent.ts:17, 38`） | **完全独立于 `tasks.sqlite` 之外**，由 `PiHost` 与 `ModelRuntime` 独占管理。任何任务库迁移、任务删除或工作区清理逻辑不得触碰 `data/pi/` 目录。 |
| **伴侣窗与浏览器桥接配置** | `data/bridge.json`（`src/browser/browser-bridge.ts:99`）<br>伴侣窗位置/快捷键配置（`src/electron/main.ts:315-316`） | 独立于任务库；保留用户已配对浏览器凭证与快捷键状态。 |
| **历史用量账本 `usage_records`** | `data/tasks.sqlite` 中的 `usage_records` 表（`src/storage/workspace-store.ts:33-39, 133-197`） | 1. **无外键设计**：表定义刻意**不设**指向 `workspace_tasks`/`agents`/`agent_turns` 的 `FOREIGN KEY`，并冗余快照 `task_title`、`agent_name`、`provider`、`model`、`at`、`data`；`usage()` 通过 `LEFT JOIN workspace_tasks`（`workspace-store.ts:153-155`）保证任务删除后用量仍可查询（`available: false`）。<br>2. **迁移红线**：升至 SQLite v9+ 时**严禁删库重建**，必须在事务内保留 `usage_records` 全量数据与 `PRIMARY KEY(session_id, entry_id)` 幂等键（兼容 `src/storage/saved-session-usage.ts` 与 `Workbench.recover()` 的断电补采机制，`workbench.ts:1070-1080`）。<br>3. **历史会话兼容**：针对旧 `task_participants` 中的 `Browser Agent` 快照 JSON，新 schema 读取层或迁移脚本需将其向后兼容映射为新通用 Agent 能力快照，避免破坏既有任务详情与历史用量关联。 |
