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

## 二、WALLA 目标需求（v2 规格已冻结，待按 7 波次实施）

- **唯一助手、`Home`（专属对话）与单层扁平自动 `Task`**（[GLOSSARY.md](../GLOSSARY.md)、[05-领域模型与任务拆解](../.scratch/walla-island-pivot/issues/05-redesign-domain-model-and-agent-task-splitting.md)）：以单一 `WALLA` 形成全局 `Home`（中文界面「WALLA · 专属对话」）+ 单层扁平 `Task` → 串行 `Run` → `Artifact` / `Intervention`（`Approval` / `Plan` / `Input`）+ 统一 `Context` + `Folder Grant`。简单问题在 `Home` 直接作答；明确复合目标由 Agent 自动拆立并运行 1~N 个并发 `Task`；连续追问智能判断并自动续接近期关联 `Task`（支持用户一键覆盖改开新任务）；在主工作台单 `Task` 详情页内发送的消息天然绑定当前 `Task`。
- **顶部灵动岛与工作台双窗演进**（[ADR-0001](./adr/0001-dual-window-companion-topology.md)、[08-灵动岛交互拓扑](../.scratch/walla-island-pivot/issues/08-design-dynamic-island-topology-and-state-machine.md)、[09-交互原型定稿](../.scratch/walla-island-pivot/issues/09-prototype-dynamic-island-and-auto-task-flow.md)）：Wave 1 起用固定透明 `enableLargerThanScreen` GPU 变形画布 + 共用轻量签名 Swift Helper 替代旧版浮窗小方盒，实现刘海屏无痕融合、无刘海/外接屏细胶囊、光标跟屏、7 种活态、8 级优先级仲裁、刘海贴合 `[对话 | 任务 N]` 顶部统一抽屉与三段式底栏，以及「主窗聚焦时顶部灵动岛保持可见 + 托盘投屏隐身」。
- **触发即拍隐身看屏、混合桌面操控与防误伤护栏**（[ADR-0003](./adr/0003-auto-context-and-desktop-control-boundary.md)、[06-看屏与操控边界](../.scratch/walla-island-pivot/issues/06-decide-auto-screen-and-desktop-control-boundary.md)）：Wave 4 已落地——仅在发送或语音停麦瞬间由 `ScreenCaptureKit` 零闪烁抓取前台活动窗口并附 `AXUIElement` 摘要（敏感窗口与密码框尽最大努力遮蔽、绝不在岛常驻挂「看屏中」提示、临时截图只在当轮请求内存中存在且不写 `session.jsonl`、非视觉模型直接跳过）；自动看屏与桌面操控各有开关，桌面操控默认关闭，开启后按 `只读抓取 > 已连接 Chrome 扩展后台 WALLA 标签组 > L2.5 AXUIElement/URL > L3 CGEvent（含中文剪贴板保存/粘贴/还原）` 自动路由并持前台桌面互斥锁；对外发送/付款/删除/系统安全变更逐次 `Approval`；三层急停（显眼急停条 + `Option+Esc` 动态热键 + 鼠键接管挂起 `needs_review`）与 `stopDesktopControl` 单一漏斗负责收尾。
- **开源零付费语音链路与双热键入口**（[ADR-0004](./adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)、[03-开源语音调研](../.scratch/walla-island-pivot/research/03-zero-cost-opensource-voice-stack.md)、[07-语音交互策略](../.scratch/walla-island-pivot/issues/07-decide-voice-workflow-and-opensource-engine.md)）：Wave 2 提供 macOS 原生语音零下载兜底 + Swift Helper 统一采集/播放 + `utilityProcess` `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small` STT + 可选 `Kokoro-82M` TTS，带国内镜像、禁用逆向在线接口、保持 `connect-src 'none'` 零放宽），保留 `Alt+Space` 唤出文字抽屉并新增独立语音热键（macOS 默认右 `Option` 长短按双用）、瞬时 `×`/`↑`、确定性「以声回声」短句播报与原始录音纯内存不落盘。
- **本地能力沙箱（Wave 5 / 原 Phase 2B–2C）**（[ADR-0002](./adr/0002-local-capability-sandbox-and-approval.md)）：主进程 `CapabilityHub` 独占代理执行（Worker 保持 `noTools: 'builtin'`）、专属默认 `Artifact` 目录 + 拖入只读 `Local Path` + 显式 `Folder Grant`、废纸篓唯一删除（逐次审批）、无默认短超时的三档受控 `Command`、`data/skills/` + 手动添加外部技能目录与主进程 `@modelcontextprotocol/sdk` 共享懒加载 MCP（保持 SQLite v8 与 `0o600` 独立 JSON 配置）。
- **不限并发、排他租约与品牌重命名（Wave 6–7 / 原 Phase 3–4）**：产品层不设任务并发数量上限（`waiting_intervention`/`paused` 不占槽）、`(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、空闲 worker LRU 休眠、FIFO `Intervention` 队列、保留 `usage_records` 的 SQLite `v8→v9` 平滑迁移、物理重命名 `WALLA` 及多系统权限渐进式引导（`Schedules / Cron` 定时任务留待 v2 之后演进）。

## 三、工程边界

- **Always**：宿主边界 Zod `.strict()` 校验；替换旧实现时同步删除死代码并实跑 `npm run check && npm run build && npm test`；保持文档诚实反映当前真实状态（区分已运行底座与待实施波次）。
- **Ask first**：引入尚未批准的新第三方运行时依赖（已拍板路线包含 `@modelcontextprotocol/sdk` 用于 Wave 5、共用签名 Swift Helper 与隔离在 `utilityProcess` 的 `sherpa-onnx-node` 用于 Wave 1–2，其余新依赖仍需先问）；修改 `src/electron/csp.mjs`；执行 SQLite schema 迁移（v8 → v9+）；新增核心文档外的长期文件。
- **Never**：向 Renderer 暴露原始 CDP、文件系统或 Shell 能力；关闭用户日常浏览器或标签；覆盖或删除 `data/pi/` 或历史 `usage_records`；未经用户指示执行 `git commit` / `git push`。
