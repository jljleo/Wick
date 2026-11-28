# CodeLead 产品约定

## 产品定位

CodeLead 面向桌面端个人用户，定位为**极轻悬浮桌面个人 AI 助手（路线 B）**：以小胶囊驻留，按需通过全局热键唤醒并复用日常 Chromium 浏览器登录态，支持纯对话与网页任务。当前悬浮伴侣已实现，真实浏览器与模型的完整人工验收仍待完成，见 [todo](tasks/todo.md)。

## 已确认的产品目标与演进路线（路线 B，分 2 模块实施）

> 历史沿革：早期模块 1–3（`browser-bridge` → `playwright-driver` → `visual-workspace`）已跑通纯 TypeScript 驱动与 v2 视觉工作台；2026-11-27 经用户拍板以 **路线 B（极轻悬浮个人助手）** 替代旧的 `visual-workspace` 全屏伪直播画布与 `parallel-wall`（2×2 实时监看墙）路线。

1. **极轻悬浮个人 AI 助手（`companion-browser-flow`，已实现、待验收）**：单一置顶实色圆角轻窗（小胶囊 `260×48`、快速命令条 `520×160`、展开轻卡 `460×640`、宽读态 `760×680`），支持全局热键、托盘、衍生标签跟踪和关键节点 PNG 截图；旧画布及 `screencast` 已移除。完整真实场景以 Checkpoint B 验收为准。
2. **后台多任务并发与独立任务窗（`parallel-companion`，待模块 1 验收后细化）**：将 `Workbench` 全局单任务锁放开为按 `(browserId, tabId)` 互斥的 2–4 任务并发调度，并复用日常 Chrome Profile 下独立「CodeLead 任务窗口」（共享登录态、不乱塞主办公窗、严守绝不关闭用户标签），在悬浮胶囊温和展示并发进度与待办提醒。
3. **纯 TypeScript 驱动与安全边界不变**：继续使用 Pi Agent、Chromium MV3 扩展桥与 Playwright；13 个工具包含 10 个浏览器工具及 3 个人机协作和技能工具，沿用 SQLite v8。

## 当前已运行基线

当前代码入口为 [DESIGN.md](DESIGN.md) 所述悬浮伴侣；实现和自动检查不等于真实场景验收：

- **任务空间与悬浮伴侣**：无项目、单一内置 `Browser Agent` 会话；胶囊、命令条、展开卡与宽读态复用任务历史、结果、待办、模型失败恢复和工作记录，支持目标标签选择与纯对话。
- **人机协作**：支持自然语言指令、结构化人工请求（`request_user_input`，含验证码/滑块/登录拦截交由用户手动完成后继续）、方案确认（`submit_plan`）、暂停后先查看页面结果再确认继续，以及模型调用失败后的分类恢复重试。
- **浏览器执行**：通过 [BrowserBridgeServer](src/browser/browser-bridge.ts)、[Chromium 扩展](extensions/chromium/manifest.json)、[CdpRelay](src/browser/cdp-relay.ts) 与 [BrowserDriver](src/browser/browser-driver.ts) 提供 10 个固定原子浏览器工具；支持已有或新开标签、衍生页跟踪及关键节点静态截图。
- **配置与用量**：支持模型/思考等级按任务覆写、多供应商 API Key / OAuth 认证（含已配置供应商原地「重新连接」），以及按任务/模型/日期统计真实 SDK 用量。

## 当前尚未实现的能力

以下能力尚未上线，不得宣传为已实现功能：

- 已实现能力仍有验收缺口：真实 Chrome 与模型的衍生页、人工介入、纯对话及退出保页闭环尚未完成验收；失败记录目前保留在主时间线，成功重试也暂不折叠。
- 路线 B 模块 2 `parallel-companion`（待模块 1 验收后规划）：按 `(browserId, tabId)` 互斥的 2–4 任务后台并发与独立 Chrome 任务窗口（原旧路线 `parallel-wall` 2×2 实时监看墙已取消，不再实施）；
- 当前基线显式未提供项：语音/全屏读屏、本地文件/Shell 写入、`ResultCard` 动态提取指标格与模型生成式动态追问芯片。
