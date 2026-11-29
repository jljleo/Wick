# WALLA 产品约定

## 产品定位

**WALLA**（取意电影 *WALL-E* 的小弟弟：踏实、温暖、低调在桌边搭把手的伙伴）面向通用知识/办公效率型个人用户为主、轻度技术能力为辅，定位为 **L2 多能力受控桌面个人助手**。产品定位、领域模型、安全边界、双窗拓扑与交互原型已完成规划签收（详见 [规划地图](.scratch/walla-desktop-assistant/map.md)）。

## 当前已运行的代码底座

仓库已清场旧前端外壳与历史测试包袱，当前代码层面真实保留并可运行的基线为：

- **空白 UI 占位壳**：`src/renderer/` 渲染最小 WALLA 占位页，待 Phase 1 实施新工作台与无框桌面伴侣。
- **日常浏览器自动化引擎**：`BrowserBridgeServer`（4 位核对码应用内授权、`data/bridge.json` 每浏览器独立凭证）+ Chromium MV3 扩展 + `CdpRelay` + `BrowserDriver`（10 个固定原子浏览器工具与衍生标签追踪）；断连或退出 100% 保留用户浏览器与标签页。
- **Pi 运行时与账户账本**：Pi SDK `1.6.0` 隔离 `utilityProcess` 会话、多供应商 API Key / OAuth 认证（`data/pi/`）与按 `sessionId + entryId` 去重的真实历史用量账本（`usage_records`）。
- **宿主机安全边界**：全部 IPC 经 Zod `.strict()` 校验，Renderer 不直接接触文件系统、Shell 或原始 CDP，严格 nonce CSP。

## WALLA 已冻结规划目标（待分阶段实施）

以下规格已完成拍板冻结，尚未写入业务代码：

- **双窗协同与无框小方盒形态**（[ADR-0001](docs/adr/0001-dual-window-companion-topology.md)）：常驻透明无外框桌面 WALLA 伴侣 Panel（光标眼神跟随、拖拽投喂、跨全屏在场不抢焦点）+ 经典双栏工作台与 7 分组设置页（深色石墨与温润浅色双主题）。
- **按需看屏感知**：默认显式一键触发（绝不静默截屏），支持截取光标所在屏或显式单选窗口，与 `Browser Tab` / `Local Path` 统一为 `Context` 并支持发送前放大预览与移除。
- **本地能力沙箱与统一审批**（[ADR-0002](docs/adr/0002-local-capability-sandbox-and-approval.md)）：专属默认 `Artifact` 目录 + 两档 `Folder Grant` 白名单、禁用不可逆硬删除（废纸篓必审批）、`Command` 三档风险守门、内置/本地 `Skill` 与进阶懒加载 MCP 全链路收口 `Approval` 闸门。
- **不限数量并发与温和协作**：**产品层不设任务并发数量上限**（`waiting_intervention`/`paused` 不占槽）；底层维持 `(browserId, tabId)` 排他租约、独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、空闲 worker LRU 休眠、FIFO `Intervention` 队列及全能力外部副作用 `needs_review` 门禁。
- **工程标识重命名**：实施末期统一将 `CodeLead` / `goallead` 迁移为 `WALLA` / `walla`，完整兼容既有用户配置与历史用量数据。

## 明确不做（Out of scope）

- L3 跨应用 GUI 键鼠操控（不模拟点击第三方桌面软件界面）
- 语音优先交互（按住说话、语音播报、全时监听）与全屏透明教学覆盖层
- 长期个人记忆系统（Memory）与定时/触发式后台自动化（Schedules / Cron）
