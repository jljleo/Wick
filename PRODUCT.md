# CodeLead 产品约定

## 产品定位

CodeLead 面向桌面端个人用户，目标定位已于 2026-11-27 拍板演进为**极轻悬浮桌面个人 AI 助手（路线 B）**：平时以底部小胶囊隐身驻留，按需通过全局热键唤醒并复用你日常 Chromium 浏览器里已有的登录态，将「纯对话问答」与「网页自动跑腿 + 衍生标签跟踪 + 关键节点图证」放进极轻的伴随式交互中（当前代码仍运行下方已验收基线，正按 [todo](tasks/todo.md) 逐步迁移）。

## 已确认的产品目标与演进路线（路线 B，分 2 模块实施）

> 历史沿革：早期模块 1–3（`browser-bridge` → `playwright-driver` → `visual-workspace`）已跑通纯 TypeScript 驱动与 v2 视觉工作台；2026-11-27 经用户拍板以 **路线 B（极轻悬浮个人助手）** 替代旧的 `visual-workspace` 全屏伪直播画布与 `parallel-wall`（2×2 实时监看墙）路线。

1. **极轻悬浮个人 AI 助手（`companion-browser-flow`，待实施）**：彻底取消启动强制最大化伪直播画布与 `screencast` 推流，改为单一置顶实色圆角轻窗（小胶囊 `260×48` ↔ 快速命令条 `520×160` ↔ 展开轻卡 `460×640` / 宽读态 `760×680`），支持 `Option+Space`（Windows `Alt+Space`）与菜单栏托盘随叫随到、以任务（Task）为一级主体自动跟踪 `target="_blank"` 衍生新标签、源头控制 `STALE_REF` 静默自愈、保留关键节点高清 PNG 静态截图卡，并支持纯对话与按需调用浏览器双态。
2. **后台多任务并发与独立任务窗（`parallel-companion`，待模块 1 验收后细化）**：将 `Workbench` 全局单任务锁放开为按 `(browserId, tabId)` 互斥的 2–4 任务并发调度，并复用日常 Chrome Profile 下独立「CodeLead 任务窗口」（共享登录态、不乱塞主办公窗、严守绝不关闭用户标签），在悬浮胶囊温和展示并发进度与待办提醒。
3. **纯 TypeScript 驱动与安全边界不变**：继续以 `Pi Agent` 作为模型/认证/用量大脑，沿用「极薄 Chromium MV3 扩展桥 + 现成 `Playwright` 13 个受控原子工具」与 SQLite v8；暂不引入语音麦克风、全屏录屏或本地文件/Shell 写入权限。

## 当前已运行基线

当前代码库实际运行的基线为已完成验收的模块 1–3（`browser-bridge` + `playwright-driver` + [DESIGN.md](DESIGN.md) v2 单页视觉工作台，过渡期旧三栏工作台与 `dockview-react` 已拆除，见 [requirements](docs/requirements.md) 第一至五节）：

- **任务空间与 v2 视觉工作台**：无项目、单一内置 `Browser Agent` 会话；左侧可折叠 `BrowserTreeRail`（按浏览器分组标签并支持 `+` 从零新开，窄屏 `<= 830px` 自动切换为抽屉）、主视口 `LiveViewport`（持续 screencast 实时画面流 + 停流最终定格帧 + 空间光标轨迹/波纹/高亮）、画布 44px 统一顶栏中央嵌入的 `TaskStatusIsland`（收起态 32px，展开态原地统一承接 `ResultCard`、`PendingForms`、`ModelFailureRecovery` 与完整记录双标签）、底部悬浮 `CommandDock`（目标标签芯片切换、原地输入与追问、暂停与页面核对继续），以及时钟浮层 `TaskHistory`（支持重命名、归档、取消归档和删除）。
- **人机协作**：支持自然语言指令、结构化人工请求（`request_user_input`，含验证码/滑块/登录拦截交由用户手动完成后继续）、方案确认（`submit_plan`）、暂停后先查看页面结果再确认继续，以及模型调用失败后的分类恢复重试。
- **浏览器执行（当前运行中）**：通过纯 TypeScript [BrowserBridgeServer](src/browser-bridge.ts) + [extensions/chromium](extensions/chromium/manifest.json) MV3 扩展 + [CdpRelay](src/cdp-relay.ts) + [BrowserDriver](src/browser-driver.ts)（`playwright-core`）+ [LiveViewHub](src/live-view.ts) 向 `Pi Agent` 注册 10 个固定原子工具（`list_tabs`、`open_tab`、`focus_tab`、`navigate`、`observe`、`click`、`fill`、`press`、`scroll`、`wait_for`），支持已有标签继续操作与从零新开标签执行，并按节流背压实时推送画面与轨迹。
- **配置与用量**：支持模型/思考等级按任务覆写、多供应商 API Key / OAuth 认证（含已配置供应商原地「重新连接」），以及按任务/模型/日期统计真实 SDK 用量。

## 当前尚未实现的能力

以下能力尚未上线，不得宣传为已实现功能：

- 路线 B 模块 1 `companion-browser-flow`（待实施）：Electron 单轻窗四态悬浮伴侣、`Option+Space` 全局热键与菜单栏托盘、`@引用网页` 与纯对话双态、`openerTabId` 衍生新标签自动跟随、`STALE_REF` 源头防抖降噪、关键节点自动高清图证留存，以及拆除 `screencast`/`LiveViewHub`/大画布外壳；
- 路线 B 模块 2 `parallel-companion`（待模块 1 验收后规划）：按 `(browserId, tabId)` 互斥的 2–4 任务后台并发与独立 Chrome 任务窗口（原旧路线 `parallel-wall` 2×2 实时监看墙已取消，不再实施）；
- 当前基线显式未提供项：语音/全屏读屏、本地文件/Shell 写入、`ResultCard` 动态提取指标格与模型生成式动态追问芯片。
