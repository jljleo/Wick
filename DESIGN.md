---
name: CodeLead
description: 浏览器优先、无聊天栏极简视觉工作台的设计令牌与交互基线
colors:
  primary: "#7253ec"
  primary-hover: "#5c40d4"
  primary-soft: "#f0ecff"
  rail: "#fcfbff"
  rail-text: "#58566f"
  paper: "#f8f8fd"
  white: "#ffffff"
  ink: "#24223c"
  muted: "#87879f"
  line: "#e9e8f1"
  success: "#1a9a65"
  warning: "#ba761b"
  danger: "#d35363"
typography:
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.25
rounded:
  control: "8px"
  card: "16px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.white}"
  card:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "16px"
---

# CodeLead 设计与交互基线

> 设计令牌的唯一版本化来源为上方 YAML frontmatter（本地同步维护 `.impeccable/design.json`）。

## 已拍板的目标交互设计（v2 极简视觉优先：模块 3 已落地，模块 4 待实施）

- **设计原则**：取消 Coding Agent 式右侧长聊天栏，主视口约 `85%–90%` 留给真实浏览器网页；交互收敛为「左侧浏览器父子树 + 画面内空间轨迹 + 底部唯一悬浮输入框 + 轻量结果浮卡」。
- **单页聚焦态**（模块 3 已落地，参考 [v2-demo-1 HTML](docs/design-v2/v2-demo-1-focus-trajectory.html) · [效果图](docs/design-v2/v2-demo-1-focus-trajectory.png)）：左侧 `224px` 可折叠 `BrowserTreeRail`（按 Chrome / Edge / Arc 分组，仅保留图标、标题与状态微点，分组右侧 `+` 支持从零新开任务页，`<= 830px` 窄屏统一切换为滑出抽屉）；主视口 `LiveViewport` 直接绘制 `#7253ec` 协作光标、虚线轨迹与点击波纹；底部居中 `CommandDock`（左端带目标标签芯片，点掉 `×` 即从零开后台页，暂停后提供页面结果核对确认再继续），上方留有灵动状态胶囊（暂停与按需展开动作/轨迹）。
- **无聊天栏交付与轻交互**（模块 3 已落地并收敛非目标，参考 [v2-demo-2 HTML](docs/design-v2/v2-demo-2-interact-and-result.html) · [效果图](docs/design-v2/v2-demo-2-interact-and-result.png)）：背景保留停流定格的真实网页；输入框上方原地浮出紧凑 `ResultCard`（状态、横向步数胶囊与可展开记录、结果正文、本地确定性后续追问芯片、可关闭 `×`、`TaskHistory` 时钟历史入口、`PendingForms` 人工协同表单与 `ModelFailureRecovery` 失败恢复），下方输入框原地继续追问。网页内虚线提取框与动态指标格属模块 3 显式非目标，当前未实现。
- **多标签并行态**（待模块 4 实施，参考 [v2-demo-3 HTML](docs/design-v2/v2-demo-3-parallel-grid.html) · [效果图](docs/design-v2/v2-demo-3-parallel-grid.png)）：左侧父子树用 2px 左侧任务分组连线标识并行归属；一键在单页聚焦与 2×2 实时监看墙间切换；某标签触发登录/验证码时，在该格原地浮出琥珀色（`#ba761b`）人工介入层并只暂停该格，不阻塞其余并行标签；右上角 `⤢` 放大回单页聚焦。

## 旧版三栏工作台拆除状态

- 过渡期旧三栏布局（`TaskSpacePage`、`TaskSpaceConversation`、`AgentEvidencePreview` 与 `dockview-react` 面板系统等）已在模块 3 整体替换并拆除，由 `VisualWorkspacePage` 承接全部单页聚焦与轻交互体验（响应断点统一收敛至 `<= 830px` 抽屉模式）。
- 后续模块 4（`parallel-wall`）将在当前 v2 极简工作台上直接扩展。

## 关键交互约定

- **状态真实且图文并存**：运行、等待人工、暂停、停止中、失败、已归档均需配合文字标签，不用纯颜色区分；无实时预览时明确提示「实时画面尚未接入」，仅展示真实登记截图。
- **草稿与焦点稳定**：草稿按 Task、Session 与待办 Request 隔离；轮询、切换、提交失败与迟到响应不得清空较新的用户输入或抢占焦点。
- **未知结果不盲目重放**：创建或发送结果未知时保留输入并先核对状态；Browser 动作发生后若模型未正常结束，须经「查看工作记录与核对」门禁后才允许继续发送。
- **输入与浮层规范**：文本域无拖拽手柄、随内容自动增高并在超限后有界滚动；IME 组合输入期间的 `Escape` 不误关弹窗或清空搜索；覆盖层按栈逐层消费 `Escape` 并归还焦点给实际触发按钮。

## 响应式与可访问性验证尺寸

所有核心界面修改均需在真实 Electron（`npm run test:ui:runtime:full`）覆盖以下五档尺寸且无整页横向溢出：

- **1500×960**（桌面宽屏布局）
- **1024×720**（紧凑桌面）
- **600×800**（中等窄窗：左侧导航收拢为抽屉）
- **390×844 / 390×610**（窄屏抽屉与模态覆盖层，背景设 `inert` 与 `aria-hidden`）
