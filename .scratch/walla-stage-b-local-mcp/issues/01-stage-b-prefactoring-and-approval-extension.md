# 01: 阶段 B 前置解耦与通用 `Approval` 扩展（B0）

**What to build:** 完成阶段 B 的前置架构解耦（`S01-11`/`S03-11`、`S02-15`、`S05-12`）与通用 `Approval` 契约/双窗审批卡扩展，使后续的本地文件、受控命令、动态 `Skill` 与共享懒加载 `MCP Server` 四个垂直切片可以直接挂载到干净的宿主接缝而无需再改造核心外壳。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned files**:
  - `src/storage/workspace-contract.ts`（解除 `browserAgentSnapshotSchema` 固定 4 项 `Skill` 与 24 工具硬上限，支持动态 `skillIds`/`toolIds`）
  - `src/storage/domain.ts`（扩展 `approvalEventSchema` 可选结构化详情与 `Folder Grant` 作用域字段）
  - `src/core/agent-contract.ts`（`peerResultSchema` 放行无载荷 `ok: true`；`agentOpenSchema` 预留可选动态技能/工具清单透传字段）
  - `src/core/capability-hub.ts`（`formatContextPrompt` 升级为多源聚合拼接；`resolveArtifactPath` 支持全部适配器）
  - `src/core/intervention-coordinator.ts`（`ApprovalDecision` 与 `answerApproval` 透传可选 `grantScope`）
  - `src/electron/host-permissions.ts`（新建：从 `HostApp` 抽离屏幕/辅助功能/语音权限探针、系统设置跳转及目录/文件选取门禁）
  - `src/electron/host-app.ts` & `src/electron/main.ts`（`HostOs` 增加 `trashItem`、`showOpenDialog`、`safeStorage` 三个薄原语；接入 `host-permissions.ts`）
  - `src/electron/contract.ts` & `src/electron/ipc-actions.ts`（`respondToTaskApproval` 接受可选 `grantScope`）
  - `src/renderer/companion/IslandApprovalCard.tsx` & `src/renderer/workbench/InterventionPanel.tsx`（渲染可选 `detailLines`/`sandboxWarning` 与 `Folder Grant` 卡内默认「仅本次任务」可切「长期授权」作用域切换）
  - `src/renderer/settings/CommandsSkillsMcpSection.tsx`（新建极薄分组壳，占位挂接后续 04/05/06 三个独立区块）
  - 对应单测与契约测试（`test/contracts.test.ts`、`test/electron-ipc.test.ts`、`test/workspace.test.ts`、`test/ui/`）
- **Untouched areas**: 不引入 `@modelcontextprotocol/sdk`，不创建本地文件/命令/技能/MCP 具体能力实现，不修改 SQLite schema（维持 `v9`），不放宽 `src/electron/csp.mjs`。

**Canonical contracts (when shared across tickets):**
- `browserAgentSnapshotSchema`（`src/storage/workspace-contract.ts`）：
  - `skillIds`: `z.array(z.string().trim().min(1).max(100)).max(128)`（不再限制为 4 项硬编码枚举，内置 4 项仍作为 `BUILTIN_SKILL_IDS` 导出）
  - `toolIds`: `z.array(z.string().trim().min(1).max(160)).min(1).max(128)`（允许静态内置工具与 `mcp__<server>__<tool>` 动态工具；读取历史 `'Browser Agent'` 快照仍兼容归一）
- `peerResultSchema`（`src/core/agent-contract.ts`）：
  - `{ kind: 'capability', ok: true, data?: unknown }` 合法（无 `error` 且 `data` 可省略）；`ok: false` 时仍强制存在 `error` 且无 `data`。
- `approvalEventSchema`（`src/storage/domain.ts`）：在既有字段基础上新增向后兼容可选字段（严格 `.strict()`）：
  - `detailLines?: string[]`（最多 12 行，每行 ≤ 300 字符）
  - `sandboxWarning?: string`（≤ 300 字符，用于无 OS 沙箱降级高亮）
  - `grantScopeOptions?: ('task' | 'persistent')[]`（仅 `Folder Grant` 审批携带）
  - `grantedScope?: 'task' | 'persistent'`（审批通过后的终态记录）
- `ApprovalDecision`（`src/core/intervention-coordinator.ts`）：`{ approved: boolean; grantScope?: 'task' | 'persistent'; cancelled?: boolean; reason?: string }`
- `HostOs`（`src/electron/host-app.ts` / `src/electron/main.ts`）新增 3 个薄原语：
  - `trashItem(filePath: string): Promise<void>`
  - `showOpenDialog(options: { title?: string; properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> }): Promise<string[]>`
  - `safeStorage: { isEncryptionAvailable(): boolean; encryptString(plain: string): Buffer; decryptString(encrypted: Buffer): string }`

## Acceptance Criteria

- [x] `browserAgentSnapshotSchema` 接受超过 4 个动态 `skillIds` 与超过 24 个含 `mcp__server__tool` 格式的 `toolIds`；历史 `'Browser Agent'` 快照读取保持 100% 向后兼容；超限或空字符串仍被 Zod 拒绝。
- [x] `CapabilityHub.formatContextPrompt` 在传入复合上下文（同时包含浏览器目标与其他能力上下文）时按注册顺序拼接全部非空段落，不再命中首个适配器就提前短路。
- [x] `peerResultSchema` 接受 `{ kind: 'capability', ok: true }`（无 `data`）以及 `{ kind: 'capability', ok: true, data: ... }`，仍拒绝 `{ kind: 'capability', ok: true, error: ... }` 与 `{ kind: 'capability', ok: false }`（缺 `error`）。
- [x] `HostApp` 中既有屏幕录制、辅助功能与语音权限探针及系统设置跳转已迁入 `src/electron/host-permissions.ts`，既有 IPC 通道行为与错误码零回归；`HostOs` 暴露 `trashItem`、`showOpenDialog` 与 `safeStorage` 并在假 `HostOs` 测试桩中可用。
- [x] 常规高危 `Approval`（无 `grantScopeOptions`）在灵动岛 `IslandApprovalCard` 与工作台 `InterventionPanel` 中严格只显示「批准本次 / 拒绝」两按钮；携带 `grantScopeOptions: ['task', 'persistent']` 的 `Approval` 默认选中「仅本次任务」，切为「长期授权」后 `respondToTaskApproval` 传递 `grantScope: 'persistent'` 且落库事件记录 `grantedScope`；拒绝时忽略 `grantScope`；应用崩溃/重启后既有审批仍返回 `409 UserError`。
- [x] 携带 `detailLines` 或 `sandboxWarning` 的审批卡在深浅双主题下清晰展示，且 `test/contracts.test.ts` 对全部更新后的 Zod schema `.strict()` 递归校验全绿。
- [x] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `node --test test/contracts.test.ts test/electron-ipc-channels.test.ts test/workspace-store.test.ts test/electron-ipc.test.ts`

## Implementation Notes

| ID | 变更 | 测试证据 |
| --- | --- | --- |
| `S01-11` / `S03-11` 动态技能与工具快照 | `BUILTIN_SKILL_IDS` + 有界 `skillIdSchema`/`toolIdSchema`；`browserAgentSnapshotSchema` 只归一化历史 `Browser Agent`，WALLA 动态 id（含 `mcp__server__tool`）原样保留 | `test/contracts.test.ts`「browserAgentSnapshotSchema 接受动态 skillIds/toolIds，历史 Browser Agent 快照仍归一化」；`test/workspace-store.test.ts`「动态 Skill 与 mcp__server__tool 工具快照原样落库并投影」；既有「旧版 SQLite task_participants 快照向下兼容」 |
| `S02-15` 多源 `CapabilityHub` | `formatContextPrompt` 注册序聚合（单源字节不变）；`prepareRunAttachments` 合并 images/events/consumedIds 且任一 ephemeral 即整轮内存；`resolveArtifactPath` 逐适配器解析并保持 403；`ScreenCapability` 对非图片 id 返回 `null` | `test/workspace.test.ts`「CapabilityHub：多源上下文按注册顺序拼接、附件合并、产物路径逐适配器解析」；`test/screen-capability.test.ts`「非图片附件交给其他能力认领，混合未知编号仍按 404 fail-closed」 |
| `peerResultSchema` 无载荷成功 | `ok: true` 允许省略 `data`；仍拒绝 `ok: true + error`、`ok: false` 缺 `error`、失败带 `data`；Workbench 在 `outcome.data === undefined` 时省略 `data` 键 | `test/contracts.test.ts`「peerResultSchema 允许无载荷成功…」；Workbench 侧无生产适配器会返回 `undefined data`，该分支以契约测试 + `peerResultSchema` 解析兜底（无公开注入点，未造私有 seam） |
| `S05-12` 宿主权限与 `HostOs` | 新建 `host-permissions.ts`：屏幕录制/麦克风/语音 TCC 探针、系统设置深链、原生 `showOpenDialog` 门禁；`main.ts` 只注入 Electron 原语；`HostOs` 增加 `trashItem`/`showOpenDialog`/`safeStorage` 并接入 `shell.trashItem`/`dialog`/`safeStorage` | `test/host-permissions.test.ts` 全 4 条；`test/electron-ipc.test.ts` 全部既有 Host IPC 用例 + 假 `HostOs` 编译提供三原语；`test/electron-screen-e2e.test.ts` 假 `HostOs` |
| `Approval` 扩展 | `approvalEventSchema` 新增 `detailLines`/`sandboxWarning`/`grantScopeOptions`/`grantedScope`；`answerApproval` 校验范围是否被提供、拒绝时忽略、通过时落库 `grantedScope`；IPC 透传 `grantScope` | `test/contracts.test.ts`「approvalEventSchema 兼容历史事件…」；`test/workspace.test.ts`「Folder Grant 审批作用域…」；`test/electron-ipc.test.ts`「respondToTaskApproval 透传可选 grantScope…」；既有重启 409 用例 |
| 双窗审批卡 | 两卡渲染 `detailLines`/`sandboxWarning`；仅 `['task','persistent']` 显示作用域切换并默认「仅本次任务」；常规审批仍只有「批准本次 / 拒绝」 | `test/ui/island-cards.test.tsx` 两条 Folder Grant + 既有普通审批；`test/ui/workbench.test.tsx` Folder Grant 用例 + 既有普通审批（新增无作用域按钮断言） |
| 设置页薄壳 | 新建 `CommandsSkillsMcpSection` 并接入 `commands-skills-mcp`；`local-files` 占位未动；无控件、无嵌套卡片 | `test/ui/settings.test.tsx`「本地文件仍展示即将推出…」；`npm run check:ui`（含 smoke 标签与字号/间距护栏） |

### Deviations / notes

- 辅助功能权限探针与设置跳转原本只存在于 `src/desktop/desktop-os-port.ts`（经 macOS helper 的 `open_target`），不在 `host-app.ts`/`main.ts`。为保持既有 helper 行为与 IPC 错误码零回归，本次未搬迁该路径；`host-permissions.ts` 导出 `SYSTEM_SETTINGS_URLS.accessibility` 作为后续统一深链常量。屏幕录制、麦克风、语音识别探针与设置跳转已全部迁入。
- `CapabilityPreparedAttachments` 新增可选 `events` 数组以承载多适配器事件；`event` 仍为首个事件，`ScreenCapability` 返回结构不变。
- `agentOpenSchema` 的 `skillIds`/`toolIds` 仅为后续工单预留透传字段，本轮执行会话仍以持久化 `TaskParticipant` 快照为准。
