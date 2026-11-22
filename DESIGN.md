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

## 已拍板的目标交互设计（v2 极简视觉优先，待模块 3–4 实施）

- **设计原则**：取消 Coding Agent 式右侧长聊天栏，主视口约 `85%–90%` 留给真实浏览器网页；交互收敛为「左侧浏览器父子树 + 画面内空间轨迹 + 底部唯一悬浮输入框 + 轻量结果浮卡」。
- **单页聚焦态**（[v2-demo-1 HTML](docs/design-v2/v2-demo-1-focus-trajectory.html) · [效果图](docs/design-v2/v2-demo-1-focus-trajectory.png)）：左侧 `224px` 可折叠「浏览器 → 标签页」父子树（按 Chrome / Edge / Arc 分组，仅保留图标、标题与状态微点，分组右侧 `+` 支持从零新开任务页）；主视口直接绘制 `#7253ec` 协作光标、虚线轨迹、点击波纹与扫描高亮；底部居中唯一悬浮命令框（左端带目标标签芯片，点掉 `×` 即从零开后台页，可随时原地输入纠偏），上方仅留一行深色磨砂灵动状态胶囊（暂停 + 按需展开「轨迹 ▾」）。
- **无聊天栏交付与轻交互**（[v2-demo-2 HTML](docs/design-v2/v2-demo-2-interact-and-result.html) · [效果图](docs/design-v2/v2-demo-2-interact-and-result.png)）：背景保留真实网页并用虚线框标注提取区域供核对；输入框上方原地浮出紧凑结果卡（状态、横向折叠步骤轨迹、核心指标格、1 句建议、后续追问快捷芯片、可关闭 `×` 与时钟历史入口），下方输入框原地继续追问。
- **多标签并行态**（[v2-demo-3 HTML](docs/design-v2/v2-demo-3-parallel-grid.html) · [效果图](docs/design-v2/v2-demo-3-parallel-grid.png)）：左侧父子树用 2px 左侧任务分组连线标识并行归属；一键在单页聚焦与 2×2 实时监看墙间切换；某标签触发登录/验证码时，在该格原地浮出琥珀色（`#ba761b`）人工介入层并只暂停该格，不阻塞其余并行标签；右上角 `⤢` 放大回单页聚焦。

## 过渡期旧版实现（当前已运行，待模块 3 拆除）

- 当前应用内运行的仍是旧三栏布局（左侧任务导航 → 中央单 `Browser Agent` 卡片 + Dockview 检查面板 → 右侧固定聊天/协调区），将在模块 3（`visual-workspace`）中按上方 v2 方案整体替换并拆除冗余代码。
- 新增视觉与交互能力不得继续叠加在旧三栏聊天工作台上。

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
