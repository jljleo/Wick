# WALLA 需求基线

> 本文件已清除旧版大画布与废弃路线冗余规格。产品标准词汇见 [GLOSSARY.md](../GLOSSARY.md)，两阶段转型详细决策见 [v1 规划地图](../.scratch/walla-desktop-assistant/map.md) 与 [v2 灵动岛改版规划地图](../.scratch/walla-island-pivot/map.md)。

## 一、当前代码已验证底座（保留生效）

1. **受控浏览器执行与隐私**：
   - 经本机回环 `BrowserBridgeServer`（4 位核对码应用内审批 + 每浏览器独立 `0o600` 凭证 `data/bridge.json`）连接用户日常 Chromium 浏览器；
   - 经 `CdpRelay` + `BrowserDriver` 向 Pi 会话提供 10 个固定原子浏览器工具（`list_tabs`、`open_tab`、`focus_tab`、`navigate`、`observe`、`click`、`fill`、`press`、`scroll`、`wait_for`），支持 `click` 衍生新标签追踪；
   - **永不关闭用户浏览器进程或任何已有标签页**；断连、停止、归档或退出仅 `detach` 调试会话并关闭本机服务。
2. **模型运行时、凭证与用量隔离**：
   - 多供应商 API Key / OAuth 认证与全局配置独立保存在 `data/pi/`（`settings.json`、`auth.json` 等）；
   - `usage_records` 采用无外键快照按 `session_id + entry_id` 去重保存，任务删除或数据库演进时完整保留历史用量；
   - 模型调用失败按认证、额度、网络与中止分类，支持人机协同（`submit_plan`、`request_user_input`）。
3. **宿主信任与安全底线**：
   - 所有 IPC 与扩展 WebSocket 消息在宿主边界用 Zod `.strict()` 校验；原始 CDP 严禁进入 Renderer 与 `utilityProcess`；
   - 严格保持 `src/electron/csp.mjs` nonce CSP（生产态 `connect-src 'none'`、仅放行 `img-src 'self' data:`）；截图读取校验归属、路径边界与 PNG 魔数。

## 二、WALLA 目标需求（Wave 1–4 已合入，阶段 A 工作区已实现、待合入；后续按 [ADR-0005](./adr/0005-personal-companion-cognition-and-proactivity.md) 分为阶段 B–D 待实施）

- **唯一助手、`Home`（专属对话）与单层扁平自动 `Task`**（[GLOSSARY.md](../GLOSSARY.md)、[05-领域模型与任务拆解](../.scratch/walla-island-pivot/issues/05-redesign-domain-model-and-agent-task-splitting.md)）：以单一 `WALLA` 形成全局 `Home`（中文界面「WALLA · 专属对话」）+ 单层扁平 `Task` → 串行 `Run` → `Artifact` / `Intervention`（`Approval` / `Plan` / `Input`）+ 统一 `Context` + `Folder Grant`。简单问题在 `Home` 直接作答；明确复合目标由 Agent 自动拆立并运行 1~N 个并发 `Task`；连续追问智能判断并自动续接近期关联 `Task`（支持用户一键覆盖改开新任务）；在主工作台单 `Task` 详情页内发送的消息天然绑定当前 `Task`。
- **顶部灵动岛与工作台双窗演进**（[ADR-0001](./adr/0001-dual-window-companion-topology.md)、[08-灵动岛交互拓扑](../.scratch/walla-island-pivot/issues/08-design-dynamic-island-topology-and-state-machine.md)、[09-交互原型定稿](../.scratch/walla-island-pivot/issues/09-prototype-dynamic-island-and-auto-task-flow.md)）：Wave 1 起用固定透明 `enableLargerThanScreen` GPU 变形画布 + 共用轻量签名 Swift Helper 替代旧版浮窗小方盒，实现刘海屏无痕融合、无刘海/外接屏细胶囊、光标跟屏、7 种活态、8 级优先级仲裁、刘海贴合 `[对话 | 任务 N]` 顶部统一抽屉与三段式底栏，以及「主窗聚焦时顶部灵动岛保持可见 + 托盘投屏隐身」。
- **触发即拍隐身看屏、混合桌面操控与防误伤护栏**（[ADR-0003](./adr/0003-auto-context-and-desktop-control-boundary.md)、[架构与数据](./architecture.md)）：Wave 4 已落地——全应用只开放视觉模型，灵动岛或全局语音发送/停麦瞬间由 `ScreenCaptureKit` 零闪烁纯内存抓取前台活动窗口并附 `AXUIElement` 摘要（绝不在岛挂提示、截图不写 `session.jsonl`）；按 `只读抓取 > 已连接 Chrome 扩展后台 WALLA 标签组 > L2.5 AXUIElement/URL > L3 CGEvent（含中文剪贴板保存/粘贴/还原）` 自动路由并持前台桌面互斥锁；高危外部副作用逐次 `Approval`，配三层急停（显眼急停条 + `Option+Esc` 动态热键 + 鼠键接管挂起 `needs_review`）；具体默认开关值与配置结构以 `ADR-0003` 及 `docs/architecture.md` 为单一真源。
- **开源零付费语音链路与双热键入口**（[ADR-0004](./adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)、[03-开源语音调研](../.scratch/walla-island-pivot/research/03-zero-cost-opensource-voice-stack.md)、[07-语音交互策略](../.scratch/walla-island-pivot/issues/07-decide-voice-workflow-and-opensource-engine.md)）：Wave 2 提供 macOS 原生语音零下载兜底 + Swift Helper 统一采集/播放 + `utilityProcess` `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small` STT + 可选 `Kokoro-82M` TTS，带国内镜像、禁用逆向在线接口、保持 `connect-src 'none'` 零放宽），保留 `Alt+Space` 唤出文字抽屉并新增独立语音热键（macOS 默认右 `Option` 长短按双用）、瞬时 `×`/`↑`、确定性「以声回声」短句播报与原始录音纯内存不落盘。
- **个人认知、空闲反思与「WALLA 眼中的我」（阶段 A，[ADR-0005](./adr/0005-personal-companion-cognition-and-proactivity.md)）**：`src/core/` 内提供无 Electron 依赖的 `CognitionModule`，坚持事实（`Task`/`Artifact`）、认知（`MemoryItem`/`AttentionItem`/`RetractionTombstone`）与授权三权分立；明确指令与撤回在当轮经受控认知 Tool 即时生效，隐性习惯在设备清醒且用户空闲窗口由 `Dreamer` 增量整理并结合反例收窄适用范围，推测偏好静默生效且透明可撤；支持 L1 停止使用（含墓碑防复生与同会话撤销声明）与 L2 彻底抹除两级遗忘；对话纠正与工作台「WALLA 眼中的我」共用唯一写入入口。
- **本地能力沙箱（阶段 B / 原 Wave 5，[ADR-0002](./adr/0002-local-capability-sandbox-and-approval.md)）**：主进程 `CapabilityHub` 独占代理执行（Worker 保持 `noTools: 'builtin'`）、专属默认 `Artifact` 目录 + 拖入只读 `Local Path` + 显式 `Folder Grant`、废纸篓唯一删除（逐次审批）、无默认短超时的三档受控 `Command`、`data/skills/` + 手动添加外部技能目录与主进程 `@modelcontextprotocol/sdk` 共享懒加载 MCP（保留 `0o600` 独立 JSON 配置）。
- **守约、主动请缨与灵动岛三层容量投影（阶段 C，[ADR-0005](./adr/0005-personal-companion-cognition-and-proactivity.md)）**：`ProactivityModule` 严格三分阻塞型 `Intervention`、跨重启一次性 `Commitment`（休眠超期静默失效不补发、条件已解静默归档）与可忽略 `Offer`（绝不阻塞、未选不执行、接受仅返回转交意图且不绕过 `Approval`）；开箱采用克制默认档位 A（仅内部任务/守约与唤醒交接默认开启，闲聊请缨候选与 MCP 外部信号源按源勾选开启）；纯函数 `IslandSurfaceProjector` 统一提供焦点单卡 + `+N` 角标 + 展开分组全览（同源交付与请缨合并单卡）。
- **不限并发、排他租约与品牌重命名（阶段 D / 原 Wave 6–7）**：产品层不设任务并发数量上限（`waiting_intervention`/`paused` 不占槽）、`(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、空闲 worker LRU 休眠、FIFO `Intervention` 队列、完整保留 `usage_records` 与 `data/pi/*` 的平滑 SQLite 迁移、物理重命名 `WALLA` 及多系统权限渐进式引导（通用周期性 `Schedules / Cron` 仍留待后续演进）。

## 三、工程边界

全局防跑偏铁律、信任边界、用户数据隔离、保护用户浏览器与 Git 纪律见 [AGENTS.md](../AGENTS.md)。涉及重大结构或安全面改动时 **Ask first**：引入尚未批准的新第三方运行时依赖（`@modelcontextprotocol/sdk` 已批准用于 Wave 5，其余需先问）、修改 [csp.mjs](../src/electron/csp.mjs)、或执行 SQLite schema 迁移（`v8 → v9+`）。
