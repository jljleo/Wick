# WALLA Phase 2A — 多模态传图与轻量按需看屏

Status: ready-for-agent
Related ADRs: ADR-0001 Dual-Window Companion Topology, ADR-0002 Host-Enforced Local Capability Boundary
Domain vocabulary: GLOSSARY.md

## Problem Statement

完成底座深化后，WALLA 具备了可插拔的 `CapabilityHub`、`ExecutionScheduler`、声明式 `IPC_MANIFEST` 与可注入 OS 端口的 `HostApp` seam，但视觉与桌面感知链路仍存在四处断层：

1. **Pi 会话仅有纯文本输入**：`residentInputSchema` 的 `agent_turn` 与 `openPiSession().runTurn()` 只接受 `text: string`，`piCatalogSchema` 未暴露模型的 `image` 输入能力，非视觉模型也缺少发送前护栏。
2. **缺少轻量按需看屏与原生图片附着通道**：用户无法在伴侣 `CommandBar` 或工作台 `TaskComposer` / `PermanentChatView` 中一键抓取当前光标所在屏幕、显式选取单个软件窗口，或直接粘贴/拖入任意数量图片并复用 Pi SDK 的 `_normalizePromptImages` 缩放与格式适配。
3. **缺少隐私可见性与阅后即焚零落盘保障**：设置页「按需看屏」仍为「即将推出」占位；开启「仅当轮内存发送、不落盘保存」后，既不能保存 PNG 产物，也必须防止 Pi `SessionManager` 将 `ImageContent` base64 持久化进 `session.jsonl`。
4. **缺少看屏产物与多 `Context` 共存呈现**：`Context` 栏目前仅承载单个 `Browser Tab`，尚未支持与多张图片缩略图芯片并存、放大预览、单张丢弃及在 `ExecutionTimeline` / `ArtifactGallery` 集中回看（且删除 `Task` 时同步物理清除其看屏截图）。

## Solution

以 **Phase 2A** 作为 Phase 2 的首个可独立端到端验收波次，围绕「多模态传图 + 轻量按需看屏」自下而上打通六条边界：

1. **模型视觉声明与多模态 Turn 协议**：`piCatalogSchema` 暴露 `supportsImage`（源自 `model.input.includes('image')`）；`agent_turn` / `AgentProcess.run` 支持 `images?: PromptImage[]`（无人工张数上限）与 `ephemeralImages?: boolean`；`pi-session.ts` 复用 Pi SDK `_normalizePromptImages` 传图，并在 `ephemeralImages` 模式下阻止或剥离 `session.jsonl` 中的图片 base64。
2. **主进程按需看屏能力 `ScreenCapability`**：新增 `src/screen/` 模块与 `data/screen-settings.json`（`0o600`），通过可注入 `ScreenOsPort` 封装 `desktopCapturer`、光标屏/单窗过滤、避让与 macOS TCC 权限检查；以 `CapabilityAdapter`（`id = 'screen'`）注册入 `CapabilityHub`，统一管理内存暂存、`ephemeral: false` 下的 `screen-<uuid>.png` 落盘、结构化事件与 `resolveArtifactPath` 归属校验。
3. **Workbench 与声明式 IPC 衔接**：打通 `sendTaskMessage` / `interveneTask` 附带 `stagedImageIds`（允许仅图片发送并自动补全默认提示词，且非视觉模型发送前阻断而不消耗暂存图），并在 `IPC_MANIFEST` / `GoalLeadApi` 注册看屏与图片暂存接口；删 `Task` 时物理清除该任务目录全部截图同时保留 `data/pi/` 与 `usage_records`。
4. **伴侣与工作台统一 `Context` 交互**：在 `TaskComposer`、`PermanentChatView` 与伴侣 `CommandBar` 新增「看屏幕」（一键当前屏 + 下拉选单窗）、剪贴板粘贴图片与拖拽图片文件（通过 Preload `webUtils.getPathForFile` 取真实路径，无个数上限），与 `Browser Tab` 芯片并存，支持缩略图放大、`×` 丢弃、懒触发 TCC 引导与非视觉模型切模型跳转。
5. **激活「按需看屏」设置页与时间轴/画廊联动**：替换设置占位为真实 `ScreenSettingsSection`（权限状态/引导 + 阅后即焚开关），并在 `ExecutionTimeline` / `ArtifactGallery` 中展示已落盘看屏产物与 Quick Look 预览。
6. **端到端与真机烟测**：补齐非视觉模型保护、落盘/删除清理、阅后即焚零 base64 落盘与 `Browser Tab` + 多图并存集成测试，完成全量构建测试与双主题 UI 烟测。

## User Stories

1. As a WALLA user, I want to click "看屏幕" (cursor display or a specific window) or paste/drop any number of images directly into the companion or workbench composer, so that WALLA can inspect what I am looking at without manual screenshot saving.
2. As a WALLA user, I want image `Context` chips to coexist with a selected `Browser Tab` chip, enlarge on click, and discard immediately on `×`, so that nothing is sent to the model until I submit.
3. As a WALLA user, I want WALLA to hide its own windows before capturing the cursor display and exclude its own windows from the window picker, so that captures reflect my actual workspace cleanly.
4. As a WALLA user, I want an upfront clear error and model-switch shortcut (keeping my staged images intact) if my selected model does not support image input, so that images are never silently dropped.
5. As a WALLA user, I want an "仅当轮内存发送、不落盘保存" (ephemeral) switch in Screen settings that writes neither PNG files nor base64 image blobs into `session.jsonl`, so that sensitive screen captures leave zero trace on disk.
6. As a WALLA user, I want macOS Screen Recording permission requested lazily only when I click "看屏幕", without ever blocking text, browser, or pasted/dropped image workflows when ungranted.
7. As a WALLA user, I want persisted screen captures to appear in the `ExecutionTimeline` and `ArtifactGallery` with Quick Look preview and be physically deleted when I delete the `Task`, while preserving `data/pi/` and `usage_records`.

## Implementation Decisions

- **保持 SQLite v8 不变**：Phase 2A 不变更 `tasks.sqlite` 表结构（`v8 → v9` 留待 Phase 3）；`data/screen-settings.json` 使用独立 `0o600` 原子写入 JSON；`eventSchema` 仅向后兼容增加可选 `screenAttachments` 字段。
- **不设人工个数上限**：对粘贴/拖入/看屏图片不设“最多 N 张”的人为限制；单图缩放与格式归一化直接复用 Pi SDK 的 `_normalizePromptImages`（按当前模型 `inputLimits.images.resize` 处理）。
- **轻量按需看屏边界**：仅提供一键「截取当前屏」（光标所在显示器）与「选择特定窗口」（缩略图列表），明确**不做**第二全局热键与“热键呼出自动附带当前屏”开关。
- **非视觉模型先检后发、失败保图**：`Workbench` 与 `pi-session` 双重校验 `supportsImage`；`Workbench` 校验失败时在消耗 `stagedImageIds` 之前抛 `400 UserError`，确保用户切换模型后可直接重发。
- **阅后即焚双零留存**：`ephemeral: true` 时，`ScreenCapability` 不写入任何 PNG 文件，且 `pi-session.ts` 在该轮结束后确保持久化 `session.jsonl` 中不含该轮 `ImageContent` base64 数据（替换为可读文本占位 `[图片仅当轮内存发送，未落盘保存]`，且严格通过 `sessionEntrySchema` 树校验）。
- **浏览器截图保持现状**：Phase 2A 仅对用户主动附带的 `Screen` 与粘贴/拖入图片启用 `ImageContent`；`BrowserCapability` 的 `observe(screenshot: true)` 仍只作为 `Artifact` 落盘供人工核对，不自动注入模型上下文。

## Testing Decisions

- **纯端口注入（延续底座深化原则）**：`ScreenOsPort` 由 `HostOs` / `main.ts` 注入；单元测试与集成测试直接提供内存级 fake `ScreenOsPort` 与真实临时目录，不依赖真实 macOS 屏幕录制弹窗。
- **核心验证面**：
  1. `pi-session` / `pi-agent` 单测：覆盖 `supportsImage` 推导、多图传递、非视觉模型 400 阻断、`ephemeralImages: true` 时 `session.jsonl` 零 base64 且可被 `readSavedSessionUsage` 正常解析。
  2. `screen-capability` 单测：覆盖 `data/screen-settings.json` 读写与 `0o600`、暂存/丢弃/消费、`ephemeral: false` 落盘与 `resolveArtifactPath`（路径越界、伪造 PNG 魔数、跨任务归属拦截）、`ephemeral: true` 零落盘。
  3. `workbench` & `electron-ipc` 集成测试：覆盖 `stagedImageIds` 仅图片发送、非视觉模型不消耗暂存图、删除 `Task` 物理清除 PNG 同时保留 `usage_records` 与 `data/pi/`、Preload/IPC Zod `.strict()` 校验与同步广播。
  4. UI 与 Electron E2E 测试：覆盖工作台/伴侣 Composer 截屏/选窗/粘贴/拖拽芯片共存、TCC 未授权引导、非视觉模型提示、设置页切换开关、时间轴与画廊 Quick Look 及双主题 `smoke:ui`。

## Out of Scope

- **Phase 2B**：`Approval` 统一门禁、`Folder Grant`、`Local Path Context`、默认产出目录管理、废纸篓删除、三档受控 `Command` 及「本地文件与授权」设置页。
- **Phase 2C**：本地 `SKILL.md` 扫描（`data/skills/` + 额外本地目录）、新增 `file-organizer` / `screen-assistant` 技能、主进程 `@modelcontextprotocol/sdk` 共享懒加载 MCP 及「命令、技能与 MCP」设置页。
- **其他非本波项**：第二全局热键、热键呼出自动截屏开关、浏览器 `observe` 截图自动送模型、解除全局单任务锁（Phase 3）、SQLite `v8 → v9` 迁移（Phase 3）、物理品牌重命名（Phase 4）。

## Further Notes

- 实施票据按依赖顺序拆分为 `01–06`（见本目录 `issues/`）：
  - `01`（模型视觉能力与多模态 Turn 协议）与 `02`（看屏宿主服务与偏好设置）相互独立，可最先并行启动；
  - `03`（Workbench 与 IPC 接线）依赖 `01` + `02`；
  - `04`（Composer 看屏与图片 Context 芯片）依赖 `03`；
  - `05`（看屏设置页与画廊/时间轴联动）依赖 `03` + `04`；
  - `06`（Phase 2A E2E 验证与文档同步）依赖 `04` + `05`。
- 严格遵循微迭代护栏：每次仅修改当前票据声明的文件范围，完成并跑通对应验证后再推进下一票。
