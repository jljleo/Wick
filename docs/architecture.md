# Wick 架构与权限

> 下节记录 2026-12-17 确认的目标分工。从“关键取舍”起记录当前实现与数据契约。[术语](../GLOSSARY.md)、[产品边界](../PRODUCT.md)与[数据字典](data-dictionary.md)各自维护，实施顺序见 [任务](../tasks/todo.md)，外部接口的已知限制见 [验证记录](design/2026-12-17-wick-validation.md)。

## 目标分工（设计决策，含尚未接入的能力）

沿用 Electron 宿主、macOS Helper、Pi 适配层、Workbench 和现有调度器。保留语音、看屏、浏览器、审批、个人认知和提醒能力。新增外部会话管理时将外部工具特有的控制逻辑隔离，按真实需求拆分职责。M1 的目标契约见 [ADR 0001](adr/0001-external-session-ledger.md)。宿主按开发工具顺位选择新编码委托的执行者，并在投递前核实连接、共享同意及可选的项目目录。当轮必要的看屏图像可随交办直发。SQLite v11 轻量账本只保存关联、回执与核对信息。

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
| 受托结果核对、异常判断、用户追问或综合简报 | 按需读取要求、结果与证据，由 Main 补足判断。按[核对与独立验收约定](../PRODUCT.md#目标体验)处理关键证据缺口。 |

**追问已有证据**　先核对目标轮次的可见记录。在授权和预算内，将本次交付的关键缺口合并，向原会话追问一次。追问只索取已有记录，不要求重新测试、改动文件或转交其他执行者。无权追问、预算不足或仍缺证据时，标明未核实项。用户明确委托的独立验收单独说明检查范围和结果。

**已获授权的返工**　按[产品约定](../PRODUCT.md#目标体验)续接原委托，每轮对照有效要求和本轮验收证据判断进展。发起下一轮前核实剩余授权和预算。达到停止条件时保留已完成项、未解决的问题和需要用户决定的事项。具体轮次和预算上限留到工程设计时确定。

**外部交办的回执**要区分请求已排队、对方已接收、已开始执行和本轮已结束。补充要求还要分清已追加到当前轮与等下一轮处理。回执缺失时先核对，断连或重启后不盲目重发。初次交办与补充均以投递 ID 作为 clientUserMessageId。只在同一原生线程的用户消息 clientId 唯一匹配轮次时确认送达，不根据相同文本或空快照判定。手动重投前复核未确认记录，宿主校验跟进状态与最新回执，以新投递 ID 在原线程重投。首次投递且 Codex 明确报告原线程没有历史时，用户确认重投后可在同一目录新建会话，保留原回执。补充不会切换线程。原始输入仅在宿主内存中按投递 ID 保留，双窗只接收现场可用标记。从首次投递开始计时，5 分钟后自动清理并通知双窗。重投不续期、不重新截屏。收到确认、停止跟进、撤销连接或退出时释放。现场丢失时需明确确认仅重投文字。观察端状态冲突时只展示最后确认的进度和时间。按会话与轮次识别重复结果，同一结果只提示一次。

**原生端与 Wick 的边界**由用户委托决定。用户打开原会话查看或直接补充要求时，Wick 继续跟进本次委托，不停止任务、不抢占写入权、不重复投递。能确认属于本次委托的有效补充纳入结果核对，无法确认是否生效时标明未知。用户明确接手则停止本次跟进，保留可续接的关联。停止跟进、撤销访问和请求取消执行分别处理。外部工具使用自身权限，不能假定受 Wick 的目录授权、命令沙箱或路径锁约束。Wick 的内部 Pi、私有工具、凭据和记忆库不作为外部服务开放。

**冲突更正**　核实目标会话、当前轮次和执行端可用的控制能力。仅在有权限且支持安全暂停和恢复时优先暂停冲突任务。确认暂停后，核实更正已应用且不会重复执行，再按原授权继续。仅能取消时由用户决定，不能将取消后重发当作暂停和恢复。停止观察不改变执行状态。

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

### Main 交办给 Codex

不同项目共享一个托管的 Codex app-server。为避免并发建线程时原生信任记录相互覆盖，宿主依次发出建线程请求，各线程的执行仍可并行。宿主用 `thread/start` 的 `cwd` 传递用户确认的项目目录，后续按原生线程和轮次投递，审批按请求 ID 回传。Codex 自行管理项目信任，可能将目录信任记录写入 `~/.codex/config.toml`。Wick 不直接改写或回滚这些记录，不替用户授予信任，不放宽沙箱和审批策略。

Wick 退出时关闭宿主连接。独立的 `codex-relay` 保留正在执行的轮次所需的标准输入输出，拒绝未答复和新到的授权请求，不发起新轮次。全部在途轮次结束后关闭 app-server 并退出。重启时若另一观察端返回 `interrupted` 且 `completedAt` 为空，宿主按原线程和轮次退避只读复查，最多 15 次。仍无终态则保留最后确认的进度，不重发。

Main 调用 dispatch_tasks 必须声明任务类别（development 或 general），不能指定执行者。普通任务由 Wick 内置执行。开发任务由宿主依据当轮用户原话中的明确指令（如「让 Codex 修复」「请 Wick 处理」）或设置顺位路由。模型改写、截图、项目名和工具结果不作为点名依据。Workbench 优先采用显式绝对路径与附带目录。其余项目名与窗口标题、网址和本地监听进程的工作目录共同消歧，线索冲突时先确认。Codex 配置中的项目名只供匹配。监听目录未匹配已知项目时，作为待确认候选。首次或多选时由宿主创建用户待办，选择候选或输入绝对路径后才更新确认记录。模型没有目录确认参数。无候选时省略 thread/start 的 cwd，账本使用 Codex 返回的 thread.cwd，不将默认工作目录登记为已确认项目。

交办只取本轮原话、桌面现场、浏览器标题和地址、显式文件引用与已准备的图片。自动看屏遵循原有显式图片优先规则。模型的任务改写、拼接后的运行上下文和记忆不参与组装。一次 Main 轮次向 Codex 整体投递一次，收到回执即可继续对话。查询、补充和打开原会话由 Main 专属的 `external_session` 动作处理，目标不明先澄清。补充与首次交办使用相同的当轮现场规则，项目线索与原会话冲突时不投递。带现场的补充若被明确拒绝，不自动降级为纯文本排队。收到补充不解除原有等待确认。打开原会话时按 macOS 注册的应用标识优先唤起 Codex，失败再尝试终端。仅在确认终态且无活跃轮次、未确认投递、排队补充和待释放的写入权时显示普通入口。主进程在打开前重新校验。停止跟进不触发中断。

命令和文件变更默认单次批准。会话授权交由 Codex 管理，释放后失效。命令请求提供 availableDecisions 时，持续授权必须命中该列表。仅按原生提案保存命令前缀或匹配主机的网络允许规则。两窗二次确认后仅提交请求键和期限，宿主校验并构造响应。Wick 不保存授权规则。缺少文件范围时，只采用同一线程、轮次和操作的变更明细，范围变化作废旧卡。额外权限由宿主保管原始范围，可授权本轮或本次会话。非敏感问题按问题 ID 回答，语音只填入发起窗口对应的回答框。旧版命令和文件审批按 conversationId 关联线程，使用旧版批准或拒绝结构。MCP 确认表单要求有当前轮次、明确提示和可安全构造的一次性答复。仅按表单明确提供的会话或长期枚举回传，服务禁用持久化时不提供长期选项。URL、缺少轮次或无法安全填写的表单返回 cancel。敏感或无法解析的问题返回空答案，未支持的服务端方法返回 JSON-RPC 错误。无请求 ID 的等待事件只展示状态。拒绝不触发中断、跳转或取消排队补充。

宿主只核对跟进中且已绑定的目标轮次。协议命令、退出码与变更文件可作为事实，最终文本与追问回复只作自报。项目确认只决定交办目标。Git 核查经 LocalFileCapability 复核生效的长期文件夹授权，拒绝凭据、任务产物、非规范根目录和重定向的 `.git`。macOS Seatbelt 限制 Git 对项目数据的读取，禁止写文件、联网和派生进程。检查失败或差异为空时保留缺口。当前工作区差异不能证明历史提交或本轮变更归属。

仍有缺口时，在已同意连接、用户未禁止追问、有执行记录且没有排队补充的情况下，每轮最多发起一次只读、禁网、无审批提权的已有记录追问。先写占位和核对快照，再从目标轮次创建临时只读分支，避免覆盖原线程后续轮次的授权。分支不可用、断连、重启或等待回复满 60 秒时保留缺口，不重发。收到回复或结束等待后才提交核对与提醒水位。Main 和灵动岛共享快照，通过外部会话与目标轮次一起确认已读，无需新建 Offer 或周期任务。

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
  ├─ MacosHelperSupervisor（src/electron/macos-helper.ts）：监管 `native/macos-helper/{main,DesktopControl}.swift`（由 `scripts/build-macos-helper.mjs` 编译至 `dist/native/wick-helper`）子进程的 NDJSON 生命周期、刘海/多屏指标、全局拖拽唤醒事件、macOS 音频采集/播放（`ready` 声明 `display_geometry`、`drag_monitor`、`native_speech` 能力）与桌面操控请求（`desktop_control`/`screen_capture` 能力、隐藏 helper 截图进程与人类鼠键接管事件），按指数退避重启并在不支持平台降级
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
- **会话与轮次**　用户以 Session 管理工作。`taskId` 保留导航、目录、授权和归档归属，`sessionId` 标识实际参与会话，`runId` 标识一次执行。主会话发起交办和目标会话执行使用各自的 Run。主会话按 `requestId` 和原输入去重，重放直接查原 Run 及其交办事件，排除后来发起的改派。改派仅停止仍在执行的原续接轮次，保留其他参与会话的执行和待办。
- **执行证据**　`readTaskOutcome` 默认取最新轮，宿主持有交办回执时可指定已核实的 `sessionId` 和 `runId`。`runEvidence` 只查目标轮，找不到时为 `null`。顶层 `artifacts` 与 `artifactCount` 汇总所有参与会话最近 500 条事件，包含没有轮次的旧记录。两组分别按类型和路径去重，先计数再展示最近 12 项，引用保留来源会话和轮次，隐藏绝对路径。写入事件无法证明当前文件内容。`inspect_task` 仅接受 `taskId`，守约读取最新轮，显式文件仍须经过当前读取授权。`TaskSettled` 按完成事件中的会话和轮次核对证据，归属不符或已被新轮次取代时不触发提醒。
- **待办身份**　宿主用实际会话和事项类型区分待办，方案含方案 ID 和修订号，问题含请求 ID，授权含审批 ID，结果核对含执行 ID。`interventionKey` 与 `reviewInterventionKey` 是快照字段，供双窗匹配焦点与草稿。提交仍校验归属、等待状态和选项。两窗核对外部执行结果时提交 `taskId` 和卡片对应的 `runId`，宿主只接受仍待核对的当前轮次，过期或重复确认返回 409。重启后方案与问题按持久事件恢复，所有未决 Approval 在重启时取消，不能重新批准。临时文件夹授权同时清空，长期授权按当前配置核验。
- Plan/Input/Approval 按 `InterventionCoordinator` 单调递增的 `arrivalSeq` 跨 `Home` 与并发 `Task` 全局 FIFO 排序；岛审批卡按 `interventionKey` 锁定当前焦点，新到达审批只增量角标不抢占用户光标下的卡片。`mergeIslandPendingInterventions` 合并活体与持久化待办时保留原始 `agent_events.at`（`PendingAction.occurredAt`），任务后续更新不得改变恢复后的 FIFO；回答成功落库后同步消费 live waiter，持久化失败保留可重试等待项，同一 Session 仍有其他阻塞等待时不恢复 Run 计时。暂停任务不能通过历史待办隐式启动 Run，须先取消待办再走明确的「调整并继续」。崩溃恢复保留仍有效的 Plan 和 Input，用户明确回答后才可继续。
- 浏览器 `cleanupSession()` 无论 detach 成败都失效旧 peer 缓存；当前 Run 保留真实释放失败，后续 Run 按需建立新 peer。空闲 Worker 回收与手动退出共享退出记账，自动回收持久化 `exitReason='idle'`。
- **前后台分工与并发调度**：`Home` 是独立领域投影（`workspace_tasks.data.home` 为 true，不进入 `workspace().tasks`），独占前台实时浏览器（`observe`/`navigate`/`click`/`fill`/`scroll`/`wait`/`open_tab`）与桌面操控工具，`sendHomeMessage` 与 Home 的 `interveneTask` 接纳可选 `target` 标签，宿主在 `BrowserCapability` 与 `DesktopCapability` 强制校验 `role === 'home'`；后台 `Task` 彻底剥离前台工具（后台 `sendTaskMessage`/`interveneTask` 传 `target` 返 403），专注 `web_fetch`、本地文件、受控命令、`Skill` 与 `MCP`，异会话后台 `Task` 不限并发执行，已退役 `'queued'` 状态与全局 `workspace.busy` 锁。Home/岛屿 Composer 以 `{browserId, tabId}` 保存每轮显式标签选择，`VoiceCoordinator`、`CompanionHandoff` 与失败重试保留该轻量目标，发送时由共享 `resolveBrowserTargetContext` 按最新浏览器树补全标题和 URL；后台 Task 的 `runtimeContext` 不注入前台标签元数据。`Home ↔ Task` 引用以 `agent_events.data.taskDispatch`（`spawned|continued|reassigned`）严格写入、宽松读取历史行；模型每轮看到的 `<runtime_context>` 由 `transformContext` 仅注入最新用户消息、绝不写入 `session.jsonl`。
- **浏览器临时标签清理**：扩展 `tabGroups` 在 `Home` 操控浏览器时以后台标签加入 `Wick` 橙色组（保活闹钟 `wick-bridge-keepalive`，`onInstalled` 清理旧 `codelead-bridge-keepalive`）；`BrowserPeerSession.createdTabIds` 只记录 `open_tab` 明确创建的后台标签（`click` 打开的标签可能由用户或页面创建，不纳入自动关闭），只有 Run `succeeded` 且结果确定时才经 `cleanupTempTabs` detach 后关闭，停止/取消/失败/待核对/删除/退出只释放调试连接，绝不关闭用户浏览器或既有标签。
- **三层老用户数据目录原地兼容（`src/electron/profile-paths.ts`）**：打包产品 `Wick`（`com.wick.app`）启动时如 `Wick` 目录尚无持久化数据，按 `Wick ← WALLA ← GoalLead` 顺序原地沿用最新的老目录，零搬移、零删除用户凭据与历史库。
- `HostApp.shutdown()` 与 `before-quit` 共用唯一幂等资源关闭流程，清理 IPC、快捷键、托盘、监听器、Workbench、PiHost、BrowserBridge 与 Store；公开 shutdown 不调用 `app.quit()`，失败可重试，原生 before-quit 成功后才继续退出。
- **个人认知（`CognitionModule`）**：`src/core/cognition-module.ts` 零 Electron 依赖，对 `Workbench` / IPC 只暴露 `buildTurnContext`、`applyUserAction`、`inspect`、`consolidate` 四个接口。主对话 `manage_memory` 工具与 4 条 `cognition:*` IPC 共用 `applyUserAction()` 的唯一写入入口；`runtimeContext` 先保留既有任务/桌面上下文，认知段最多 700 码点，剩余不足 80 码点时整块省略，总预算始终 ≤ 4,000。`ElectronPowerAdapter` 只观察 `powerMonitor` 的空闲、锁屏、电池与休眠（绝不使用 `powerSaveBlocker`）；`CognitionIdleScheduler` 仅在无活跃 Run、达到空闲阈值或锁屏、电源规则允许时运行，新 Home/Task 发送、`suspend` 或 `shutdown()` 立即中止在途整理。Dreamer 经控制面 `complete_json` 单次推理并独立记账为 `session_id = 'cognition:dreamer'`，零新增时 0 次模型调用。整理结果不进入主动提醒调度。
- **主动提醒**　`ProactivityScheduler` 直接处理任务结束、守约到期和启动或解锁清理。`ProactiveSourceAdapter` 只负责外部轮询。只读外部源 `src/mcp/mcp-proactive-source.ts` 复用 `McpConfigStore` + `McpPool`，默认关闭，仅轮询已启用且已信任、`readOnlyHint === true && destructiveHint !== true` 的工具，按 `pollIntervalMinutes`（≥15）节流，对规范化响应算 SHA-256 并以 `cognition_meta` 严格键 `proactivity:mcp-source:<sourceId>` 持久化哈希/上次轮询时间；哈希未变 0 次门禁评估，`McpDriftError` 立即停用该源并 `markRetrust`，绝不静默重试。守约 `entityRefs` 中 `mcp:<sourceId>` 经同一只读校验通道取证，服务禁用/漂移/网络失败一律 `evidence.readable = false`。本地 `entityRefs` 必须经 `LocalFileCapability.assertRevealable` 的只读边界（关联任务 `artifacts/` 或生效 `Folder Grant`）；撤销授权、越界、缺失或凭据文件直接转 `unverifiable`，绝不读取任意可读路径。
- **工作台控制面与逐条已读**：`CognitionPanel` 内的「守约与主动提醒」只消费 `proactivity:state` 投影：进行中/最近完成的 `Commitment`（时间窗、三态结果、pending/offered 取消）、活跃 `Mute Rule`（24h 剩余或「永久」、撤销、手动静音）、总开关 / 内部任务、到期守约、可选外部 MCP 三项来源 / 每日 `proactivity:gate` 预算，以及可选的只读 MCP 信号源绑定（只列出 `mcpList()` 中 `enabled && status === 'trusted'` 的 Server 与 `readOnly && !destructive && enabled` 工具；整组 `mcpSources` 经 `proactivity:settings:update` 保存并由宿主再次校验，400/403 原样上屏；Rug Pull 暂停绑定显示「待重新信任」）。`WorkbenchView` 只把当前查看的 `taskId` 上报 `companion:focus-task:set`，未选中任务或卸载时上报 `null`；主窗获得焦点本身不再清空任何未读交付。查看/确认/预览任务、或在同任务复合卡上接受/`dismissOnce`/静音时，宿主确定性撤回该任务绑定的活跃 `Offer` 并同时清除未读交付，保证同任务不会二次弹卡。

## 能力与数据边界

表列、事件 JSON、用户文件、版本迁移与删除规则见[数据字典](data-dictionary.md)。

### 按需看屏与多模态持久化边界

- 手动看屏和附件通过 `ScreenCapability` 接收用户主动触发的光标所在屏、单窗看屏、粘贴与拖入图片；暂存图片不设人为张数上限，单图经 MIME/魔数与 32 MiB 边界校验后直接交给 Pi SDK `_normalizePromptImages` 完成缩放与格式适配。浏览器 `observe(screenshot: true)` 仍停留在浏览器动作证据链，不自动并入模型上下文。
- `Workbench` 与 `pi-session.ts` 都以模型 `input.includes('image')` 的 `supportsImage` 结果做发送前校验。非视觉模型在消费 `stagedImageIds` 前返回 `400 UserError`，暂存芯片保留；`agent_events.data.screenAttachments` 是向后兼容的可选字段。
- 持久模式把图片以 `screen-<uuid>.<ext>` 写入会话工作目录 `data/browser-tasks/<sessionId>/`（文件 `0o600`），事件记录相对路径。读取时校验任务/事件归属、普通文件、目录 `realpath` 边界、PNG/JPEG/GIF/WebP 魔数与统一 32 MiB 上限；删除任务先将 `screen-*` 与任务自有会话目录（`data/sessions/<sessionId>/`，含持久化图片 base64）原子移入同盘隔离区再删除 SQLite 记录，失败时回滚还原、成功后彻底清除，始终不触碰 `data/pi/` 配置、认证或 `usage_records`。
- `agent_turns.data.imageIds` 是可选的有序暂存图片 UUID 数组，用于跨进程/重启后的请求幂等与提交对账；历史 Turn 不含该字段时按无图片处理。原任务显式切换模型时，Workbench 先释放旧 resident，再事务更新 `agents` 与 `task_participants`，不批量改写其他任务。
- `ephemeral: true` 时 `ScreenCapability` 不写任何图片文件，事件的 `path` 为 `null`。`pi-session.ts` 在公开 `SessionManager.appendMessage()` 写入前把临时图片替换为 `[图片仅当轮内存发送，未落盘保存]`，仅通过 `Agent.transformContext` 在当前 Run 的模型请求投影中补回 SDK 归一化图片；成功、失败、取消、超时及进程强杀均不依赖事后文件清理，且保持 `sessionEntrySchema` 与 `readSavedSessionUsage` 可解析。
- **自动看屏**　[自动上下文](../src/screen/auto-context.ts)默认开启。唤起时记录目标，灵动岛发送或全局语音提交时按需获取一帧。工作台发送、显式附图、关闭开关或没有目标时跳过。同一 Home 请求重放时不重新捕获。自动帧只在当轮使用，可能发送给当前视觉模型。
- **捕获范围**　[原生 Helper](../native/macos-helper/DesktopControl.swift) 优先选择前台窗口，找不到时可回退到显示器。[捕获服务](../src/screen/screen-capability.ts) 在系统不支持或 Helper 不可用时可回退到光标所在屏幕。不能保证自动过滤敏感窗口。未获录屏权限时不取图，仍可能提供应用名和窗口标题。成功时还可能附带同一应用的选中文本，均按不可信上下文处理。外部交接另行核实授权。
- 桌面操控仅限 Home。`DesktopCapability` 只在 `desktopControlEnabled` 且辅助功能授权时接受任务，按 `AXUIElement`/URL 优先、`CGEvent`（中文剪贴板保存还原）兜底，`DesktopMutex` 保证同一时刻只有一个前台操控段；`approval.phase` 事件是唯一审批源，`Approval` 只有「批准本次/拒绝」两个动作；`desktop_control` 岛面急停条、`Option+Esc` 与鼠键接管共用 `HostApp.emergencyStopDesktopControl` 这一漏斗，只中止本应用的 Run，绝不关闭用户浏览器或标签页。
- macOS 屏幕录制权限：`systemPreferences.getMediaAccessStatus('screen')` 对「从未询问」与「已拒绝」均返回 `'denied'`（不会返回 `'not-determined'`），因此首次触发系统 TCC 注册须先调用一次轻量 `desktopCapturer.getSources(...)` 再按需引导至系统设置；开发模式权限绑定宿主终端且关闭主窗仅隐藏至托盘单实例，修改系统权限后需彻底退出并重启宿主终端与旧托盘进程。

### 本地文件、受控命令、动态 `Skill` 与共享 `MCP` 边界

- **`LocalFileCapability`（`src/local/`）**：`fs_list` / `fs_read` / `fs_search` / `fs_write` / `fs_edit` / `fs_move` / `fs_trash` 全部经 `CapabilityHub` 代理；`Home` 只装配只读三件套且限当前消息显式附带的 `Context`，`Task` 才拥有完整集合。所有路径经同一 `PathBoundaryGuard`（`realpath` 最近存在祖先、符号链接逃逸与 `..` 穿越、硬禁凭据与 `.env` 黑名单）校验；写入严格限于 `data/artifacts/<taskId>/` 与生效 `Folder Grant`，未授权路径触发 `Folder Grant` 单卡审批（默认「仅本次任务」，可选长期授权，任务结束/`recover()`/`shutdown()` 清空运行期授权）。首次覆写既有文件按 `(taskId, canonicalPath)` 留一份改前快照（≤50 MiB），超过阈值转逐次审批；`fs_trash` 始终逐次审批并经 `HostOs.trashItem` 进废纸篓；文件 `Context` 单条消息在 composer 内累计上限 20 项（宿主任一批次同样校验），读取单次上限 256 KiB / 500 行，二进制返回类型与字节元信息；island `CompanionHandoff` 通过 `stagedFileContextIds` 把已校验暂存项转交工作台/任务/新任务草稿，ACK 后岛内芯片才清空。纯文件 Run 也在执行时间轴内联展示 `Artifact` 画廊（不再只依赖截图触发）。所有跨任务文件与命令读写由共享 `PathPrefixLockManager`（`src/local/path-lock.ts`）按规范化路径前缀做原子 FIFO 读写互斥，且绝不跨 `awaitApproval` 持锁。
- **`CommandCapability`（`src/local/command-capability.ts`）**：仅 `Task` 暴露，受 `commandsEnabled` 总开关控制。Tier 1 固定只读命令与只读 `git` 子命令免批、数组参数直接执行且路径参数必须落在可读边界；Tier 2（任意其他命令、解释器、shell 管道、联网/写入声明）逐次 `Approval` 展示完整命令、工作目录、可写目录、网络态与沙箱状态；Tier 3 提权/系统安全工具、`rm`/`rmdir` 与引用硬禁凭据路径的命令直接 `403`，绝不弹审批。macOS 上 Tier 2 经动态 `sandbox-exec` Seatbelt 运行：写权限仅限当前 Task `Artifact`、生效 `Folder Grant` 与临时目录，凭据/备份区/`.env` 硬拒绝，默认断网；非 macOS 或沙箱不可用时 fail-closed 并在审批卡显式告警。命令不设默认短超时，绑定 Run 生命周期并按进程组 `SIGTERM → SIGKILL`；子进程环境仅透传 `PATH/HOME/LANG/LC_*/TMPDIR`；输出尾部截断 64 KiB，完整日志落 Task `Artifact`。
- **`SkillRegistry` / `SkillCapability`（`src/local/skill-*.ts`）**：扫描内置 4 项只读基线、`data/skills/` 与设置中的外部只读目录，解析 `SKILL.md` frontmatter（内置 ID 绝对优先，其次本机、再外部，冲突与损坏只产生诊断）；每轮仅向 Task 注入精简 `<runtime_context>` 目录，`load_skill` 按需返回正文或同目录只读 `resourcePath`（≤256 KiB，拒绝绝对路径、`..`、符号链接逃逸、硬禁凭据与二进制）。Skill 永不修改工具列表、目录写权限或审批豁免，附带脚本只能经受控命令全流程运行。
- **`McpConfigStore` / `McpPool` / `McpCapability`（`src/mcp/`）**：`@modelcontextprotocol/sdk` 仅允许主进程 `src/mcp/` 导入。设置页支持表单与 `mcpServers` JSON 导入、测试连接拉取工具清单、信任并启用；用户信任时缓存「规范化配置 + 工具定义与注解」SHA-256 指纹。打开 Task 时只按已信任缓存注册 `mcp__<serverSlug>__<toolName>` 代理工具（全局活跃上限 40），零连接、零子进程；首次真实调用由主进程全局共享池按服务单飞去重建连，并实时重算 `listTools()` 指纹，漂移立即断开、阻断并标记待重新信任（Rug Pull 拦截先于审批）。仅 `readOnlyHint === true && destructiveHint !== true` 的工具免批，其余逐次审批；连接空闲 10 分钟回收，禁用/配置变更/宿主 `shutdown()` 立即释放全部连接与 stdio 子进程。远程仅支持 `https://` 或回环 `http://` 的静态 Headers/Bearer，非回环明文 HTTP 拒绝；旧 SSE 仅作单次回退；OAuth 2.1/DCR 明确延后。
- **角色与审批门禁**：Pi 工具装配、`Workbench` 对 `Home` 的能力白名单与各 adapter 入参三层同时限制；`Home` 永不触发本地写入、命令或 MCP 审批。所有本地能力审批复用 `InterventionCoordinator` 的 live waiter 语义（崩溃/重启自动取消，绝不跨重启恢复执行）。

### 语音与打包

语音链路全部归宿主所有：`src/electron/csp.mjs` 保持 `connect-src 'none'`，Renderer 从不调用 `getUserMedia`；原始 PCM 仅在活动轮次内存中流转，转写完成后立即丢弃，绝不写入磁盘。`VoiceStateSnapshot` 里的 `partialTranscript` / `lastTranscript` 只是宿主内存中的瞬时展示字段（供灵动岛实时字幕与最近一次结果使用），同样不落盘、不进入诊断报告；`scripts/doctor.mjs` 仅输出脱敏的模型文件数/字节数、权限摘要与 `voice-worker.log` 告警，绝不打印转写文本或原始音频。Tier 0 由 Swift Helper `native_speech` 提供零下载兜底（`SpeechTranscriber` / `SFSpeechRecognizer` + `AVSpeechSynthesizer`），Tier 1 由隔离 `utilityProcess` 执行本地模型推理；模型按 `data/models/voice/<modelId>/` 原子下载、SHA-256 校验与镜像回退，SQLite 认知与主动提醒表保持在 v10。macOS 打包按最小权限三分签名：主应用 `build/entitlements.mac.plist`（麦克风 + JIT + 关闭库校验，已去掉 `allow-unsigned-executable-memory`）、Electron 子进程 `build/entitlements.mac.inherit.plist`（仅 JIT + 关闭库校验）、原生 Helper `build/entitlements.helper.plist`（仅麦克风），由 `scripts/mac-sign.mjs` 的 `wrapOptionsForFile` 只对 `Contents/Resources/native/wick-helper` 应用 helper plist；`npm run package:smoke` 会在打包产物里实测 helper 握手、`sherpa-onnx-node` 加载与双窗控制台零错误。

## 已知安全边界

- **能力与调试隔离**：跨进程能力动作仅携带通用 `peerActionSchema`（`kind:'capability'` + 能力 ID），浏览器动作 schema 在 `BrowserCapability` adapter 边界按 `.strict()` 校验，仅放行无凭据 `http:` / `https:` URL；`BrowserBridgeServer`（校验 `Origin: chrome-extension://`、4 位核对码与独立凭证）与 `CdpRelay`（随机端口与路径口令）把原始 CDP 严锁在主进程内；断连或退出绝不关闭用户浏览器或标签。
- **CSP 与文件校验**：`src/electron/csp.mjs` 维持严格 nonce CSP（生产态 `connect-src 'none'`、`img-src 'self' data:`）；浏览器动作截图读取校验事件归属、相对路径、`realpath` 边界、`<= 10 MiB` 与 PNG 魔数；多模态图片附件的 `32 MiB` 多格式校验边界见上文「按需看屏与多模态持久化边界」。
- **本地能力边界**：`data/artifacts/<taskId>/` 是每个 Task 的受管可写目录（经受管产物工具与 Seatbelt 写入白名单）；同名根下的 `data/backups/<taskId>/`、`data/local-capabilities.json`、`data/mcp-servers.json`、`data/pi/` 仍在路径校验与 Seatbelt 策略中硬禁读写。MCP `env`/Headers 只经 `safeStorage` 加密或隔离 `0o600` 凭据块落盘，IPC 快照仅返回键名与掩码状态；`@modelcontextprotocol/sdk` 由 `npm run check:ui` 机械限制为仅 `src/mcp/` 可导入。
- **语音信任边界**：麦克风与播报只经宿主 `VoiceService` 与 Swift Helper/隔离语音 Worker；`sherpa-onnx-node` 仅允许 `src/voice/voice-worker.ts`（构建为 `dist/electron/voice-worker.mjs`）加载，机械护栏会拒绝 `src/electron/`、`src/core/` 与主进程 bundle 的运行时导入；语音设置不含原始音频、转写全文或凭据；状态快照仅携带内存态瞬时的 `partialTranscript` / `lastTranscript`，不含原始音频或凭据，诊断报告同样脱敏且不打印转写文本或音频。

## Pi SDK 依赖与升级维护

`@earendil-works/pi-ai` 与 `@earendil-works/pi-coding-agent` 锁版对齐、薄适配导入白名单（`ALLOWED_PI_IMPORT_FILES`）、`noTools: 'builtin'`、SessionEntry 覆盖与 OAuth 回调页 SHA-256 校验均以 [scripts/check-pi-sdk.mjs](../scripts/check-pi-sdk.mjs)（`npm run check:pi-sdk`）为单一真源自动校验。
