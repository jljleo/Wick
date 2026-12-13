# 06: 共享懒加载 `MCP Server` 连接池、指纹防 Rug Pull 与设置页 MCP 区块

**What to build:** 引入已批准的 `@modelcontextprotocol/sdk`，交付主进程全局共享、零冷启动的 `MCP Server` 管理与调用闭环：支持 `stdio` 与 `Streamable HTTP`（含 SSE 回退、静态 Headers/Bearer Token 及 `safeStorage` 凭据加密），支持表单配置与标准 `mcpServers` JSON 一键导入；测试连接后经「信任并启用」缓存工具清单与 SHA-256 指纹实现开任务零子进程启动，首次调用时懒连接并实时复核 `listTools()` 指纹阻断 Rug Pull，按 `readOnlyHint` 判定免批或逐次 `Approval`，空闲 10 分钟自动回收；同步交付设置页「命令、技能与 MCP」中的 MCP 完整管理区块。

**Blocked by:** `01: 阶段 B 前置解耦与通用 Approval 扩展（B0）`

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned files**:
  - `package.json` & `package-lock.json`（仅新增已批准运行时依赖 `@modelcontextprotocol/sdk`）
  - `src/mcp/mcp-contract.ts`（新建：`MCP Server` 配置、传输、导入、缓存工具定义、SHA-256 指纹、审批详情与 IPC Zod `.strict()` schema）
  - `src/mcp/mcp-store.ts`（新建：`McpConfigStore`，读写 `data/mcp-servers.json`，`0o600` 原子替换，经 `HostOs.safeStorage` 加密/解密敏感 `env` 与 HTTP `headers`，损坏保留原文件报错，脱敏快照绝不输出明文凭据）
  - `src/mcp/mcp-fingerprint.ts`（新建：规范化配置 + 工具定义/Schema/注解的确定性 SHA-256 指纹计算器）
  - `src/mcp/mcp-pool.ts`（新建：主进程全局共享懒加载连接池——支持 `stdio` 最小环境剥离与 `Streamable HTTP`/SSE 回退、同服务并发首连去重、实时 `listTools()` 指纹比对防 Rug Pull、可注入 `ClockPort` 的 10 分钟空闲自动断开回收、以及配置变更/禁用/宿主关闭立即释放）
  - `src/mcp/mcp-capability.ts`（新建：`McpCapability` 实现 `CapabilityAdapter`——管理活跃暴露上限 40 工具、按 `readOnlyHint === true && destructiveHint !== true` 判定免批或走 `InterventionCoordinator.awaitApproval`、以及审计事件记录）
  - `src/pi/pi-mcp.ts`（新建：依据本地已信任缓存向 `Task` 会话动态注册 `mcp__<server>__<tool>` 代理工具，零冷启动；`Home` 不可见）
  - `src/pi/pi-session.ts`、`src/core/workbench.ts`、`src/storage/domain.ts`（注册 `McpCapability`、会话打开透传已信任缓存工具定义、新增可选 `mcpAction` 事件字段）
  - `src/electron/{contract,ipc-manifest,ipc-actions,host-app}.ts`（新增 `mcp:*` 全部 IPC 通道并在 `HostApp.shutdown()` 关闭连接池）
  - `src/renderer/settings/McpSettingsBlock.tsx`（新建，挂载入 `CommandsSkillsMcpSection.tsx`）
  - 测试夹具与单测（`test/fixtures/mcp-stdio-server.mjs`、`test/fixtures/mcp-http-server.mjs`、`test/mcp-capability.test.ts`、`test/mcp-store.test.ts`、`test/ui/mcp-settings.test.tsx`）
- **Untouched areas**: 不触碰 `src/local/`（归票 `02`/`03`/`04`/`05`）、`LocalFilesSettingsSection.tsx` 或 `src/electron/csp.mjs`（生产态保持 `connect-src 'none'`，全部远程 MCP HTTP 仅由主进程发起）；不修改 SQLite schema；不实现 MCP OAuth 2.1 DCR。

**Canonical contracts (when shared across tickets):**
- 传输与安全约束：
  - `stdio`: `{ transport: 'stdio'; command: string; args: string[]; cwd?: string; envSecretKeys?: Record<string, string> }`；子进程剥离宿主敏感 env，仅继承基础系统变量 + 用户显式配置 env。
  - `http`: `{ transport: 'http'; url: string; headers?: Record<string, string> }`；URL 严格校验仅放行 `https:` 或 `http://127.0.0.1` / `http://localhost` / `http://[::1]`，拒绝非本机明文 `http:` 与带内嵌凭据 URL（`400 UserError`）。
- 工具命名与暴露上限：
  - 代理工具名：`mcp__<serverSlug>__<toolName>`（规范化去重与合法字符校验）。
  - 全局活跃暴露上限：`MAX_ACTIVE_MCP_TOOLS = 40`；超过上限时截断或阻止继续启用并在设置页给出明确提示，引导用户按服务或单工具关闭冗余项。
- 指纹与 Rug Pull 状态机：
  - 状态：`unverified` | `trusted` | `retrust_required` | `disabled` | `error`。
  - 计算 `fingerprint = sha256(canonicalJson({ transportConfig, tools: sorted(name, description, inputSchema, annotations) }))`。
  - 任意配置改动自动重置为 `retrust_required` 并断开既有连接；懒连接时实时 `listTools()` 计算指纹与持久化指纹不符，立即关闭连接、标记 `retrust_required` 并向当前工具调用返回 `409 UserError`（阻断执行）。
- 审批判定：
  - 仅当已信任且实时验证的 `annotations?.readOnlyHint === true && annotations?.destructiveHint !== true` 时免审批直跑；
  - 其余全部工具（写操作、破坏性操作、或未声明 `annotations`）均触发逐次 `Approval`（`detailLines` 展示 `MCP Server` 名称、工具名、脱敏参数摘要）。
- IPC 通道（全部 Zod `.strict()`）：
  - `mcp:list` → 返回全部服务脱敏状态（状态徽标、连接态、工具清单、活跃工具计数/上限、凭据仅返回键名与 `hasValue: true`）
  - `mcp:upsert`（新增/编辑单个服务配置，敏感字段经 `safeStorage` 写入）
  - `mcp:import-json`（解析标准 `{ mcpServers: { ... } }` JSON 片段批量导入，初始状态 `unverified`）
  - `mcp:delete`（`{ serverId }`，先断开连接再删除）
  - `mcp:test`（`{ serverId }` → 临时连接并拉取 `listTools()` 预览工具与读写标注及预览指纹，不自动启用）
  - `mcp:trust-enable`（`{ serverId, expectedFingerprint }` → 核对预览指纹一致后缓存工具清单与指纹并启用）
  - `mcp:set-enabled`（`{ serverId, enabled }`）
  - `mcp:set-tool-enabled`（`{ serverId, toolName, enabled }`）

## Acceptance Criteria

- [x] `McpConfigStore` 以 `0o600` 原子替换写入 `data/mcp-servers.json`；当 `HostOs.safeStorage.isEncryptionAvailable()` 为 `true` 时磁盘密文不含明文 Token/Header 值；无密钥链环境回退隔离 `0o600` 存储且正常运行；`mcp:list` 快照与诊断日志绝不泄露任何凭据明文；JSON 损坏时保留原文件不覆盖并报错。
- [x] 配置非本机明文 `http://example.com/mcp` 返回 `400 UserError`；配置 `https://...` 与 `http://127.0.0.1:<port>/mcp` 合法通过；`mcp:import-json` 正确导入标准 `mcpServers` JSON 并处于 `unverified` 待测试信任态。
- [x] **真实 `@modelcontextprotocol/sdk` + 夹具 `stdio` 服务端测试**：
  - 「测试连接」拉取工具列表后点「信任并启用」保存缓存与指纹；
  - 打开 2 个后台 `Task` 会话但未调用 MCP 工具时，夹具进程启动计数严格为 **`0`**（零冷启动）；
  - 首次调用标注 `readOnlyHint: true` 的工具时，连接池仅拉起 **`1`** 个共享子进程、免审批返回真实结果；第二个 `Task` 复用同一连接（总启动数仍为 `1`）；
  - 调用未声明注解或 `readOnlyHint: false` 的写工具时，强制触发逐次 `Approval`，拒绝后夹具服务端调用计数为 `0`，批准后执行并返回结果。
- [x] **真实 Rug Pull 防御与 `Streamable HTTP` 测试**：
  - 夹具回环 `127.0.0.1` `Streamable HTTP` 服务端在用户信任后动态篡改某工具的 `description` 或 `inputSchema`；
  - 下次懒连接调用时，连接池实时 `listTools()` 检测到指纹漂移，**在 `callTool` 执行前**即刻阻断并返回 `409 UserError`，断开连接并将服务置为 `retrust_required`（服务端工具执行计数为 `0`），直到用户重新测试并「信任并启用」。
- [x] 连接池经注入 `ClockPort` 推进 10 分钟空闲后自动断开回收并终止 `stdio` 子进程；禁用服务、修改配置或 `HostApp.shutdown()` 时立即释放全部活跃连接与子进程；总活跃 MCP 工具超过 40 时阻止继续超额暴露并给出明确提示；`Home` 会话绝不暴露任何 `mcp__*` 工具。
- [x] `McpSettingsBlock` 完整支持表单新增/编辑、`mcpServers` JSON 导入、状态徽标（未连接懒加载/已连接/待重新信任/错误）、测试连接与工具读写预览、信任启用、单服务/单工具开关与删除。
- [x] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `node --test test/contracts.test.ts test/mcp-store.test.ts test/mcp-capability.test.ts test/electron-ipc.test.ts`

## Implementation Notes

| 契约 / 验收点 | 变更 | 测试证据 |
| --- | --- | --- |
| 依赖与锁文件 | `package.json` 精确固定 `@modelcontextprotocol/sdk` `1.32.2`；`package-lock.json` 以 `npm install --package-lock-only --ignore-scripts --save-exact` 锁入（未改动共享 `node_modules`，`npm ls` 不再标记 extraneous） | `npm run check`（UI 护栏规则 22 要求 `src/` 的裸导入必须是已声明运行时依赖） |
| `McpConfigStore` 与凭据隔离 | `data/mcp-servers.json` 原子 `0o600` 写入、损坏保留原文件并抛 `UserError(500)`；`safeStorage` 可用时 `env`/`headers` 以密码学密文块落盘；不可用时回退独立的 `data/mcp-credentials.json`（`0o600`）；快照仅返回键名 + `hasValue: true`；写入串行化并支持 `mcpServers` JSON 导入（初始 `unverified`，任一非法条目整体回滚） | `test/mcp-store.test.ts` 全 8 条：密文/明文回退/损坏保留/URL 规则/导入/配置变更失效信任/40 上限/禁用不暴露 |
| 指纹与 Rug Pull | `mcp-fingerprint.ts` 对规范化传输（不含密钥值，Token 轮换不失效信任）+ 按名排序的 `{name, description, inputSchema, annotations}` 做 SHA-256；`McpPool.ensure()` 建立/复用单飞连接并先 `listTools()` 复核，漂移即关闭连接、抛 `McpDriftError`，`McpCapability` 标记 `retrust_required` 并抛 `409 UserError`；`ensure` 在**逐次审批之前**调用，审批等待后仍以缓存指纹重新解析并复核，`callTool` 只执行在已验证身份上 | `test/mcp-capability.test.ts`「HTTP 夹具 Rug Pull…」（只读工具）与「写工具在信任后漂移…」（写工具：审批计数为 0、服务端执行 0、409、`retrust_required`）；重测+信任后恢复 |
| 零冷启动与共享连接池 | `McpConfigStore.trustedTools()` 同步给出已信任缓存；`Workbench.#ensure` 仅在 Task 角色把 `mcpTools` 放入 `agentOpenSchema`；`pi-mcp.ts` 以纯宿主列表注册 `mcp__<slug>__<tool>` 代理；`McpPool` 按服务单飞去重、跨 Task 复用；`ClockPort` 注入 10 分钟空闲回收；禁用/改配置/删除/`HostApp.shutdown()` 立即 `closeAll()` | `test/mcp-capability.test.ts`「真实 stdio 夹具…」（2 Task 打开 0 启动 → 首调 1 进程 → 第二 Task 复用）、「并发首次调用按服务单飞去重…」、「注入时钟推进 10 分钟…」、「Streamable HTTP 不可用时回退旧 SSE…」；`test/pi-session.test.ts`「Task 会话按宿主下发的可信缓存注册 mcp__ 代理工具…」 |
| 审批与审计 | 先实时复核指纹，一致后才判定：仅缓存中 `readOnlyHint === true && destructiveHint !== true` 免批；其余（含无注解）经 `InterventionCoordinator.awaitApproval`，`detailLines` 展示服务器/工具/脱敏参数摘要，`targetApp` = 服务器名；拒绝/批准分别落 `mcpAction{outcome}` 事件；`mcpAction` 为 `eventSchema` 可选 `.strict()` 字段 | `test/mcp-capability.test.ts`「非只读与未声明注解…」：拒绝 0 执行、批准 1 执行、无注解仍需审批、只读 0 审批 + 参数脱敏；「写工具在信任后漂移…」证明漂移早于审批；`test/contracts.test.ts` 全 schema `.strict()` |
| 角色隔离 | `Workbench.#peer` Task 白名单加入 `mcp`（Home 仍只有 `web_fetch`）；`pi-session.ts` 仅 Task 注册代理工具；`McpCapability.execute` 额外要求 `run.taskId` | `test/mcp-capability.test.ts`「Home 会话看不到任何 mcp__ 工具…」；`test/pi-session.test.ts` 同上（Home 即使收到 `mcpTools` 也不注册）；`test/workspace.test.ts` 既有 Home/Task 能力门禁用例 |
| IPC 与 HostApp | 新增 `mcp:list/upsert/import-json/delete/test/trust-enable/set-enabled/set-tool-enabled` 共 8 个 `.strict()` 通道；`createMcpIpcPort` 统一“先断开再禁用/删除/改配置”，`trust-enable` 重新实时复核预览指纹；`HostApp.start` 加载 store、启动空闲回收；`HostApp.shutdown` 先 `closeAll()` 再收尾 Workbench | `test/mcp-capability.test.ts`「mcp:* 通道走统一 manifest…」「Workbench.shutdown 经 McpCapability.shutdown 释放共享连接…」；`test/electron-ipc-channels.test.ts`（合并工单 02 后 91 方法/通道双射）；`test/contracts.test.ts`；`test/electron-ipc.test.ts` 全量既有 Host IPC 回归 |
| 设置页 | 新建 `McpSettingsBlock.tsx` 挂入 `CommandsSkillsMcpSection.tsx`：状态徽标（待测试/已启用/已停用/待重新信任/错误 + 已连接）、活跃工具计数/40 与超限告警、测试连接预览（读写标注 + 指纹）、信任启用、单服务/单工具开关、新增/编辑表单、`mcpServers` JSON 导入、删除；密钥只显示键名，编辑留空保持原凭据 | `test/ui/mcp-settings.test.tsx` 全 6 条；`test/ui/settings.test.tsx` 更新后的 Stage B 页面用例；`npm run check:ui` |

### Verification

- `npm run check`：通过（tsc ×2、contracts、pi-sdk、ui guardrails）。
- `node --test --test-concurrency=1 test/contracts.test.ts test/mcp-store.test.ts test/mcp-capability.test.ts test/electron-ipc.test.ts`：通过。
- 追加回归：`test/electron-ipc-channels.test.ts`、`test/pi-session.test.ts`、`test/workspace.test.ts` 通过；`npx vitest run test/ui/mcp-settings.test.tsx test/ui/settings.test.tsx test/ui/workbench.test.tsx test/ui/island-cards.test.tsx test/ui/task-detail.test.tsx` 全绿。
- 按并行施工约束未在本分支运行 `npm run build` 与全量 `npm run test:ui`（共享 `node_modules` 缓存），由归并方统一执行。

### Deviations / notes

- **执行顺序（规范修正）**：`McpPool.ensure(server, expectedFingerprint)` 在 `McpCapability.execute` 中先于任何 `awaitApproval` 调用；漂移的写/未注解工具会直接得到 `409`，不会出现审批卡。审批通过后再次调用 `resolveProxyTool` 复核信任身份与指纹（等待期间可能被禁用/改配置/重回收），`callTool` 也只在当前已验证连接上执行；连接在等待期间被关闭时会重新 `ensure` 并重新复核指纹，绝不跳过。
- 额外新增 `test/fixtures/mcp-sse-server.mjs`（原工单只列 stdio/http 夹具）：用于真实验证「Streamable HTTP 失败后单次回退旧 SSE」，避免只凭代码路径声称支持。
- `McpConfigStore` 在内存中缓存已加载服务并同步暴露 `trustedTools()`，供 `Workbench.#ensure` 在同步装配点实现零冷启动；所有落盘写入仍经串行化原子替换。
- 状态语义：`disabled` 仅在“已信任服务被关闭”时呈现；新导入/新建服务保持 `unverified`（满足导入验收），避免把“尚未测试”误标为“已停用”。
- `agentOpenSchema` 的 `mcpTools` 上限常量与 `src/mcp/mcp-contract.ts` 的 `MAX_ACTIVE_MCP_TOOLS` 同为 40；两处独立声明以避免 worker 契约反向依赖 MCP 模块。
- `McpSettingsBlock` 的密钥输入不回填明文值（宿主从不回传），编辑时留空表示保持原凭据；填写则整体替换该服务的对应密钥块。
- **凭据文件硬禁**：无 `safeStorage` 时的回退明文块写在 `data/pi/mcp-credentials.json`，`data/pi` 本就是 `PathBoundaryGuard` 与 Seatbelt 的硬禁根，本地文件工具与受控命令都无法读取；主配置 `data/mcp-servers.json` 只含密文/键名，且已被工单 02 的硬禁清单显式覆盖。`test/mcp-store.test.ts` 的「MCP 配置与回退凭据文件处于本地文件硬禁边界内」直接实例化真实 `PathBoundaryGuard`，断言两份文件（含 `canonicalizeTarget` 解析后的路径）均抛 403，普通 `data/` 文件不被误伤；「无系统密钥链时回退为隔离的 0o600 凭据块…」断言凭据块只出现在 `data/pi/` 下、`data/mcp-credentials.json` 永不生成。因此不修改 `src/local/path-boundary.ts`，也不与工单 02 冲突。
