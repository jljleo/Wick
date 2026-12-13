# WALLA 当前架构与数据结构

> 顶部灵动岛、主工作台、Phase 2A 按需看屏、Wave 2 语音链路、Wave 3 `Home`/双通道 FIFO/只读 `web_fetch` 与 Wave 4 静默自动看屏/混合桌面操控/统一 `Approval` 已落地，下文真实反映当前已验证的宿主、引擎与渲染层结构。后续待实施的个人认知/主动请缨、本地能力沙箱、不限并发调度及 SQLite v9+ 设计见 [ADR-0001](./adr/0001-dual-window-companion-topology.md)、[ADR-0002](./adr/0002-local-capability-sandbox-and-approval.md)、[ADR-0003](./adr/0003-auto-context-and-desktop-control-boundary.md)、[ADR-0005](./adr/0005-personal-companion-cognition-and-proactivity.md) 与 [2026-12-13 目标架构设计](./design/2026-12-13-walla-companion-architecture.md)。

## 当前模块分层

```text
Electron 主进程（可信宿主装配：src/electron/main.ts → createHostApp，src/electron/host-app.ts）
  ├─ HostOsAdapter（main.ts）：唯一接触 Electron 原语的薄适配，注入窗口/托盘/菜单/对话框/快捷键/IPC 绑定与 utilityProcess
  ├─ HostApp（src/electron/host-app.ts）：可注入 OS 端口的组装 seam，无模块级可变状态，start()/shutdown() 生命周期与 IPC 校验路由
  │    ├─ HomeCoordinator（src/electron/home-coordinator.ts）：`ensureHome(legacyHomeTaskId)` 迁移、Home 详情/发送/改派，零窗口原语
  │    ├─ VoiceCoordinator（src/electron/voice-coordinator.ts）：Home/Task 目标归一、按 `{scope,taskId,runId}` 跟踪语音轮次与确定性回执
  │    ├─ HotkeyArbiter（src/electron/hotkey-arbiter.ts）：统一仲裁全局 Escape、灵动岛/语音热键与桌面操控 `Option+Esc` 急停
  │    └─ DeliveryObserver（src/electron/delivery-observer.ts）：纯函数投递判定（deliveryKeys / collectUnreadDeliveryIds / summarizeIslandEnvironment / createDeliveryObserver）
  ├─ MacosHelperSupervisor（src/electron/macos-helper.ts）：监管 `native/macos-helper/{main,DesktopControl}.swift`（由 `scripts/build-macos-helper.mjs` 编译至 `dist/native/walla-helper`）子进程的 NDJSON 生命周期、刘海/多屏指标、全局拖拽唤醒事件、macOS 音频采集/播放（`ready` 声明 `display_geometry`、`drag_monitor`、`native_speech` 能力）与 Wave 4 桌面操控请求（`desktop_control`/`screen_capture` 能力、隐藏 helper 截图进程与人类鼠键接管事件），按指数退避重启并在不支持平台降级
  ├─ VoiceService（src/voice/voice-service.ts）：宿主独占的语音状态机（权限、Tier 路由、VAD 自动停止、60s 硬上限、`×`/`↑` 收口与确定性「以声回声」）；经 VoiceWorkerClient 驱动隔离 `utilityProcess` 入口 `dist/electron/voice-worker.mjs`（日志 `logs/voice-worker.log`），仅该入口加载 `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small int8` + `Kokoro TTS`），主进程与 Pi Worker 运行时零原生语音依赖
  ├─ DualWindowController（src/electron/window-topology.ts）+ WindowShell（src/electron/window-shell.ts）：顶部灵动岛 Panel 与主工作台双窗壳生命周期、表面投影/窗口几何/热键/主题持久化（data/window-state.json v3）
  ├─ Island 表面状态机（src/electron/island-machine.ts）：8 级表面优先级、固定透明画布、刘海/胶囊几何与拖拽唤醒带纯函数
  ├─ 声明式 IPC（src/electron/ipc-manifest.ts → preload.ts / ipc-actions.ts）：单一纯数据注册表（具体方法与事件清单一律以 `ipc-manifest.ts` 与 `test/electron-ipc-channels.test.ts` 为准）同时驱动 Preload 暴露、Zod `.strict()` 入参校验与成功后的同步广播作用域；模型选择按作用域拆成 `selectModel`（`agent:model`，仅写全局 `data/pi/settings.json`）与 `selectTaskModel`（`tasks:model`，只改目标任务参与者模型，经 `PiHost.normalizeModelSelection` 只读归一化）
  ├─ Workbench（src/core/workbench.ts）：Home 与 Task 生命周期、双通道排队/续接/改派、停止/归档/删除协调与能力/协同/调度委托
  │    ├─ InterventionCoordinator（src/core/intervention-coordinator.ts）：Plan/Input/Approval（`approval.phase` + 单卡 FIFO，崩溃/重启自动取消）的唯一阻塞等待状态机、一次性应答校验与取消清理
  │    ├─ ExecutionScheduler（src/core/execution-scheduler.ts）：Home 独立通道 + Task 单槽 FIFO、常驻进程池回收与唯一权威 timeoutMinutes 计时器（人工等待期间暂停）
  │    └─ CapabilityHub（src/core/capability-hub.ts）
  │         ├─ WebFetchCapability（src/web/web-fetch-capability.ts）：无扩展只读抓取，DNS/重定向逐跳 SSRF 阻断、5 MiB/15s/5 跳上限
  │         ├─ BrowserCapability（src/browser/browser-capability.ts）→ BrowserPeerSession → BrowserDriver → CdpRelay
  │         ├─ ScreenCapability（src/screen/screen-capability.ts）→ ScreenOsPort / ScreenPreferences / AutoContext（src/screen/auto-context.ts）
  │         └─ DesktopCapability（src/desktop/desktop-capability.ts）→ DesktopMutex（src/desktop/desktop-mutex.ts）/ DesktopOsPort（src/desktop/desktop-os-port.ts）
  ├─ Store（src/storage/store.ts / agent-store.ts / workspace-store.ts / workspace-view.ts / domain.ts）：SQLite schema v8 + 版本化迁移 runner seam
  ├─ BrowserBridgeServer（127.0.0.1 回环 WS）：src/browser/{browser-bridge-contract,loopback-ws,browser-bridge}.ts ↔ extensions/chromium/
  └─ PiHost（src/pi/pi-host.ts）分别驱动两个独立 utilityProcess 入口
       ├─ 控制面 src/pi/pi-control-worker.ts：登录、目录刷新、模型探测，只接受 piWorkerInputSchema
       └─ 常驻会话 src/pi/pi-session-worker.ts → src/pi/pi-session.ts：只接受 residentInputSchema
            ├─ 能力工具装配（src/pi/pi-browser.ts browserToolkit，经 peer_request{kind:'capability', capability:'browser'} 调主进程；agent_turn 每轮携带当前 maxTurns）
            ├─ ImageContent 传图与 ephemeral 会话脱敏（模型视觉能力双检、Pi 内置图片归一化、appendMessage 写入前剥离 + transformContext 当轮投影）
            ├─ submit_plan / request_user_input（src/core/task-interaction.ts）
            └─ load_skill（src/pi/agent-skills.ts，SkillRegistry：静态技能目录 + 工具装配，无运行时 Pi SDK 加载）

React Renderer（不可信呈现边界：src/renderer/）
  ├─ companion/：顶部灵动岛（静息/两翼实况/语音聆听 `voice_listening`/[对话 | 任务 N] 抽屉/待办/交付/QuickLook）、投掷区、跨窗交接与设置同步
  ├─ workbench/：左栏导航、`WALLA · 专属对话`（`Home`）、Run 执行时间轴、Artifact 画廊与 Intervention 面板
  ├─ settings/：八分组设置页（含「语音交互」权限/离线模型/识别与播报行为）
  ├─ store/app-store.ts：双窗同步 Zustand 状态管理
  └─ components/：SafeMarkdown、QuickLookView 与共享 UI 原语
```

### 执行、恢复与宿主关闭契约

- `ExecutionScheduler` 是 `timeoutMinutes` 的唯一 Run 执行计时器。暂停/取消先给正常 abort 1.5 秒交接窗口；Worker 仍不响应时复用常驻进程的有界关闭，无法确认退出返回可重试的 409，保留 PID 与执行门禁，不提前 settle。正常 abort 后仍复用空闲 Worker。
- Plan/Input 在回答成功落库后同步消费 live waiter；持久化失败保留可重试等待项，同一 Session 仍有其他阻塞等待时不恢复 Run 计时。暂停任务不能通过历史待办隐式启动 Run，须先取消待办再走明确的「调整并继续」。崩溃恢复保留持久化有效待办及其回答能力，不追加伪终态事件。
- 浏览器 `cleanupSession()` 无论 detach 成败都失效旧 peer 缓存；当前 Run 保留真实释放失败，后续 Run 按需建立新 peer。空闲 Worker 回收与手动退出共享退出记账，自动回收持久化 `exitReason='idle'`。
- **Wave 3 双通道与 `Home` 边界**：`Home` 是独立领域投影（`workspace_tasks.home=1`，不进入 `workspace().tasks`），`Home ↔ Task` 引用以 `agent_events.taskDispatch`（`spawned|continued|reassigned`）严格写入、宽松读取历史行；`Home` 通道与 Task 单槽彼此独立，Task 槽被占用时新发送标记 `queued` 并在成功/失败/取消/暂停/等待人工时按 FIFO 自动出队。模型每轮看到的 `<runtime_context>` 由 `transformContext` 仅注入最新用户消息、绝不写入 `session.jsonl`；Home 系统提示词静态且不含浏览器工具名。
- **浏览器临时标签清理**：扩展 `tabGroups` 仅在 `web_fetch` 不足时以后台标签加入 `WALLA` 橙色组；`BrowserPeerSession.createdTabIds` 只记录 `open_tab` 明确创建的后台标签（`click` 打开的标签可能由用户或页面创建，不纳入自动关闭），只有 Run `succeeded` 且结果确定时才经 `cleanupTempTabs` detach 后关闭，停止/取消/失败/待核对/删除/退出只释放调试连接，绝不关闭用户浏览器或既有标签。
- `HostApp.shutdown()` 与 `before-quit` 共用唯一幂等资源关闭流程，清理 IPC、快捷键、托盘、监听器、Workbench、PiHost、BrowserBridge 与 Store；公开 shutdown 不调用 `app.quit()`，失败可重试，原生 before-quit 成功后才继续退出。
- **阶段 A 个人认知（`CognitionModule`）**：`src/core/cognition-module.ts` 零 Electron 依赖，对 `Workbench` / IPC 只暴露 `buildTurnContext`、`applyUserAction`、`inspect`、`consolidate` 四个接口。主对话 `manage_memory` 工具与 4 条 `cognition:*` IPC 共用 `applyUserAction()` 的唯一写入入口；`runtimeContext` 先保留既有任务/桌面上下文，认知段最多 700 码点，剩余不足 80 码点时整块省略，总预算始终 ≤ 4,000。`ElectronPowerAdapter` 只观察 `powerMonitor` 的空闲、锁屏、电池与休眠（绝不使用 `powerSaveBlocker`）；`CognitionIdleScheduler` 仅在无活跃 Run、达到空闲阈值或锁屏、电源规则允许时运行，新 Home/Task 发送、`suspend` 或 `shutdown()` 立即中止在途整理。Dreamer 经控制面 `complete_json` 单次推理并独立记账为 `session_id = 'cognition:dreamer'`，零新增时 0 次模型调用。

## SQLite 存储结构（`tasks.sqlite`，`user_version = 9`）与用户数据隔离

全新空库在同一事务中建立 v9 基线（agent/workspace 旧表 + 4 张认知表）与 `PRAGMA user_version=9`。既有 v8 库打开时在同一事务内执行内置 `migrateV8ToV9`：仅 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` 新增认知表，不重建任何旧表；提交前执行 `PRAGMA foreign_key_check`，任一步失败完整回滚且原 v8 文件保持可读。`user_version > 9` 时以 `409 UserError` 拒绝打开且不修改原文件。`data/pi/*` 与 `usage_records` 在迁移中零重建、零清空。

| 表名 / 文件 | 所有者 / 位置 | 职责与保留策略 |
| --- | --- | --- |
| `agents` / `agent_messages` / `agent_turns` / `agent_events` | `AgentRecords` | 会话、消息、执行轮次与结构化动作/截图事件；写入按严格 schema 校验（事件 text 上限 `EVENT_TEXT_MAX_CHARS=16000`），读取对历史行宽松解析并截断超长 text |
| `workspace_tasks` / `task_participants` | `WorkspaceRecords` | 任务记录（`home` 标记独立 Home）与参与者快照；读取兼容旧 `Browser Agent` 快照，写入使用 `WALLA`/角色工具集 |
| `agent_events.taskDispatch` | `AgentRecords` | Home↔Task 持久引用（dispatchId/kind/taskIds/targetTaskId/sourceText），严格写入、宽松读取 |
| `usage_records` | `WorkspaceRecords` | 无外键快照表，按 `session_id + entry_id` 去重；**任务删除或库迁移时严格保留**；Dreamer 用量以合成 `session_id = 'cognition:dreamer'` 写入，`byTask.available = false` |
| `memory_items` / `attention_items` / `retraction_tombstones` / `cognition_meta` | `CognitionRecords` | 认知偏好（`scope`/`condition`/`origin`/`evidence_refs`/`expires_at`/`version`/`status`）、活跃关注、L1 撤回墓碑与 Dreamer 水位线/最近报告；CAS 更新与撤回+墓碑同事务，过期只标记不删行 |
| `data/pi/settings.json`、`auth.json`、`models*.json` | `PiHost` / `ModelRuntime` | 独立于任务库之外的用户模型与认证状态，严禁清理 |
| `data/bridge.json`、`data/window-state.json` | 主进程 | `0o600` 每浏览器独立授权凭证与窗口/热键状态 |
| `data/screen-settings.json` | `ScreenPreferences` | 独立看屏偏好，`version: 2`（`autoContextEnabled` / `desktopControlEnabled` / `ephemeral`，读取 v1 时补默认值）；首次写入以 `0o600` 原子替换，损坏时保留原文件并报错 |
| `data/cognition-settings.json` | `CognitionPreferences` | 独立认知与空闲整理偏好，`version: 1`（`enabled` / `dreamerEnabled` / `idleThresholdMinutes` / `maxDreamsPerDay` / `allowOnBattery` / `dreamerModel`）；同目录临时文件 + `rename` 原子替换、`0o600`，损坏时保留原文件并报错 |

### 按需看屏与多模态持久化边界

- `ScreenCapability` 只消费用户主动触发的光标所在屏、单窗看屏、粘贴与拖入图片；暂存图片不设人为张数上限，单图经 MIME/魔数与 32 MiB 边界校验后直接交给 Pi SDK `_normalizePromptImages` 完成缩放与格式适配。浏览器 `observe(screenshot: true)` 仍停留在浏览器动作证据链，不自动并入模型上下文。
- `Workbench` 与 `pi-session.ts` 都以模型 `input.includes('image')` 的 `supportsImage` 结果做发送前校验。非视觉模型在消费 `stagedImageIds` 前返回 `400 UserError`，暂存芯片保留；`agent_events.screenAttachments` 是向后兼容的可选字段。
- 持久模式把图片以 `screen-<uuid>.<ext>` 写入当前任务会话目录（文件 `0o600`），事件记录相对路径。读取时校验任务/事件归属、普通文件、目录 `realpath` 边界、PNG/JPEG/GIF/WebP 魔数与统一 32 MiB 上限；删除任务先将 `screen-*` 与任务自有会话目录（`data/sessions/<sessionId>/`，含持久化图片 base64）原子移入同盘隔离区再删除 SQLite 记录，失败时回滚还原、成功后彻底清除，始终不触碰 `data/pi/` 配置、认证或 `usage_records`。
- `agent_turns.data.imageIds` 是可选的有序暂存图片 UUID 数组，用于跨进程/重启后的请求幂等与提交对账；历史 Turn 不含该字段时按无图片处理。原任务显式切换模型时，Workbench 先释放旧 resident，再事务更新 `agents` 与 `task_participants`，不批量改写其他任务。
- `ephemeral: true` 时 `ScreenCapability` 不写任何图片文件，事件的 `path` 为 `null`。`pi-session.ts` 在公开 `SessionManager.appendMessage()` 写入前把临时图片替换为 `[图片仅当轮内存发送，未落盘保存]`，仅通过 `Agent.transformContext` 在当前 Run 的模型请求投影中补回 SDK 归一化图片；成功、失败、取消、超时及进程强杀均不依赖事后文件清理，且保持 `sessionEntrySchema` 与 `readSavedSessionUsage` 可解析。
- 自动看屏（Wave 4）：发送或语音停麦时 `AutoContextCoordinator` 经注入的 `ScreenCaptureKit` 单帧抓取生成暂存图，并附 `AXUIElement` 前台窗口摘要；失败/无权限/敏感窗口直接跳过且不打断发送，非视觉模型在 `pi-host.ts#normalizeSelection` 与 `Workbench` 两处被拒；开关为 `screenSettings.autoContextEnabled`，岛面不新增常驻提示。
- 桌面操控（Wave 4）：`DesktopCapability` 只在 `desktopControlEnabled` 且辅助功能授权时接受任务，按 `AXUIElement`/URL 优先、`CGEvent`（中文剪贴板保存还原）兜底，`DesktopMutex` 保证同一时刻只有一个前台操控段；`approval.phase` 事件是唯一审批源，`Approval` 只有「批准本次/拒绝」两个动作；`desktop_control` 岛面急停条、`Option+Esc` 与鼠键接管共用 `HostApp.emergencyStopDesktopControl` 这一漏斗，只中止本应用的 Run，绝不关闭用户浏览器或标签页。
- macOS 屏幕录制权限：`systemPreferences.getMediaAccessStatus('screen')` 对「从未询问」与「已拒绝」均返回 `'denied'`（不会返回 `'not-determined'`），因此首次触发系统 TCC 注册须先调用一次轻量 `desktopCapturer.getSources(...)` 再按需引导至系统设置；开发模式权限绑定宿主终端且关闭主窗仅隐藏至托盘单实例，修改系统权限后需彻底退出并重启宿主终端与旧托盘进程。

### `data/voice-settings.json`（v1）字段字典与语音边界

Wave 2 语音链路全部归宿主所有：`src/electron/csp.mjs` 保持 `connect-src 'none'`，Renderer 从不调用 `getUserMedia`；原始 PCM 仅在活动轮次内存中流转，转写完成后立即丢弃，绝不写入磁盘。`VoiceStateSnapshot` 里的 `partialTranscript` / `lastTranscript` 只是宿主内存中的瞬时展示字段（供灵动岛实时字幕与最近一次结果使用），同样不落盘、不进入诊断报告；`scripts/doctor.mjs` 仅输出脱敏的模型文件数/字节数、权限摘要与 `voice-worker.log` 告警，绝不打印转写文本或原始音频。Tier 0 由 Swift Helper `native_speech` 提供零下载兜底（`SpeechTranscriber` / `SFSpeechRecognizer` + `AVSpeechSynthesizer`），Tier 1 由隔离 `utilityProcess` 执行本地模型推理；模型按 `data/models/voice/<modelId>/` 原子下载、SHA-256 校验与镜像回退，SQLite 认知表保持在 v9。macOS 打包按最小权限三分签名：主应用 `build/entitlements.mac.plist`（麦克风 + JIT + 关闭库校验，已去掉 `allow-unsigned-executable-memory`）、Electron 子进程 `build/entitlements.mac.inherit.plist`（仅 JIT + 关闭库校验）、原生 Helper `build/entitlements.helper.plist`（仅麦克风），由 `scripts/mac-sign.mjs` 的 `wrapOptionsForFile` 只对 `Contents/Resources/native/walla-helper` 应用 helper plist；`npm run package:smoke` 会在打包产物里实测 helper 握手、`sherpa-onnx-node` 加载与双窗控制台零错误。

`VoicePreferences`（`src/voice/voice-preferences.ts`）以 `0o600` 同目录临时文件 + `rename` 原子替换写入，校验失败时保留原文件并回退默认值：

| 字段 | 类型 | 默认值 | 语义 |
| --- | --- | --- | --- |
| `version` | `1`（字面量） | `1` | 契约版本号 |
| `voiceHotkey` | `'RightOption' \| 'LeftOption' \| 'Fn' \| 'Alt+Shift+V' \| 'CommandOrControl+Shift+V' \| 'disabled'` | `'RightOption'` | 独立语音热键；长按 ≥300ms 对讲、短按免手按，由 Swift Helper `NSEvent.flagsChanged` 监听，无需辅助功能权限 |
| `sttEngine` | `'auto' \| 'local' \| 'native'` | `'auto'` | 识别引擎偏好；`auto` 优先本地模型，未安装时回落 Tier 0 原生 |
| `ttsEnabled` | `boolean` | `true` | 是否允许「以声回声」播报 |
| `ttsEngine` | `'auto' \| 'local' \| 'native'` | `'auto'` | 播报引擎偏好（`Kokoro` 本地 PCM 或 `AVSpeechSynthesizer`） |
| `ttsSpeed` | `number`（`0.8`–`1.4`） | `1` | 播报语速 |
| `autoSendAfterTranscription` | `boolean` | `true` | 转写完成后自动发送，关闭则仅回填草稿 |
| `downloadMirror` | `'auto' \| 'global' \| 'cn'` | `'auto'` | 模型下载源（官方 `k2-fsa/sherpa-onnx` GitHub Releases 与 `gh-proxy.com` 国内镜像） |
| `languageHint` | `'auto' \| 'zh' \| 'en'` | `'auto'` | 识别语言提示 |

### `data/window-state.json`（v3）字段字典

`DualWindowController`（`src/electron/window-topology.ts`）维护的持久化 JSON，通过 `persistedStateSchema` 严格校验。读取 v1/v2 时向后兼容迁移，任何写入统一落为 `version: 3`；写入先创建同目录临时文件（`0o600`）再 `rename` 原子替换，目录以 `0o700` 创建：

| 字段 | 类型 | 默认值 | 生命周期与语义 |
| --- | --- | --- | --- |
| `version` | `3`（字面量） | `3` | 契约版本号；v1/v2 读取后迁移，写入时强制写为 `3` |
| `hotkey` | `'Alt+Space' \| 'CommandOrControl+Shift+Space' \| 'CommandOrControl+Shift+K' \| 'Alt+Shift+Space' \| 'disabled'` | `'Alt+Space'` | 全局唤出灵动岛热键；用户在「灵动岛与快捷键」修改时重注册并持久化 |
| `stealth` | `boolean` | `false` | 专注/投屏隐身；为 `true` 时岛不显示且不拦截点击。v2 的 `visible` 按 `stealth = !visible` 迁移 |
| `theme` | `'dark' \| 'light'` | `'dark'` | 全局主题（深色石墨 / 温润浅色）；主窗与灵动岛共享并实时同步 |
| `reduceMotion` | `boolean` | `false` | 减弱动态效果；开启后关闭岛内非必要动画与过渡 |
| `homeTaskId` | `string (uuid) \| null`（可选） | `null` | 绑定 `WALLA · 专属对话`（`Home`）任务 ID（该任务不计入普通工作列表与待办队列） |
| `mainBounds` | `{ x, y, width, height }`（可选，`width >= 960`、`height >= 640`） | 未设置（初始居中 `1220x780`） | 主工作台窗口正常态尺寸与位置；`resize`/`move` 防抖 `300ms` 后保存，启动时钳位到可见工作区 |
| `todoPanelOpen` | `boolean`（可选） | 未设置（渲染层默认 `true`） | 工作台右侧任务与待办栏展开/收起偏好；用户点击开关或按 `Cmd+\` 时持久化 |
| `suggestionDismissed` | `boolean`（可选） | 未设置（等价 `false`） | 工作台空态示例建议胶囊是否已被用户关闭；关闭后跨重启保持隐藏 |

v3 明确移除 `x` / `y` 与 `visible`：灵动岛位置由当前屏幕的物理顶边与固定画布派生，不再持久化自由坐标；v1/v2 的 `x`/`y` 仅在读取时接受且必须成对出现，迁移后不再写回。

## 已知安全边界

- **能力与调试隔离**：跨进程能力动作仅携带通用 `peerActionSchema`（`kind:'capability'` + 能力 ID），浏览器动作 schema 在 `BrowserCapability` adapter 边界按 `.strict()` 校验，仅放行无凭据 `http:` / `https:` URL；`BrowserBridgeServer`（校验 `Origin: chrome-extension://`、4 位核对码与独立凭证）与 `CdpRelay`（随机端口与路径口令）把原始 CDP 严锁在主进程内；断连或退出绝不关闭用户浏览器或标签。
- **CSP 与文件校验**：`src/electron/csp.mjs` 维持严格 nonce CSP（生产态 `connect-src 'none'`、`img-src 'self' data:`）；浏览器动作截图读取校验事件归属、相对路径、`realpath` 边界、`<= 10 MiB` 与 PNG 魔数；多模态图片附件的 `32 MiB` 多格式校验边界见上文「按需看屏与多模态持久化边界」。
- **语音信任边界**：麦克风与播报只经宿主 `VoiceService` 与 Swift Helper/隔离语音 Worker；`sherpa-onnx-node` 仅允许 `src/voice/voice-worker.ts`（构建为 `dist/electron/voice-worker.mjs`）加载，机械护栏会拒绝 `src/electron/`、`src/core/` 与主进程 bundle 的运行时导入；语音设置不含原始音频、转写全文或凭据；状态快照仅携带内存态瞬时的 `partialTranscript` / `lastTranscript`，不含原始音频或凭据，诊断报告同样脱敏且不打印转写文本或音频。

## Pi SDK 依赖与升级维护

- **锁版与薄适配边界**：`package.json` 中的 `@earendil-works/pi-ai` 与 `@earendil-works/pi-coding-agent` 严格锁定同一精确版本（`1.6.0`），仅允许 5 个适配文件直接导入 Pi SDK：`src/pi/pi-agent.ts`、`src/pi/pi-session.ts`、`src/pi/pi-browser.ts`、`src/core/task-interaction.ts`、`src/pi/agent-skills.ts`。
- **核心运行时契约（由 `npm run check:pi-sdk` 自动校验）**：包括 `ModelRuntime.prototype.settleCredentialWrites`、`CURRENT_SESSION_VERSION = 3` 与 `scripts/install-oauth-page.mjs` 的 SHA-256 回调页安装校验。
