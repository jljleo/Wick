# WALLA 产品约定

## 产品定位

**WALLA**（取意电影 *WALL-E* 的小弟弟：踏实、温暖、低调在桌边搭把手的伙伴）面向通用知识/办公效率型个人用户为主、轻度技术能力为辅，定位为 **L2 多能力受控桌面个人助手**。产品定位、领域模型、安全边界、双窗拓扑与交互原型已完成规划签收（详见 [规划地图](.scratch/walla-desktop-assistant/map.md)）。

## 当前已运行的代码底座

当前代码层面真实保留并可运行的基线为：

- **WALLA 双窗桌面形态**：常驻透明无外框桌面 WALLA 伴侣 Panel（光标眼神跟随、拖拽投喂、胸口太阳能能量条、全局热键唤起）+ 经典左栏工作台（常驻对话、Run 执行时间轴、Artifact 预览与 Intervention 审批）及分组设置与深色石墨/温润浅色双主题。当前仍受单任务并发执行限制；Phase 2A 多模态传图与按需看屏已落地，本地文件授权与受控命令等 L2 新能力尚未实施。
- **多模态与轻量按需看屏（Phase 2A，已落地）**：支持任意数量图片粘贴/拖入与一键截取光标所在屏或显式单选窗口（绝不静默截屏，不做第二全局热键与自动带屏），与 `Browser Tab` 统一为 `Context`，支持发送前放大预览、非视觉模型阻断提示与阅后即焚零落盘。
- **日常浏览器自动化引擎**：`BrowserBridgeServer`（4 位核对码应用内授权、`data/bridge.json` 每浏览器独立凭证）+ Chromium MV3 扩展 + `CdpRelay` + `BrowserDriver`（10 个固定原子浏览器工具与衍生标签追踪）；断连或退出 100% 保留用户浏览器与标签页。
- **Pi 运行时与账户账本**：Pi SDK `1.6.0` 隔离 `utilityProcess` 会话、多供应商 API Key / OAuth 认证（`data/pi/`）与按 `sessionId + entryId` 去重的真实历史用量账本（`usage_records`）。
- **宿主机安全边界**：全部 IPC 经 Zod `.strict()` 校验，Renderer 不直接接触文件系统、Shell 或原始 CDP，严格 nonce CSP。

## WALLA 已冻结规划目标（待分阶段实施）

以下 Phase 2B–4 规划目标已完成拍板冻结，尚未写入业务代码：

- **本地能力沙箱与统一审批（Phase 2B / 2C，[ADR-0002](docs/adr/0002-local-capability-sandbox-and-approval.md)）**：主进程 `CapabilityHub` 独占执行代理、专属默认 `Artifact` 目录 + 拖入只读 `Local Path` + 显式 `Folder Grant` 白名单（已授权目录流畅读写、禁用不可逆硬删且废纸篓必审批）、无默认短超时的 `Command` 三档守门、内置/本地 `Skill`（`data/skills/` + 手动添加外部目录）与主进程共享懒加载 MCP（`@modelcontextprotocol/sdk`）全链路收口 `Approval` 闸门（Phase 2 保持 SQLite v8）。
- **不限数量并发与温和协作**（Phase 3）：**产品层不设任务并发数量上限**（`waiting_intervention`/`paused` 不占槽）；底层维持 `(browserId, tabId)` 排他租约、独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、空闲 worker LRU 休眠、FIFO `Intervention` 队列及全能力外部副作用 `needs_review` 门禁。
- **工程标识重命名**（Phase 4）：实施末期统一将 `CodeLead` / `goallead` 迁移为 `WALLA` / `walla`，完整兼容既有用户配置与历史用量数据。

## 明确不做（Out of scope）

- L3 跨应用 GUI 键鼠操控（不模拟点击第三方桌面软件界面）
- 语音优先交互（按住说话、语音播报、全时监听）与全屏透明教学覆盖层
- 长期个人记忆系统（Memory）与定时/触发式后台自动化（Schedules / Cron）
