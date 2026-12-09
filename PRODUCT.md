# WALLA 产品约定

## 产品定位

**WALLA**（取意电影 *WALL-E* 的小弟弟：踏实、温暖、低调在桌边搭把手的伙伴）面向通用知识/办公效率型个人用户为主、轻度技术能力为辅，由早期 L2 定位演进为 **L2.5 混合桌面协同、零摩擦自动感知与开源语音个人桌面助手**。v1 与 v2 两阶段产品规划、领域模型、安全边界、双窗拓扑与双形态交互原型均已完成签收（详见 [v1 规划地图](.scratch/walla-desktop-assistant/map.md) 与 [v2 灵动岛改版规划地图](.scratch/walla-island-pivot/map.md)）。

## 当前已运行的代码底座

当前代码层面真实保留并可运行的基线为：

- **WALLA 双窗桌面形态（Wave 1 已落地）**：顶部透明无外框灵动岛（物理刘海/顶边贴合、8 级表面仲裁、`[对话 | 任务 N]` 抽屉、拖拽投喂与全局热键唤起）+ 经典左栏工作台（常驻对话、Run 执行时间轴、Artifact 预览与 Intervention 审批）及分组设置与深色石墨/温润浅色双主题。当前仍受单任务并发执行限制；Phase 2A 多模态传图与按需看屏、Wave 4 静默自动看屏与混合桌面操控均已落地；本地文件授权与受控命令等 L2 能力尚未实施。
- **多模态与按需/自动看屏（Phase 2A + Wave 4 已落地）**：全应用模型目录仅开放视觉模型，支持粘贴/拖入多图、手动截取光标屏或单选窗口，以及灵动岛/全局语音发送瞬间纯内存单帧自动看屏（不做常驻录屏或岛内「看屏中」提示；开关默认值与字段字典以 [ADR-0003](docs/adr/0003-auto-context-and-desktop-control-boundary.md) 与 [架构与数据](docs/architecture.md) 为唯一真源）。
- **日常浏览器自动化引擎**：`BrowserBridgeServer`（4 位核对码应用内授权、`data/bridge.json` 每浏览器独立凭证）+ Chromium MV3 扩展 + `CdpRelay` + `BrowserDriver`（10 个固定原子浏览器工具与衍生标签追踪）；断连或退出 100% 保留用户浏览器与标签页。
- **Pi 运行时与账户账本**：Pi SDK `1.6.0` 隔离 `utilityProcess` 会话、多供应商 API Key / OAuth 认证（`data/pi/`）与按 `sessionId + entryId` 去重的真实历史用量账本（`usage_records`）。
- **宿主机安全边界**：全部 IPC 经 Zod `.strict()` 校验，Renderer 不直接接触文件系统、Shell 或原始 CDP，严格 nonce CSP。
- **开源零付费语音链路（Wave 2 已落地）**：Swift Helper `native_speech` 零下载兜底 + 隔离 `utilityProcess` 运行 `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small int8` STT + 可选 `Kokoro TTS`），独立语音热键长短按一体、`×`/`↑` 即时收口与确定性「以声回声」；原始录音纯内存零落盘，`connect-src 'none'` 与 SQLite v8 均未改动。

## WALLA v2 7 波次路线（Wave 1–4 已落地，Wave 5–7 待实施）

以下 v2 改版与 L2 本地能力规划均已完成拍板冻结。**Wave 1–4 已写入并验证于 `src/`**，Wave 5–7 将按 [tasks/todo.md](tasks/todo.md) 顺序推进：

- **Wave 1 — 顶部灵动岛与 Shared Swift Helper（[ADR-0001](docs/adr/0001-dual-window-companion-topology.md)，已落地）**：固定透明 GPU 变形画布顶部灵动岛 + 共用轻量签名 Swift Helper 取代 v1 浮窗；刘海屏静息无痕融入硬件刘海、无刘海/外接屏顶边细胶囊、光标跟随换屏与托盘投屏隐身；提供 7 种活态、8 级优先级仲裁、`[对话 | 任务 N]` 顶部统一抽屉（支持岛内直聊与工作台联动）且主工作台聚焦时灵动岛常驻不隐身。
- **Wave 2 — 开源零付费语音链路（[ADR-0004](docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)，已落地 2026-12-07）**：Tier 0 macOS 原生零下载兜底 + Tier 1 `utilityProcess` 隔离 `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small` STT + 可选 `Kokoro-82M` TTS，带镜像切换、禁用逆向语音接口、绝不强制付费 API），独立语音热键（macOS 默认右 `Option`，长按对讲/短按免手按）与 `×`/`↑` 即时收口，「以声回声」确定性短句播报与原始录音纯内存零落盘已实现；Wave 2 未包含 `Paraformer` 流式识别与 Tier 2 可选云端语音。
- **Wave 3 — `Home`（专属对话）、Agent 自动拆分 `Task` 与浏览器重审（已落地 2026-12-09）**：全局 `Home` 独立于任务列表，Home 通道与 Task 单槽 FIFO 并行；明确复合目标持久化为 `Home ↔ Task` 引用卡，支持跳转、暂停/取消、续接与「改为新任务」；无扩展只读 `web_fetch`（SSRF/重定向/大小/超时护栏）与 Chrome `tabGroups` 后台标签并存，仅清理自建临时标签，永不关闭用户浏览器或既有标签；主工作台与灵动岛输入区不再要求手动选择网页标签。
- **Wave 4 — 静默自动看屏、L2.5/L3 混合桌面操控与统一审批（已落地，详见 [ADR-0003](docs/adr/0003-auto-context-and-desktop-control-boundary.md) 与 [架构与数据](docs/architecture.md)）**：全应用只开放视觉模型；灵动岛/全局语音发送瞬间由 `ScreenCaptureKit` 零闪烁抓取前台窗口并附 `AXUIElement` 摘要（纯内存阅后即焚、不在岛挂提示）；后台 `Task` 经 `CapabilityHub` 按 `web_fetch > 已连接 Chrome 扩展 > L2.5 AXUIElement/URL > L3 CGEvent` 自动路由并持前台互斥锁；对外高危副作用走统一单卡 FIFO `Approval`，配三层急停（显眼急停条 + `Option+Esc` 动态热键 + `.defaultTap` 物理接管挂起 `needs_review`）；具体配置默认值与数据字典以 `ADR-0003` 和 `docs/architecture.md` 为准。
- **Wave 5–7 — 本地能力沙箱（原 Phase 2B/2C，[ADR-0002](docs/adr/0002-local-capability-sandbox-and-approval.md)）、不限并发（原 Phase 3）与品牌重命名（原 Phase 4）**：主进程 `CapabilityHub` + `Folder Grant` + 废纸篓唯一删除 + 三档受控 `Command` + `data/skills/` 与主进程共享懒加载 `@modelcontextprotocol/sdk`；解除全局单锁并接入 `(browserId, tabId)` 排他租约与保留 `usage_records` 的 SQLite `v8→v9` 迁移；末期统一迁移 `CodeLead` / `goallead` → `WALLA` / `walla` 与多系统权限渐进引导。

## 明确不做（Out of scope）

- 永久后台连续录屏或全时语音监听（仅用户主动触发单次捕获；原始音频纯内存处理不落盘）
- 逆向未授权在线语音接口或强制付费商业语音 API 订阅
- 静默自动外发邮件/消息、付款下单、系统安全变更或绕过废纸篓的不可逆硬删除
- 长期个人记忆系统（Memory）
- 关闭或接管用户日常浏览器进程与既有工作标签页

## 暂缓至未来版本（v2 暂不做，后续演进保留）

- **定时/触发式后台自动化（Schedules / Cron）**：当前 v2（Wave 1–7）聚焦响应用户即时交互与多任务并发，暂不引入定期调度器；未来版本计划补齐定时运行能力，领域与执行架构均保留演进空间。
