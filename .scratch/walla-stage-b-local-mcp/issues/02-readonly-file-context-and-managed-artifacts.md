# 02: 只读本地文件 `Context` 拖拽透传与受管 `Artifact` 目录

**What to build:** 让用户能把非图片本地文件或文件夹拖入灵动岛或工作台输入区作为只读 **`Context`**，`Home` 可轻量只读查看并在派发/续接后台 `Task` 时原样透传；每个后台 `Task` 获得可写的受管 **`Artifact`** 目录（`data/artifacts/<taskId>/`）与只读/受管目录文件工具，同时建立全仓库唯一的 `realpath` 路径与硬禁凭据守卫以及 `data/local-capabilities.json` 原子配置存储。

**Blocked by:** `01: 阶段 B 前置解耦与通用 Approval 扩展（B0）`

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned files**:
  - `src/local/local-contract.ts`（新建：路径守卫错误码、本地能力设置 Zod `.strict()` schema、文件 `Context` 与文件动作事件 schema）
  - `src/local/path-boundary.ts`（新建：`PathBoundaryGuard`——规范化 `realpath`、防符号链接逃逸、过宽根目录黑名单、硬禁凭据路径二次强检）
  - `src/local/local-preferences.ts`（新建：`LocalCapabilitiesPreferences`，读写 `data/local-capabilities.json`，`0o600` 原子替换，损坏保留原文件报错）
  - `src/local/local-file-capability.ts`（新建：`LocalFileCapability` 核心——受管 `data/artifacts/<taskId>/`、只读文件 `Context` 暂存与绑定、`fs_list`/`fs_read`/`fs_search` 以及受管目录内的 `fs_write`/`fs_edit`/`fs_move`）
  - `src/pi/pi-local-files.ts`（新建：本地文件 Pi 工具定义；`Home` 仅装配只读文件 `Context` 工具，`Task` 装配完整文件工具）
  - `src/pi/pi-session.ts`、`src/core/workbench.ts`、`src/storage/domain.ts`（新增可选 `fileContext` / `localFileAction` 事件字段、`taskDispatch.sourceFileContextIds` 透传、`deleteTask` 隔离区清理 `data/artifacts/<taskId>/`）
  - `src/electron/{contract,ipc-manifest,ipc-actions,host-app}.ts`（新增文件 `Context` 暂存/取消/选取 IPC，扩展 `sendHomeMessage`/`sendTaskMessage`/`interveneTask` 可选 `stagedFileContextIds`）
  - `src/renderer/companion/IslandDropZone.tsx`、`src/renderer/workbench/TaskComposer.tsx`、`src/renderer/components/FileContextBar.tsx`（新建）、`src/renderer/store/app-store.ts`（支持非图片文件/目录拖入与可移除只读 `Context` Chip）
- **Untouched areas**: 不实现 `Folder Grant` 写入审批/持久化 UI、覆写前备份或 `fs_trash`（归票 `03`）；不实现受控命令（归票 `04`）、动态 `Skill`（归票 `05`）或 `MCP Server`（归票 `06`）。

**Canonical contracts (when shared across tickets):**
- `LocalCapabilitiesSettings`（`data/local-capabilities.json`，`version: 1`，`.strict()`）：
  - `version: 1`
  - `folderGrants: Array<{ id: string; path: string; addedAt: string }>`
  - `commandsEnabled: boolean`（默认 `true`）
  - `externalSkillDirs: Array<{ id: string; path: string; addedAt: string }>`
  - `disabledSkillIds: string[]`
- `PathBoundaryGuard`（`src/local/path-boundary.ts`）导出方法供 `03`/`04`/`05` 复用：
  - `canonicalizeTarget(rawPath: string): Promise<{ canonicalPath: string; exists: boolean; isDirectory: boolean }>`
  - `assertNotHardBlocked(canonicalPath: string): void`（命中 `~/.ssh`、`~/.aws`、`~/.gnupg`、`~/.kube`、`~/Library/Keychains`、`/System`、`/Library`、`/etc`、`/private/etc`、`data/pi/auth.json`、`data/bridge.json`、`data/mcp-servers.json`、`data/backups/` 或 `.env`/`.env.*`（豁免 `.env.example`/`.env.sample`）时抛 `403 UserError`）
  - `assertGrantableRoot(canonicalPath: string): void`（拒绝 `/`、`/Users`、`~`、`/System`、`/Library`、`/Applications` 及 WALLA `data/`，抛 `400 UserError`）
  - `isWithinRoot(canonicalPath: string, canonicalRoot: string): boolean`
- 文件 `Context` IPC：
  - `stageFileContext`（`local:stage-file-context`）：入参 `{ scope: 'companion' | 'workbench' | 'task'; taskId?: string; paths: string[] }`（上限 20 项）→ 返回 `{ items: StagedFileContextView[]; rejected: Array<{ path: string; reason: string }> }`
  - `discardFileContext`（`local:discard-file-context`）：入参 `{ id: string }`
  - `pickLocalFiles`（`local:pick-files`）：调用 `HostOs.showOpenDialog` 选择文件/目录并暂存
- `LocalFileCapability` 工具与分页上限：
  - `fs_read`：默认/上限 `256 KiB` 或 `500` 行，支持 `{ path, offsetLine?, limitLines? }`；非文本二进制（含 NUL 字节或非 UTF-8 二进制扩展）返回 `{ kind: 'binary', sizeBytes, mimeGuess, summary }` 而不吐乱码。
  - `Home` 角色仅暴露只读文件 `Context` 工具，绝不注册写/删/命令/MCP 工具，且永不触发 `Approval`。

## Acceptance Criteria

- [ ] `PathBoundaryGuard` 对指向硬禁路径（`~/.ssh`、`.env`、`.env.local`、`data/pi/auth.json`、`data/mcp-servers.json`、`data/backups/`）的直接路径与符号链接逃逸路径均抛出 `403 UserError`；对 `.env.example` 正常放行。
- [ ] `LocalCapabilitiesPreferences` 以 `0o600` 同目录临时文件 + `rename` 原子写入 `data/local-capabilities.json`；当文件损坏时保留原文件不覆盖并抛出明确错误，不静默清空配置。
- [ ] 向 `IslandDropZone` 或 `TaskComposer` 拖入混合图片与非图片文件/目录时：图片继续走既有 `ScreenCapability` 暂存，非图片文件/目录经 `stageFileContext` 呈现为可移除的只读 `Context` Chip；单条消息超过 20 项返回 `400 UserError`；硬禁路径文件被拒绝并在 `rejected` 中明示原因。
- [ ] `Home` 发送携带 `stagedFileContextIds` 的消息时，可调用只读工具读取附带文件/目录并在 `<runtime_context>` / `contextPrompt` 中看到已校验路径；当 `Home` 调用 `dispatch_tasks` 或 `continue_task` 时，所附文件 `Context` 自动透传至目标后台 `Task` 无需用户重新拖入；`Home` 尝试越界读取未附带路径或任何写入动作均返回 `403 UserError` 且不产生 `Approval`。
- [ ] 后台 `Task` 可在受管 `data/artifacts/<taskId>/` 内执行 `fs_write` / `fs_edit` / `fs_move` / `fs_list` / `fs_read` / `fs_search`；读取大文本正确按 256 KiB / 500 行截断分页，读取二进制文件返回元信息；`deleteTask` 经同盘隔离区清理 `data/artifacts/<taskId>/` 且在 SQLite 删除失败时回滚，绝不触碰用户原目录或 `data/pi/*` / `usage_records`。
- [ ] `CapabilityHub.resolveArtifactPath` 能安全解析受管 `Artifact` 文件路径（校验归属、普通文件与 `realpath` 边界，拒绝 `..` 与符号链接逃逸并返回 `403`）。
- [ ] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `node --test test/contracts.test.ts test/local-file-capability.test.ts test/workspace.test.ts test/electron-ipc.test.ts`

## Implementation Notes

| AC | Evidence (file / test) | Result |
| --- | --- | --- |
| 硬禁路径（`~/.ssh`、`.env`、`data/pi/auth.json`、`data/mcp-servers.json`、`data/backups/`）与符号链接逃逸均 403，`.env.example`/`.env.sample` 放行 | `src/local/path-boundary.ts`；`test/local-file-capability.test.ts` → `PathBoundaryGuard 拒绝凭据与 .env 的直接路径…` / `…符号链接逃逸…` | pass |
| `data/local-capabilities.json` `0o600` 原子替换；损坏文件保留原文件并抛 500 | `src/local/local-preferences.ts`；`test/local-file-capability.test.ts` → `LocalCapabilitiesPreferences 原子写入 0o600…` | pass |
| 混合拖入图片/非图片：图片继续走 ScreenCapability，普通文件成为可移除只读芯片；>20 项 400；硬禁文件进入 `rejected` | `FileContextBar.tsx`、`IslandDropZone.tsx`、`app-store.ts`；`test/ui/file-context.test.tsx`、`test/ui/companion.test.tsx`、`test/ui/island-drawer.test.tsx`；adapter 上限见 `test/local-file-capability.test.ts` | pass |
| Home 携带 `stagedFileContextIds` 只读读取已附带 Context；`dispatch_tasks`/`continue_task` 原样透传；越界读取/任何写入 403 且零 Approval | `LocalFileCapability` 路由守卫、`Workbench` 角色/工具边界；`test/workspace.test.ts` → 三条 Stage B Home/Task 测试；`test/contracts.test.ts` → 本地文件工具角色边界 | pass |
| Task 在 `data/artifacts/<taskId>/` 内 `fs_write/fs_edit/fs_move/fs_list/fs_read/fs_search`；256 KiB/500 行分页；二进制元信息；`deleteTask` 隔离清理并回滚 | `src/local/local-file-capability.ts`；`test/local-file-capability.test.ts` → `Task 在 data/artifacts…` / `fs_read 以 256 KiB…`；`test/workspace.test.ts` → `后台 Task 在 data/artifacts…` / `recover 按 artifact-<taskId>…` | pass |
| `CapabilityHub.resolveArtifactPath` 安全解析受管产物（归属、普通文件、`realpath`、拒绝 `..`/逃逸） | `LocalFileCapability.resolveArtifactPath`；`test/local-file-capability.test.ts` → `resolveArtifactPath 仅解析…` | pass |
| IPC 契约：`local:stage-file-context` / `discard` / `pick-files`，三个发送入口的 `stagedFileContextIds`，`.strict()` 与 FakeGoalLeadBridge | `src/electron/{contract,ipc-manifest,ipc-actions,host-app}.ts`、`HomeCoordinator`；`test/electron-ipc-channels.test.ts`（80 → 83）；`test/electron-ipc.test.ts` → `Stage B local IPC…`；`test/ui/helpers/fake-bridge.ts` | pass |

Verification run:

- `npm run check` → pass（tsc、contracts、pi-sdk、UI guardrails）。
- `node --test --test-concurrency=1 test/contracts.test.ts test/local-file-capability.test.ts test/workspace.test.ts test/electron-ipc.test.ts` → 146+ tests pass（含新增 Stage B 用例）。
- `node --test --test-concurrency=1 test/workspace-store.test.ts test/agent-skills.test.ts test/pi-browser-runtime.test.ts test/agent-store.test.ts` → 25 pass。
- `CI=1 VITEST_SKIP_INSTALL_CHECKS=1 npx vitest run test/ui/file-context.test.tsx test/ui/workbench.test.tsx test/ui/screen-context.test.tsx test/ui/companion.test.tsx test/ui/island-drawer.test.tsx` → 已跑其中受影响文件（`file-context`、`workbench`、`screen-context`、`companion`、`island-drawer`）全绿。
- `git diff --check` → clean。

Deviations / explicit gaps:

- 按要求未运行 `npm run build` 与全量 `npm run test:ui`（ticket 06 并行使用共享 `node_modules`），由合并方执行。
- `fs_trash`、`Folder Grant` 审批/持久化 UI、覆写前备份均按工单边界留给 ticket 03；本票不产生任何 Approval。
- `WorkbenchView` 的“新建任务草稿”输入区不在本票 Owned files 清单内，未接入文件 Context；`TaskComposer`、`PermanentChatView`、`IslandDrawer` 已接入。
