# CodeLead 产品约定

## 产品定位

CodeLead 面向需要在桌面端让 AI Agent 协助处理网页任务的个人用户，核心理念是**连接你正在用的浏览器，把“已有标签页继续做”与“从零新建任务”放进同一个清晰可监督的工作台**。

## 已确认的产品目标与演进路线（按 4 模块实施中）

1. **v2 极简视觉优先体验**：放弃 Coding Agent 式右侧聊天工作台，主视口全幅展示网页画面与空间光标轨迹，仅保留左侧可折叠「浏览器 → 标签页」父子树、画布 44px 统一顶栏嵌入式灵动状态胶囊 `TaskStatusIsland`（原地承接状态、待办、结果浮卡、失败恢复与工作记录）与底部唯一悬浮命令框 `CommandDock`；并行多页时一键切换 2×2 监看墙并支持单格原地人工介入（交互原型已固化于 [DESIGN.md](DESIGN.md)）。
2. **纯 TypeScript 驱动架构**：保留 `Pi Agent` 作为模型/认证/用量大脑，以「极薄 Chromium MV3 扩展桥 + 现成 `Playwright` 原子操作」取代旧 Python `Browser Use` 链路，优先打通「已有标签页操作」与「从零后台新开页执行」。
3. **4 模块分步落地顺序**：`browser-bridge`（已完成验收）→ `playwright-driver`（已完成验收）→ `visual-workspace`（已完成实现与真实双闭环实测，待最终确认）→ `parallel-wall`（待实施，能力地图与当前进度见 [requirements](docs/requirements.md)）。

## 当前已运行基线

当前桌面应用浏览器桥接（含应用内 4 位核对码一键授权）、固定原子执行链与 [DESIGN.md](DESIGN.md) v2 单页极简视觉工作台均已接通（过渡期旧三栏工作台与 `dockview-react` 已拆除，见 [requirements](docs/requirements.md) 第一、三、四、五节）：

- **任务空间与 v2 视觉工作台**：无项目、单一内置 `Browser Agent` 会话；左侧可折叠 `BrowserTreeRail`（按浏览器分组标签并支持 `+` 从零新开，窄屏 `<= 830px` 自动切换为抽屉）、主视口 `LiveViewport`（持续 screencast 实时画面流 + 停流最终定格帧 + 空间光标轨迹/波纹/高亮）、画布 44px 统一顶栏中央嵌入的 `TaskStatusIsland`（收起态 32px，展开态原地统一承接 `ResultCard`、`PendingForms`、`ModelFailureRecovery` 与完整记录双标签）、底部悬浮 `CommandDock`（目标标签芯片切换、原地输入与追问、暂停与页面核对继续），以及时钟浮层 `TaskHistory`（支持重命名、归档、取消归档和删除）。
- **人机协作**：支持自然语言指令、结构化人工请求（`request_user_input`，含验证码/滑块/登录拦截交由用户手动完成后继续）、方案确认（`submit_plan`）、暂停后先查看页面结果再确认继续，以及模型调用失败后的分类恢复重试。
- **浏览器执行（当前运行中）**：通过纯 TypeScript [BrowserBridgeServer](src/browser-bridge.ts) + [extensions/chromium](extensions/chromium/manifest.json) MV3 扩展 + [CdpRelay](src/cdp-relay.ts) + [BrowserDriver](src/browser-driver.ts)（`playwright-core`）+ [LiveViewHub](src/live-view.ts) 向 `Pi Agent` 注册 10 个固定原子工具（`list_tabs`、`open_tab`、`focus_tab`、`navigate`、`observe`、`click`、`fill`、`press`、`scroll`、`wait_for`），支持已有标签继续操作与从零新开标签执行，并按节流背压实时推送画面与轨迹。
- **配置与用量**：支持模型/思考等级按任务覆写、多供应商 API Key / OAuth 认证（含已配置供应商原地「重新连接」），以及按任务/模型/日期统计真实 SDK 用量。

## 当前尚未实现的能力

以下能力尚未上线，不得宣传为已实现功能：

- 模块 3 显式非目标（当前仍不提供）：实时画面内直接点击/键入远程控制（暂停后需在真实浏览器页手动操作）、`ResultCard` 动态提取指标格、网页提取区域虚线标注框，以及模型生成式追问芯片（当前快捷芯片为本地确定性预设）；
- 模块 4 `parallel-wall`：多标签并行执行、2×2 实时监看墙与单格原地人工介入。
