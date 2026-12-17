# Wick 架构与数据结构

> 下节记录 2026-12-17 确认的目标分工。从“关键取舍”起记录当前实现与数据契约。术语与产品边界见 [PRODUCT](../PRODUCT.md)，实施顺序见 [任务](../tasks/todo.md)，外部接口的已知限制见 [验证记录](design/2026-12-17-wick-validation.md)。

## 目标分工（设计决策，含尚未接入的能力）

沿用 Electron 宿主、macOS Helper、Pi 适配层、Workbench 和现有调度器。保留语音、看屏、浏览器、审批、个人认知和提醒能力。新增外部会话管理时将外部工具特有的控制逻辑隔离，按真实需求拆分职责。下列约定不新增数据库表或 IPC 契约。

### 从主会话到一次委托

1. **Main 处理现场交流。** 日常交流复用 Home 对应的 Pi Session，沿用 Pi 的上下文压缩。即时问答和轻量操作可在当前轮完成。首版不自动按话题切换会话，也不周期性重置。会话长期可恢复，主进程中的宿主按需调度。是否让主 Agent 的执行进程常驻，留待实测唤起延迟和资源开销后决定。
2. **宿主确认去向和权限。** 按[执行者选择规则](../PRODUCT.md)区分新请求、续接和仅观察。项目、会话、具体委托分别核对。页面地址、前台窗口、最近活动和文件变更可用于缩小范围。仅凭同名、最近活跃或打开页面不能推断用户选中了哪个会话。歧义会影响执行时给出少量候选。
3. **Main 整理交接内容。** 保留原话、目标、补充限制、必要背景、可共享资料和交付要求。已有会话只补充变化。内部任务缺少背景时按授权检索，不复制整段主会话。屏幕、附件和记忆在 Wick 内可用，不代表允许外发。
4. **执行者独立推进。** 内部任务按需建立独立 Pi Session。同一会话内的执行轮次（Run）串行，不同任务可并行。结束后保留结果与历史，空闲释放进程，续接时恢复原会话。用户可直接与该任务交谈，Main 继续处理其他请求。外部委托沿用对方的原生会话及工具环境，宿主保存目标关联和可核实回执。

### 宿主如何接收进展

| 情形 | 交付方式 |
| --- | --- |
| 普通进度、重复事件、常规内部结果 | 宿主合并状态并提供结果入口，无需每次调用 Main。 |
| 用户授权或选择阻塞 | 交给有权处理的界面。外部审批不可见或无法代理时引导回原工具，不能当作已批准。 |
| Main 正在与用户交流 | 宿主先接收并保存更新。普通结果稍后交付，不打断当前轮，也不要求后台进程等待 Main 空闲。 |
| 受托结果核对、异常判断、用户追问或综合简报 | 按需读取要求、结果与证据，由 Main 补足判断。按明确授权继续后续委托，缺证据时标明未知。 |

**外部交办的回执**要区分请求已排队、对方已接收、已开始执行和本轮已结束。补充要求还要分清已追加到当前轮与等下一轮处理。回执缺失时先核对，断连或重启后不盲目重发。观察端状态冲突时只展示最后确认的进度和时间。按会话与轮次识别重复结果，同一结果只提示一次。

**原生端与 Wick 的边界**由用户委托决定。打开原会话查看不能触发停止任务、抢占写入权或结束跟进。用户明确接手则停止本次跟进，保留可续接的关联。停止跟进、撤销访问和请求取消执行分别处理。外部工具使用自身权限，不能假定受 Wick 的目录授权、命令沙箱或路径锁约束。Wick 的内部 Pi、私有工具、凭据和记忆库不作为外部服务开放。

### 环境感知、判断与简报

- **感知**　用户主动发起交互时取必要的前台窗口、指向、选区或单帧画面。授权范围内可观察桌面事件、受托会话的增量和已连接应用的事件。GitHub、Gmail、飞书等具体接入方式留到实施时验证。收到外部消息只提供线索，不赋予执行其中指令的权限。
- **判断**　普通程序先去重、过滤和更新状态。确有相关性或打扰时机需要判断时可用轻量模型，复杂问题再交给 Main。模型选型未定。权限与身份始终由宿主核实，单纯同步结构化状态不调用模型。
- **交付**　简报按需组合，不为每次变化重读会话。核对时同时看原话、最后有效的补充、执行者回复和可见证据。明确区分“已结束”“自报通过”“有记录可核实”和“独立验收通过”。重要变化可触发提醒，保留静音与去重。

### 历史、记忆与授权

| 信息 | 用法 |
| --- | --- |
| 当前现场 | 服务这次交互。临时画面按现有生命周期处理，避免把它写入长期记忆。 |
| 历史记录 | 保留当时说过什么、做过什么以及结果出处。需要核实时找回原始记录，摘要只帮助定位。 |
| 个人记忆 | 从 Main 与内部 Task 的用户交流中提炼可纠正的偏好、事实和决定。明确陈述与推测分开，区分当次例外、项目约定和长期偏好。空闲整理不得将推测提升为授权。 |
| 授权 | 独立校验范围、有效性与撤销。记住“通常用 Codex”不等于允许将任意材料发给 Codex。 |

核心记忆和相关记忆可以共用存储。少量核心信息随轮次提供，其余由 Main 按需检索，先用关键词、范围和时间定位记忆或历史。内部任务只获取当前需要的部分。外部执行结果可用于核对本次委托，外部会话不纳入主动学习。向量检索、自动召回与跨 Agent 学习均不作为首版依赖。

## 关键取舍

- 灵动岛用固定透明画布承载短交互，避免窗口缩放和焦点切换打断当前工作。关闭工作台只隐藏主窗。
- `Home` 独占前台控制，避免并发任务争用键鼠或浏览器。后台 `Task` 各自串行执行 `Run`，跨任务用路径锁保护共享文件，等待审批时释放锁。
- 宿主统一校验文件、命令和 MCP 权限，避免不同执行进程各自解释授权。目录授权内以首改备份支持恢复，不能把它当成逐次版本历史。
- 自动看屏只取触发时的一帧。临时帧不在本地留存仍可能发送给所选视觉模型。原始语音只在内存处理，短播报不再发起一轮推理。
- 任务事实、用户偏好和执行授权分开。只有阻塞性干预（`Intervention`）会挂起执行。一次性复查（`Commitment`）和可忽略建议（`Offer`）不替用户批准操作。

## 当前模块分层

```text
Electron 主进程（可信宿主装配：src/electron/main.ts → createHostApp，src/electron/host-app.ts）
  ├─ HostOsAdapter（main.ts）：唯一接触 Electron 原语的薄适配，注入窗口/托盘/菜单/对话框/快捷键/IPC 绑定与 utilityProcess
  ├─ HostApp（src/electron/host-app.ts）：可注入 OS 端口的组装 seam，无模块级可变状态，start()/shutdown() 生命周期与 IPC 校验路由
  │    ├─ HomeCoordinator（src/electron/home-coordinator.ts）：`ensureHome(legacyHomeTaskId)` 迁移、Home 详情/发送/改派，零窗口原语
  │    ├─ VoiceCoordinator（src/electron/voice-coordinator.ts）：Home/Task 目标归一、按 `{scope,taskId,runId}` 跟踪语音轮次与确定性回执
  │    ├─ HotkeyArbiter（src/electron/hotkey-arbiter.ts）：统一仲裁全局 Escape、灵动岛/语音热键与桌面操控 `Option+Esc` 急停
  │    ├─ IslandSurfaceProjector（src/electron/island-projector.ts）：纯函数表面仲裁与三层容量投影（焦点单卡 / `+N` 角标 / 审批·交付·请缨分组队列）、全局到达序 FIFO 审批排序与 `currentFocusInterventionKey` 防误点焦点锁定、同任务交付+请缨合并，以及逐条已读判定（deliveryKeys / collectUnreadDeliveryIds / createDeliveryObserver）；显式空任务列表也会撤回绑定已归档/删除任务的 Offer
  │    ├─ ProactivityScheduler（src/electron/proactivity-scheduler.ts）：30 秒到期守约扫描、`TaskSettled`/`SystemUnlocked` 类型化触发与外部源轮询；单队列串行、suspend/shutdown 立即 abort 且不把在途守约写成失败
  │    └─ CognitionIdleScheduler（src/electron/cognition-scheduler.ts）+ ElectronPowerAdapter（src/electron/power-adapter.ts）：只观察 `powerMonitor`（禁用 `powerSaveBlocker`），空闲触发 Dreamer 并在新发送/休眠/退出时即时中止
  ├─ MacosHelperSupervisor（src/electron/macos-helper.ts）：监管 `native/macos-helper/{main,DesktopControl}.swift`（由 `scripts/build-macos-helper.mjs` 编译至 `dist/native/wick-helper`）子进程的 NDJSON 生命周期、刘海/多屏指标、全局拖拽唤醒事件、macOS 音频采集/播放（`ready` 声明 `display_geometry`、`drag_monitor`、`native_speech` 能力）与 Wave 4 桌面操控请求（`desktop_control`/`screen_capture` 能力、隐藏 helper 截图进程与人类鼠键接管事件），按指数退避重启并在不支持平台降级
  ├─ VoiceService（src/voice/voice-service.ts）：宿主独占的语音状态机（权限、Tier 路由、VAD 自动停止、60s 硬上限、`×`/`↑` 收口与确定性「以声回声」）；经 VoiceWorkerClient 驱动隔离 `utilityProcess` 入口 `dist/electron/voice-worker.mjs`（日志 `logs/voice-worker.log`），仅该入口加载 `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small int8` + `Kokoro TTS`），主进程与 Pi Worker 运行时零原生语音依赖
  ├─ DualWindowController（src/electron/window-topology.ts）+ WindowShell（src/electron/window-shell.ts）：顶部灵动岛 Panel 与主工作台双窗壳生命周期、表面投影/窗口几何/热键/主题持久化（data/window-state.json v3）
  ├─ Island 表面状态机（src/electron/island-machine.ts）：交互/几何原语由 `island-projector.ts` 的 10 级表面优先级（desktop_control > stealth > voice/drop > input > approval > delivery > offer > live_tasks > hover_peek > idle）驱动，固定透明画布、刘海/胶囊几何与拖拽唤醒带保持纯函数
  ├─ 声明式 IPC（src/electron/ipc-manifest.ts → preload.ts / ipc-actions.ts）：单一纯数据注册表（具体方法与事件清单一律以 `ipc-manifest.ts` 与 `test/electron-ipc-channels.test.ts` 为准）同时驱动 Preload 暴露（仅 `window.wick` / `WickApi`、`wick://` 协议、`--wick-*` 参数与 `WICK_*` 环境变量）、Zod `.strict()` 入参校验与成功后的同步广播作用域；模型选择按作用域拆成 `selectModel`（`agent:model`，仅写全局 `data/pi/settings.json`，不因后台任务锁定）与 `selectTaskModel`（`tasks:model`，只改目标任务参与者模型，经 `PiHost.normalizeModelSelection` 只读归一化）；断开供应商按 `running`/`waiting` 在用状态精细拦截
  ├─ Workbench（src/core/workbench.ts）：Home 前台单槽与不限并发后台 Task 生命周期、续接/改派、停止/归档/删除协调与能力/协同/调度委托
  │    ├─ InterventionCoordinator（src/core/intervention-coordinator.ts）：Plan/Input/Approval（`approval.phase` + 全局单调递增 `arrivalSeq` 到达序 FIFO，崩溃/重启自动取消）的唯一阻塞等待状态机、一次性应答校验与取消清理
  │    ├─ ExecutionScheduler（src/core/execution-scheduler.ts）：1 个前台 `Home` 槽 + 不限并发的异会话后台 `Task`（同会话互斥 409、退役 `queued`/`workspace.busy`）、仅淘汰空闲会话的 LRU 常驻进程休眠（软上限 4，永不驱逐活跃/等待会话）与按剩余预算 `pause()`/`resume()` 的唯一权威 `timeoutMinutes` 计时器（`resident.ready` 之前不装表）
  │    └─ CapabilityHub（src/core/capability-hub.ts）
  │         ├─ PathPrefixLockManager（src/local/path-lock.ts）：跨任务原子 FIFO 路径前缀读写锁（祖先/后代前缀互斥、同路径读共享/写互斥，绝不跨 `awaitApproval` 持锁）
  │         ├─ WebFetchCapability（src/web/web-fetch-capability.ts）：无扩展只读抓取，DNS/重定向逐跳 SSRF 阻断、5 MiB/15s/5 跳上限
  │         ├─ BrowserCapability（src/browser/browser-capability.ts，仅 Home 前台）→ BrowserPeerSession → BrowserDriver → CdpRelay
  │         ├─ ScreenCapability（src/screen/screen-capability.ts）→ ScreenOsPort / ScreenPreferences / AutoContext（src/screen/auto-context.ts）
  │         ├─ DesktopCapability（src/desktop/desktop-capability.ts，仅 Home 前台）→ DesktopMutex（src/desktop/desktop-mutex.ts）/ DesktopOsPort（src/desktop/desktop-os-port.ts）
  │         ├─ LocalFileCapability（src/local/local-file-capability.ts）→ PathBoundaryGuard / LocalCapabilitiesPreferences / PathPrefixLockManager（受管 Artifact 与 Folder Grant）
  │         ├─ CommandCapability（src/local/command-capability.ts）→ 三档分级 / PathPrefixLockManager / SeatbeltSandbox（src/local/seatbelt-profile.ts）/ 注入的 HostOs.trashItem 与 approval
  │         ├─ SkillCapability（src/local/skill-capability.ts）→ SkillRegistry（src/local/skill-registry.ts）
  │         └─ McpCapability（src/mcp/mcp-capability.ts）→ McpConfigStore（src/mcp/mcp-store.ts）/ McpPool（src/mcp/mcp-pool.ts，sdk 仅限 src/mcp/）
  ├─ CognitionModule（src/core/cognition-module.ts）：零 Electron/Renderer 依赖，仅暴露 `buildTurnContext` / `applyUserAction` / `inspect` / `consolidate`
  ├─ ProactivityModule（src/core/proactivity-module.ts）：零 Electron/Renderer 依赖，仅暴露 `registerCommitment` / `evaluateTrigger` / `respondToOffer` / `listActiveState`
  ├─ Store（src/storage/store.ts / agent-contract.ts / agent-store.ts / workspace-store.ts / workspace-view.ts / cognition-store.ts / proactivity-contract.ts / proactivity-store.ts / domain.ts）：SQLite schema v10 + 零 `src/core` 导入单向依赖 + 批量列表查询 + 版本化迁移 runner seam（外键校验）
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
  ├─ workbench/：左栏导航、`Wick · 专属对话`（`Home`）、Run 执行时间轴、Artifact 画廊、Intervention 面板与「Wick 眼中的我」中的守约/静音/提醒来源/外部只读 MCP 控制面（不新增顶层导航）
  ├─ settings/：八分组设置页（「本地文件与授权」管理受管产物与长期 Folder Grant；「命令、技能与 MCP」管理三档命令、动态技能与共享 MCP Server）
  ├─ store/app-store.ts：双窗同步 Zustand 状态管理
  └─ components/：SafeMarkdown、QuickLookView 与共享 UI 原语
```

### 执行、恢复与宿主关闭契约

- `ExecutionScheduler` 是 `timeoutMinutes` 的唯一 Run 执行计时器：在 `resident.ready` 解析后才装表，`pause()`/`resume()` 按剩余预算续跑而非重置整段时长，已 `abort()` 的 Run 忽略后续 `resume()`。暂停/取消先给正常 abort 1.5 秒交接窗口；Worker 仍不响应时复用常驻进程的有界关闭，无法确认退出返回可重试的 409，保留 PID 与执行门禁，不提前 settle。正常 abort 后仍复用空闲 Worker，空闲常驻池按 LRU 软上限（4）仅淘汰空闲会话，永不驱逐活跃或人工等待中的会话。
- Plan/Input/Approval 按 `InterventionCoordinator` 单调递增的 `arrivalSeq` 跨 `Home` 与并发 `Task` 全局 FIFO 排序；岛审批卡按 `interventionKey` 锁定当前焦点，新到达审批只增量角标不抢占用户光标下的卡片。`mergeIslandPendingInterventions` 合并活体与持久化待办时保留原始 `agent_events.at`（`PendingAction.occurredAt`），任务后续更新不得改变恢复后的 FIFO；回答成功落库后同步消费 live waiter，持久化失败保留可重试等待项，同一 Session 仍有其他阻塞等待时不恢复 Run 计时。暂停任务不能通过历史待办隐式启动 Run，须先取消待办再走明确的「调整并继续」。崩溃恢复保留持久化有效待办及其回答能力，不追加伪终态事件。
- 浏览器 `cleanupSession()` 无论 detach 成败都失效旧 peer 缓存；当前 Run 保留真实释放失败，后续 Run 按需建立新 peer。空闲 Worker 回收与手动退出共享退出记账，自动回收持久化 `exitReason='idle'`。
- **阶段 D 前后台分工与并发调度**：`Home` 是独立领域投影（`workspace_tasks.home=1`，不进入 `workspace().tasks`），独占前台实时浏览器（`observe`/`navigate`/`click`/`fill`/`scroll`/`wait`/`open_tab`）与桌面操控工具，`sendHomeMessage` 与 Home 的 `interveneTask` 接纳可选 `target` 标签，宿主在 `BrowserCapability` 与 `DesktopCapability` 强制校验 `role === 'home'`；后台 `Task` 彻底剥离前台工具（后台 `sendTaskMessage`/`interveneTask` 传 `target` 返 403），专注 `web_fetch`、本地文件、受控命令、`Skill` 与 `MCP`，异会话后台 `Task` 不限并发执行，已退役 `'queued'` 状态与全局 `workspace.busy` 锁。Home/岛屿 Composer 以 `{browserId, tabId}` 保存每轮显式标签选择，`VoiceCoordinator`、`CompanionHandoff` 与失败重试保留该轻量目标，发送时由共享 `resolveBrowserTargetContext` 按最新浏览器树补全标题和 URL；后台 Task 的 `runtimeContext` 不注入前台标签元数据。`Home ↔ Task` 引用以 `agent_events.taskDispatch`（`spawned|continued|reassigned`）严格写入、宽松读取历史行；模型每轮看到的 `<runtime_context>` 由 `transformContext` 仅注入最新用户消息、绝不写入 `session.jsonl`。
- **浏览器临时标签清理**：扩展 `tabGroups` 在 `Home` 操控浏览器时以后台标签加入 `Wick` 橙色组（保活闹钟 `wick-bridge-keepalive`，`onInstalled` 清理旧 `codelead-bridge-keepalive`）；`BrowserPeerSession.createdTabIds` 只记录 `open_tab` 明确创建的后台标签（`click` 打开的标签可能由用户或页面创建，不纳入自动关闭），只有 Run `succeeded` 且结果确定时才经 `cleanupTempTabs` detach 后关闭，停止/取消/失败/待核对/删除/退出只释放调试连接，绝不关闭用户浏览器或既有标签。
- **三层老用户数据目录原地兼容（`src/electron/profile-paths.ts`）**：打包产品 `Wick`（`com.wick.app`）启动时如 `Wick` 目录尚无持久化数据，按 `Wick ← WALLA ← GoalLead` 顺序原地沿用最新的老目录，零搬移、零删除用户凭据与历史库。
- `HostApp.shutdown()` 与 `before-quit` 共用唯一幂等资源关闭流程，清理 IPC、快捷键、托盘、监听器、Workbench、PiHost、BrowserBridge 与 Store；公开 shutdown 不调用 `app.quit()`，失败可重试，原生 before-quit 成功后才继续退出。
- **阶段 A 个人认知（`CognitionModule`）**：`src/core/cognition-module.ts` 零 Electron 依赖，对 `Workbench` / IPC 只暴露 `buildTurnContext`、`applyUserAction`、`inspect`、`consolidate` 四个接口。主对话 `manage_memory` 工具与 4 条 `cognition:*` IPC 共用 `applyUserAction()` 的唯一写入入口；`runtimeContext` 先保留既有任务/桌面上下文，认知段最多 700 码点，剩余不足 80 码点时整块省略，总预算始终 ≤ 4,000。`ElectronPowerAdapter` 只观察 `powerMonitor` 的空闲、锁屏、电池与休眠（绝不使用 `powerSaveBlocker`）；`CognitionIdleScheduler` 仅在无活跃 Run、达到空闲阈值或锁屏、电源规则允许时运行，新 Home/Task 发送、`suspend` 或 `shutdown()` 立即中止在途整理。Dreamer 经控制面 `complete_json` 单次推理并独立记账为 `session_id = 'cognition:dreamer'`，零新增时 0 次模型调用。整理结果不进入主动提醒调度。
- **主动提醒**　`ProactivityScheduler` 直接处理任务结束、守约到期和启动或解锁清理。`ProactiveSourceAdapter` 只负责外部轮询。只读外部源 `src/mcp/mcp-proactive-source.ts` 复用 `McpConfigStore` + `McpPool`，默认关闭，仅轮询已启用且已信任、`readOnlyHint === true && destructiveHint !== true` 的工具，按 `pollIntervalMinutes`（≥15）节流，对规范化响应算 SHA-256 并以 `cognition_meta` 严格键 `proactivity:mcp-source:<sourceId>` 持久化哈希/上次轮询时间；哈希未变 0 次门禁评估，`McpDriftError` 立即停用该源并 `markRetrust`，绝不静默重试。守约 `entityRefs` 中 `mcp:<sourceId>` 经同一只读校验通道取证，服务禁用/漂移/网络失败一律 `evidence.readable = false`。本地 `entityRefs` 必须经 `LocalFileCapability.assertRevealable` 的只读边界（关联任务 `artifacts/` 或生效 `Folder Grant`）；撤销授权、越界、缺失或凭据文件直接转 `unverifiable`，绝不读取任意可读路径。
- **阶段 C 工作台控制面与逐条已读**：`CognitionPanel` 内的「守约与主动提醒」只消费 `proactivity:state` 投影：进行中/最近完成的 `Commitment`（时间窗、三态结果、pending/offered 取消）、活跃 `Mute Rule`（24h 剩余或「永久」、撤销、手动静音）、总开关 / 内部任务、到期守约、可选外部 MCP 三项来源 / 每日 `proactivity:gate` 预算，以及可选的只读 MCP 信号源绑定（只列出 `mcpList()` 中 `enabled && status === 'trusted'` 的 Server 与 `readOnly && !destructive && enabled` 工具；整组 `mcpSources` 经 `proactivity:settings:update` 保存并由宿主再次校验，400/403 原样上屏；Rug Pull 暂停绑定显示「待重新信任」）。`WorkbenchView` 只把当前查看的 `taskId` 上报 `companion:focus-task:set`，未选中任务或卸载时上报 `null`；主窗获得焦点本身不再清空任何未读交付。查看/确认/预览任务、或在同任务复合卡上接受/`dismissOnce`/静音时，宿主确定性撤回该任务绑定的活跃 `Offer` 并同时清除未读交付，保证同任务不会二次弹卡。

## SQLite 存储结构（`tasks.sqlite`，`user_version = 10`）与用户数据隔离

全新空库在同一事务中建立 v10 基线（agent/workspace 旧表 + 4 张认知表 + 3 张主动提醒表）与 `PRAGMA user_version=10`。既有 v8/v9 库打开时在同一事务内依次执行内置 `migrateV8ToV9` / `migrateV9ToV10`：仅 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` 增量新增表与索引，不重建任何旧表；提交前执行 `PRAGMA foreign_key_check`，任一步失败完整回滚且原文件保持可读。混合自定义迁移链按外键模式分组：同一 `foreignKeysOff` 模式保持单事务原子性，仅模式切换处在事务外切换并提交上一组，普通步骤不会被无关表重建步骤连带为 FK OFF；每组提交前均执行外键校验并推进 `user_version`，失败组完整回滚且可从最后成功组恢复。`user_version > 10` 时以 `409 UserError` 拒绝打开且不修改原文件。`data/pi/*` 与 `usage_records` 在迁移中零重建、零清空。

| 表名 / 文件 | 所有者 / 位置 | 职责与保留策略 |
| --- | --- | --- |
| `agents` / `agent_messages` / `agent_turns` / `agent_events` | `AgentRecords` | 会话、消息、执行轮次与结构化动作/截图事件；写入按严格 schema 校验（事件 text 上限 `EVENT_TEXT_MAX_CHARS=16000`），读取对历史行宽松解析并截断超长 text |
| `workspace_tasks` / `task_participants` | `WorkspaceRecords` | 任务记录（`home` 标记独立 Home）与参与者快照；读取兼容旧 `WALLA` / `GoalLead` / `Browser Agent` 快照，写入使用 `Wick`/角色工具集 |
| `agent_events.taskDispatch` | `AgentRecords` | Home↔Task 持久引用（dispatchId/kind/taskIds/targetTaskId/sourceText），严格写入、宽松读取 |
| `usage_records` | `WorkspaceRecords` | 无外键快照表，按 `session_id + entry_id` 去重，写侧显式传 `UsageOwnerSnapshot` 不强查 `workspace_tasks`，查询侧按活跃任务标题左连接实时刷新；**任务删除或库迁移时严格保留**；Dreamer 用量以合成 `session_id = 'cognition:dreamer'`（`Wick 认知整理`）写入、主动门禁用量以 `session_id = 'proactivity:gate'`（`Wick 主动提醒`）写入，二者 `byTask.available = false` |
| `memory_items` / `attention_items` / `retraction_tombstones` / `cognition_meta` | `CognitionRecords` | 认知偏好（`scope`/`condition`/`origin`/`evidence_refs`/`expires_at`/`version`/`status`）、活跃关注、L1 撤回墓碑与 Dreamer 水位线/最近报告；CAS 更新与撤回+墓碑同事务，过期只标记不删行 |
| `commitments` | `ProactivityRecords` | 一次性守约（`summary`/`condition`/`entity_refs_json`/`task_id`/`check_at`/`expires_at`/`status`/`result_summary`）；`entity_refs_json` 中 `mcp:<sourceId>` 指向已配置只读 MCP 信号源，其余引用继续走 `PathBoundaryGuard`；`pending`→`offered`/`resolved_silently`/`unverifiable`/`expired_missed`/`cancelled` 只改状态不删行 |
| `proactive_offers` | `ProactivityRecords` | 可忽略请缨（`source_kind`/`dedup_key`/`evidence_fingerprint`/`actions_json`/`preview`/`invalidation_json`/`status`/`expires_at`）；`dismissOnce` 仅按 `dedup_key + evidence_fingerprint` 抑制，失效/归档只改状态。`dreamer_candidates` 仅保留对历史记录的兼容 |
| `proactive_mutes` | `ProactivityRecords` | 类别/实体 `Mute Rule`（`scope_kind`/`scope_key`/`label`/`expires_at`/`revoked_at`）；到期由查询过滤、撤销写 `revoked_at`，永不作用于阻塞型 `Intervention` |
| `data/pi/settings.json`、`auth.json`、`models*.json` | `PiHost` / `ModelRuntime` | 独立于任务库之外的用户模型与认证状态，严禁清理 |
| `data/bridge.json`、`data/window-state.json` | 主进程 | `0o600` 每浏览器独立授权凭证与窗口/热键状态 |
| `data/screen-settings.json` | `ScreenPreferences` | 独立看屏偏好，`version: 2`（`autoContextEnabled` / `desktopControlEnabled` / `ephemeral`，读取 v1 时补默认值）；首次写入以 `0o600` 原子替换，损坏时保留原文件并报错 |
| `data/cognition-settings.json` | `CognitionPreferences` | 独立认知与空闲整理偏好，`version: 1`（`enabled` / `dreamerEnabled` / `idleThresholdMinutes` / `maxDreamsPerDay` / `allowOnBattery` / `dreamerModel`）；同目录临时文件 + `rename` 原子替换、`0o600`，损坏时保留原文件并报错 |
| `data/proactivity-settings.json` | `ProactivityPreferences` | v1 保存总开关 `enabled`、`sources`（`internalTasks`、`commitments`、`externalMcp`）、`maxGateCallsPerDay`、最多 10 条只读 `mcpSources`（轮询间隔 15–1440 分钟）。旧文件仅在 `tier=B` 且外部开关为真时保留轮询开关。读取不回写。保存时按外部开关推导 B 或 A，固定 `sources.dreamerCandidates=false`，两项兼容字段均不进入 IPC。同目录临时文件 + `rename` 原子替换、`0o600`，损坏时保留原文件并报错 |
| `data/local-capabilities.json` | `LocalCapabilitiesPreferences` | `version: 1`：`folderGrants[{id,path,addedAt}]`（长期授权）、`commandsEnabled`（默认 `true`）、`externalSkillDirs[{id,path,addedAt}]`、`disabledSkillIds`；串行读改写、同目录临时文件 + `rename`、`0o600`，损坏保留原文件并 `500` |
| `data/mcp-servers.json` | `McpConfigStore` | `version: 1`：每个 Server 的传输定义（`stdio` / `Streamable HTTP`）、启停、单工具禁用集、已信任工具清单缓存与「配置 + 工具清单」SHA-256 指纹；原子 `0o600` 写入 |
| `data/pi/mcp-credentials.json` | `McpConfigStore` | 系统 `safeStorage` 不可用时的隔离凭据块（`version: 1`，`0o600`），只保存 MCP `env` / HTTP Headers 密文或受限于隔离文件的明文块；Renderer、模型与日志永不回传明文 |
| `data/artifacts/<taskId>/` | `LocalFileCapability` / `CommandCapability` | 每个 Task 独立可写受管产物目录（目录 `0o700`、文件 `0o600`）；命令完整日志 `command-<id>.log` 也落在此处；任务删除只清本目录与备份区 |
| `data/backups/<taskId>/` | `LocalFileCapability` | Folder Grant 既有文件首次覆写前的唯一原始副本（`.orig` + `.json`，上限 50 MiB）；对模型与 Seatbelt 子进程完全禁止读写，任务删除时随受管目录隔离清理 |
| `data/skills/<slug>/SKILL.md` | `SkillRegistry` | 应用管理的本机动态技能目录；内置 4 项只读基线优先，其次本机，最后按设置顺序扫描外部只读目录，冲突写结构化诊断 |

### 按需看屏与多模态持久化边界

- `ScreenCapability` 只消费用户主动触发的光标所在屏、单窗看屏、粘贴与拖入图片；暂存图片不设人为张数上限，单图经 MIME/魔数与 32 MiB 边界校验后直接交给 Pi SDK `_normalizePromptImages` 完成缩放与格式适配。浏览器 `observe(screenshot: true)` 仍停留在浏览器动作证据链，不自动并入模型上下文。
- `Workbench` 与 `pi-session.ts` 都以模型 `input.includes('image')` 的 `supportsImage` 结果做发送前校验。非视觉模型在消费 `stagedImageIds` 前返回 `400 UserError`，暂存芯片保留；`agent_events.screenAttachments` 是向后兼容的可选字段。
- 持久模式把图片以 `screen-<uuid>.<ext>` 写入当前任务会话目录（文件 `0o600`），事件记录相对路径。读取时校验任务/事件归属、普通文件、目录 `realpath` 边界、PNG/JPEG/GIF/WebP 魔数与统一 32 MiB 上限；删除任务先将 `screen-*` 与任务自有会话目录（`data/sessions/<sessionId>/`，含持久化图片 base64）原子移入同盘隔离区再删除 SQLite 记录，失败时回滚还原、成功后彻底清除，始终不触碰 `data/pi/` 配置、认证或 `usage_records`。
- `agent_turns.data.imageIds` 是可选的有序暂存图片 UUID 数组，用于跨进程/重启后的请求幂等与提交对账；历史 Turn 不含该字段时按无图片处理。原任务显式切换模型时，Workbench 先释放旧 resident，再事务更新 `agents` 与 `task_participants`，不批量改写其他任务。
- `ephemeral: true` 时 `ScreenCapability` 不写任何图片文件，事件的 `path` 为 `null`。`pi-session.ts` 在公开 `SessionManager.appendMessage()` 写入前把临时图片替换为 `[图片仅当轮内存发送，未落盘保存]`，仅通过 `Agent.transformContext` 在当前 Run 的模型请求投影中补回 SDK 归一化图片；成功、失败、取消、超时及进程强杀均不依赖事后文件清理，且保持 `sessionEntrySchema` 与 `readSavedSessionUsage` 可解析。
- 自动看屏（Wave 4）：发送或语音停麦时 `AutoContextCoordinator` 经注入的 `ScreenCaptureKit` 单帧抓取生成暂存图，并附 `AXUIElement` 前台窗口摘要；失败/无权限/敏感窗口直接跳过且不打断发送，非视觉模型在 `pi-host.ts#normalizeSelection` 与 `Workbench` 两处被拒；开关为 `screenSettings.autoContextEnabled`，岛面不新增常驻提示。
- 桌面操控（Wave 4）：`DesktopCapability` 只在 `desktopControlEnabled` 且辅助功能授权时接受任务，按 `AXUIElement`/URL 优先、`CGEvent`（中文剪贴板保存还原）兜底，`DesktopMutex` 保证同一时刻只有一个前台操控段；`approval.phase` 事件是唯一审批源，`Approval` 只有「批准本次/拒绝」两个动作；`desktop_control` 岛面急停条、`Option+Esc` 与鼠键接管共用 `HostApp.emergencyStopDesktopControl` 这一漏斗，只中止本应用的 Run，绝不关闭用户浏览器或标签页。
- macOS 屏幕录制权限：`systemPreferences.getMediaAccessStatus('screen')` 对「从未询问」与「已拒绝」均返回 `'denied'`（不会返回 `'not-determined'`），因此首次触发系统 TCC 注册须先调用一次轻量 `desktopCapturer.getSources(...)` 再按需引导至系统设置；开发模式权限绑定宿主终端且关闭主窗仅隐藏至托盘单实例，修改系统权限后需彻底退出并重启宿主终端与旧托盘进程。

### 阶段 B 本地文件、受控命令、动态 `Skill` 与共享 `MCP` 边界

- **`LocalFileCapability`（`src/local/`）**：`fs_list` / `fs_read` / `fs_search` / `fs_write` / `fs_edit` / `fs_move` / `fs_trash` 全部经 `CapabilityHub` 代理；`Home` 只装配只读三件套且限当前消息显式附带的 `Context`，`Task` 才拥有完整集合。所有路径经同一 `PathBoundaryGuard`（`realpath` 最近存在祖先、符号链接逃逸与 `..` 穿越、硬禁凭据与 `.env` 黑名单）校验；写入严格限于 `data/artifacts/<taskId>/` 与生效 `Folder Grant`，未授权路径触发 `Folder Grant` 单卡审批（默认「仅本次任务」，可选长期授权，任务结束/`recover()`/`shutdown()` 清空运行期授权）。首次覆写既有文件按 `(taskId, canonicalPath)` 留一份改前快照（≤50 MiB），超过阈值转逐次审批；`fs_trash` 始终逐次审批并经 `HostOs.trashItem` 进废纸篓；文件 `Context` 单条消息在 composer 内累计上限 20 项（宿主任一批次同样校验），读取单次上限 256 KiB / 500 行，二进制返回类型与字节元信息；island `CompanionHandoff` 通过 `stagedFileContextIds` 把已校验暂存项转交工作台/任务/新任务草稿，ACK 后岛内芯片才清空。纯文件 Run 也在执行时间轴内联展示 `Artifact` 画廊（不再只依赖截图触发）。所有跨任务文件与命令读写由共享 `PathPrefixLockManager`（`src/local/path-lock.ts`）按规范化路径前缀做原子 FIFO 读写互斥，且绝不跨 `awaitApproval` 持锁。
- **`CommandCapability`（`src/local/command-capability.ts`）**：仅 `Task` 暴露，受 `commandsEnabled` 总开关控制。Tier 1 固定只读命令与只读 `git` 子命令免批、数组参数直接执行且路径参数必须落在可读边界；Tier 2（任意其他命令、解释器、shell 管道、联网/写入声明）逐次 `Approval` 展示完整命令、工作目录、可写目录、网络态与沙箱状态；Tier 3 提权/系统安全工具、`rm`/`rmdir` 与引用硬禁凭据路径的命令直接 `403`，绝不弹审批。macOS 上 Tier 2 经动态 `sandbox-exec` Seatbelt 运行：写权限仅限当前 Task `Artifact`、生效 `Folder Grant` 与临时目录，凭据/备份区/`.env` 硬拒绝，默认断网；非 macOS 或沙箱不可用时 fail-closed 并在审批卡显式告警。命令不设默认短超时，绑定 Run 生命周期并按进程组 `SIGTERM → SIGKILL`；子进程环境仅透传 `PATH/HOME/LANG/LC_*/TMPDIR`；输出尾部截断 64 KiB，完整日志落 Task `Artifact`。
- **`SkillRegistry` / `SkillCapability`（`src/local/skill-*.ts`）**：扫描内置 4 项只读基线、`data/skills/` 与设置中的外部只读目录，解析 `SKILL.md` frontmatter（内置 ID 绝对优先，其次本机、再外部，冲突与损坏只产生诊断）；每轮仅向 Task 注入精简 `<runtime_context>` 目录，`load_skill` 按需返回正文或同目录只读 `resourcePath`（≤256 KiB，拒绝绝对路径、`..`、符号链接逃逸、硬禁凭据与二进制）。Skill 永不修改工具列表、目录写权限或审批豁免，附带脚本只能经受控命令全流程运行。
- **`McpConfigStore` / `McpPool` / `McpCapability`（`src/mcp/`）**：`@modelcontextprotocol/sdk` 仅允许主进程 `src/mcp/` 导入。设置页支持表单与 `mcpServers` JSON 导入、测试连接拉取工具清单、信任并启用；用户信任时缓存「规范化配置 + 工具定义与注解」SHA-256 指纹。打开 Task 时只按已信任缓存注册 `mcp__<serverSlug>__<toolName>` 代理工具（全局活跃上限 40），零连接、零子进程；首次真实调用由主进程全局共享池按服务单飞去重建连，并实时重算 `listTools()` 指纹，漂移立即断开、阻断并标记待重新信任（Rug Pull 拦截先于审批）。仅 `readOnlyHint === true && destructiveHint !== true` 的工具免批，其余逐次审批；连接空闲 10 分钟回收，禁用/配置变更/宿主 `shutdown()` 立即释放全部连接与 stdio 子进程。远程仅支持 `https://` 或回环 `http://` 的静态 Headers/Bearer，非回环明文 HTTP 拒绝；旧 SSE 仅作单次回退；OAuth 2.1/DCR 明确延后。
- **角色与审批门禁**：Pi 工具装配、`Workbench` 对 `Home` 的能力白名单与各 adapter 入参三层同时限制；`Home` 永不触发本地写入、命令或 MCP 审批。所有本地能力审批复用 `InterventionCoordinator` 的 live waiter 语义（崩溃/重启自动取消，绝不跨重启恢复执行）。

### `data/voice-settings.json`（v1）字段字典与语音边界

Wave 2 语音链路全部归宿主所有：`src/electron/csp.mjs` 保持 `connect-src 'none'`，Renderer 从不调用 `getUserMedia`；原始 PCM 仅在活动轮次内存中流转，转写完成后立即丢弃，绝不写入磁盘。`VoiceStateSnapshot` 里的 `partialTranscript` / `lastTranscript` 只是宿主内存中的瞬时展示字段（供灵动岛实时字幕与最近一次结果使用），同样不落盘、不进入诊断报告；`scripts/doctor.mjs` 仅输出脱敏的模型文件数/字节数、权限摘要与 `voice-worker.log` 告警，绝不打印转写文本或原始音频。Tier 0 由 Swift Helper `native_speech` 提供零下载兜底（`SpeechTranscriber` / `SFSpeechRecognizer` + `AVSpeechSynthesizer`），Tier 1 由隔离 `utilityProcess` 执行本地模型推理；模型按 `data/models/voice/<modelId>/` 原子下载、SHA-256 校验与镜像回退，SQLite 认知与主动提醒表保持在 v10。macOS 打包按最小权限三分签名：主应用 `build/entitlements.mac.plist`（麦克风 + JIT + 关闭库校验，已去掉 `allow-unsigned-executable-memory`）、Electron 子进程 `build/entitlements.mac.inherit.plist`（仅 JIT + 关闭库校验）、原生 Helper `build/entitlements.helper.plist`（仅麦克风），由 `scripts/mac-sign.mjs` 的 `wrapOptionsForFile` 只对 `Contents/Resources/native/wick-helper` 应用 helper plist；`npm run package:smoke` 会在打包产物里实测 helper 握手、`sherpa-onnx-node` 加载与双窗控制台零错误。

`VoicePreferences`（`src/voice/voice-preferences.ts`）按 `src/voice/voice-contract.ts` 的 `voiceSettingsSchema`（v1）以 `0o600` 同目录临时文件 + `rename` 原子替换写入，校验失败保留原文件并回退默认值；字段与默认值以 `voiceSettingsSchema` 为单一真源。未在 schema 显式体现的宿主约束：`voiceHotkey`（默认 `RightOption`，长按 ≥300ms 对讲、短按免手按）由 Swift Helper 经 `NSEvent.flagsChanged` 监听，无需辅助功能权限。

### `data/window-state.json`（v3）持久化与迁移约束

`DualWindowController`（`src/electron/window-topology.ts`）维护该文件，字段、类型与默认值以同文件中的 `persistedStateSchema` 为单一真源。写入以目录 `0o700`、同目录临时文件 `0o600` + `rename` 原子落为 `version: 3`。迁移与运行态约束：读取 v1/v2 时向后兼容（`visible` 按 `stealth = !visible` 迁移；`x`/`y` 仅读取时成对接受且不再写回，灵动岛位置由屏幕物理顶边派生）；`mainBounds` `resize`/`move` 防抖 `300ms` 后保存并在启动时钳位到可见工作区。

## 已知安全边界

- **能力与调试隔离**：跨进程能力动作仅携带通用 `peerActionSchema`（`kind:'capability'` + 能力 ID），浏览器动作 schema 在 `BrowserCapability` adapter 边界按 `.strict()` 校验，仅放行无凭据 `http:` / `https:` URL；`BrowserBridgeServer`（校验 `Origin: chrome-extension://`、4 位核对码与独立凭证）与 `CdpRelay`（随机端口与路径口令）把原始 CDP 严锁在主进程内；断连或退出绝不关闭用户浏览器或标签。
- **CSP 与文件校验**：`src/electron/csp.mjs` 维持严格 nonce CSP（生产态 `connect-src 'none'`、`img-src 'self' data:`）；浏览器动作截图读取校验事件归属、相对路径、`realpath` 边界、`<= 10 MiB` 与 PNG 魔数；多模态图片附件的 `32 MiB` 多格式校验边界见上文「按需看屏与多模态持久化边界」。
- **阶段 B 本地能力边界**：`data/artifacts/<taskId>/` 是每个 Task 的受管可写目录（经受管产物工具与 Seatbelt 写入白名单）；同名根下的 `data/backups/<taskId>/`、`data/local-capabilities.json`、`data/mcp-servers.json`、`data/pi/` 仍在路径校验与 Seatbelt 策略中硬禁读写。MCP `env`/Headers 只经 `safeStorage` 加密或隔离 `0o600` 凭据块落盘，IPC 快照仅返回键名与掩码状态；`@modelcontextprotocol/sdk` 由 `npm run check:ui` 机械限制为仅 `src/mcp/` 可导入。
- **语音信任边界**：麦克风与播报只经宿主 `VoiceService` 与 Swift Helper/隔离语音 Worker；`sherpa-onnx-node` 仅允许 `src/voice/voice-worker.ts`（构建为 `dist/electron/voice-worker.mjs`）加载，机械护栏会拒绝 `src/electron/`、`src/core/` 与主进程 bundle 的运行时导入；语音设置不含原始音频、转写全文或凭据；状态快照仅携带内存态瞬时的 `partialTranscript` / `lastTranscript`，不含原始音频或凭据，诊断报告同样脱敏且不打印转写文本或音频。

## Pi SDK 依赖与升级维护

`@earendil-works/pi-ai` 与 `@earendil-works/pi-coding-agent` 锁版对齐、薄适配导入白名单（`ALLOWED_PI_IMPORT_FILES`）、`noTools: 'builtin'`、SessionEntry 覆盖与 OAuth 回调页 SHA-256 校验均以 [scripts/check-pi-sdk.mjs](../scripts/check-pi-sdk.mjs)（`npm run check:pi-sdk`）为单一真源自动校验。
