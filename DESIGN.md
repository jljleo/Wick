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
  muted: "#64627c"
  line: "#e9e8f1"
  success: "#13794e"
  warning: "#94580c"
  danger: "#b02e40"
  disabled-bg: "#ecebf5"
  disabled-fg: "#64627c"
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

## 共享设计基线继承与项目约束

- **继承与优先级**：本文件承接共享前端基线的极简留白、禁止大框套小框、去重降噪、WCAG AA 对比度与真实渲染验收要求；以下项目已拍板决定保持优先：实色浅壳（`#f8f8fd`）、品牌紫强调色（`#7253ec`）、`13px` 桌面密集信息正文、`csp.mjs` `font-src 'self'` 约束下的系统字体栈，以及现有 `lucide-react` 图标库（统一 `stroke-width: 1.5`，不跨库迁移）。
- **跨组件一致性**：展开态 `TaskStatusIsland` 顶部统一承接状态文案与结果/待办收起键（`ResultCard` 与单条 `PendingForms` 不再重复状态词或套双层边框）；主操作禁用态采用 WCAG AA 独立语义令牌（`--disabled-bg`/`--disabled-fg`）；桌面端列表行次要操作按需在 `:hover`/`:focus-within` 显现且不引起布局跳动；若后续新增桌面端多级子菜单，须同时实现开启/关闭延时、安全三角区及方向键/`Escape`/焦点恢复。

## 已拍板的目标交互设计（v2 极简视觉优先：模块 3 已落地，模块 4 待实施）

- **设计原则**：取消 Coding Agent 式右侧长聊天栏，主视口约 `85%–90%` 留给真实浏览器网页；交互收敛为「左侧浏览器父子树 + 画面内空间轨迹 + 底部唯一悬浮输入框 + 轻量结果浮卡」。
- **单页聚焦态**（模块 3 已落地，参考 [v2-demo-1 HTML](docs/design-v2/v2-demo-1-focus-trajectory.html) · [效果图](docs/design-v2/v2-demo-1-focus-trajectory.png)）：左侧 `224px` 可折叠 `BrowserTreeRail`（按 Chrome / Edge / Arc 分组，仅保留图标、标题与状态微点，分组右侧 `+` 支持从零新开任务页，`<= 830px` 窄屏统一切换为滑出抽屉）；主视口 `LiveViewport` 直接绘制 `#7253ec` 协作光标、虚线轨迹与点击波纹；画布内唯一 `44px` 顶栏中央嵌入 `TaskStatusIsland`（收起态 32px，承接状态、暂停/停止、待办、结果与轨迹）；底部居中悬浮 `CommandDock`（目标标签芯片可清除，暂停后提供页面结果核对确认再继续）。
- **无聊天栏交付与轻交互**（模块 3 已落地并收敛非目标，参考 [v2-demo-2 HTML](docs/design-v2/v2-demo-2-interact-and-result.html) · [效果图](docs/design-v2/v2-demo-2-interact-and-result.png)）：背景保留停流定格的真实网页；`TaskStatusIsland` 从顶栏原地向下展开 `ResultCard`（状态、横向步数胶囊与可展开记录、结果正文、本地确定性后续追问芯片、可关闭 `×`）、`PendingForms` 人工协同表单、单层 `ModelFailureRecovery` 失败恢复与完整记录双标签，`TaskHistory` 保留顶栏时钟入口，下方输入框原地继续追问。网页内虚线提取框与动态指标格属模块 3 显式非目标，当前未实现。
- **多标签并行态**（待模块 4 实施，参考 [v2-demo-3 HTML](docs/design-v2/v2-demo-3-parallel-grid.html) · [效果图](docs/design-v2/v2-demo-3-parallel-grid.png)）：左侧父子树用 2px 左侧任务分组连线标识并行归属；一键在单页聚焦与 2×2 实时监看墙间切换；某标签触发登录/验证码时，在该格原地浮出琥珀色（`#94580c`）人工介入层并只暂停该格，不阻塞其余并行标签；右上角 `⤢` 放大回单页聚焦。注：`v2-demo-3` 原型稿早于 WCAG AA 与 `TaskStatusIsland` 基线，模块 4 落地时须沿用当前 frontmatter 语义令牌（严禁复用旧低对比色 `#8b8a9f` / `#1a9a65` / `#ba761b`）、保留顶栏 `TaskStatusIsland`（不得恢复旧底栏黑胶囊）、去除渐变及格内嵌套卡片套框。

## 旧版三栏工作台拆除状态

- 过渡期旧三栏布局（`TaskSpacePage`、`TaskSpaceConversation`、`AgentEvidencePreview` 与 `dockview-react` 面板系统等）已在模块 3 整体替换并拆除，由 `VisualWorkspacePage` 承接全部单页聚焦与轻交互体验（响应断点统一收敛至 `<= 830px` 抽屉模式）。
- 后续模块 4（`parallel-wall`）将在当前 v2 极简工作台上直接扩展。

## 顶栏 Island 与悬浮命令条当前基线

- **实色壳体**：透明 vibrancy 方案经实机反馈取消，窗口继续使用既有 `#f8f8fd` 实色回退，不引入额外宿主参数或 IPC。
- **Island 形变**：桌面收起态位于顶栏 `top:6px`、高 32px，不覆盖网页 stage；宽画布（`>1280px`）展开宽与最大宽均为 `min(520px, calc(100% - 260px))`，顶栏左区按 `max(92px, calc(50cqi - var(--header-pad-left) - 274px))`、右区按 `max(106px, calc(50cqi - 286px))` 让位；中宽画布（`@container live-canvas (max-width: 1280px)`，含 `1440×900`）先收敛操作按钮文字标签仅留图标与完整无障碍名称/提示，保持状态胶囊与地址栏稳定不跳位；紧凑桌面画布（`@container live-canvas (max-width: 1160px)`，含 `1024×720`）自动隐藏地址栏/状态胶囊与操作文字、展开宽与最大宽收敛至 `min(460px, calc(100% - 260px))`、左区按 `max(92px, calc(50cqi - var(--header-pad-left) - 244px))`、右区按 `max(106px, calc(50cqi - 256px))` 让位，配合 `.live-viewport` `overflow: clip` 消除缩放过渡瞬时重叠、隐式滚动裁切与侧栏收起重叠。`<=830px` 或 `max-height:700px` 时移至顶栏下独立居中槽位，记录体内部滚动，浅色展开面保持不透明实色底；展开浮层期间隐藏无实时流时的 `.live-viewport__empty` 空白占位防止背景文字截断露边；非成功态不与待办或失败恢复叠出结果卡，长时离线授权重连 8 秒后转为可操作等待态。
- **命令条编辑**：单行常态约 48px；输入从 32px 起随实际草稿向上生长，120px 后内部滚动，空 placeholder 不参与高度计算。窄屏目标芯片独占上行，输入与发送共享下一行；新建态使用目标/输入/工具尾行，普通阻断原因归 Island，事务核对仍在命令条内完整呈现。

## 关键交互约定

- **状态真实且图文并存**：运行、等待人工、暂停、停止中、失败、已归档均需配合文字标签，不用纯颜色区分；无实时预览时明确提示「实时画面尚未接入」，仅展示真实登记截图。
- **草稿与焦点稳定**：草稿按 Task、Session 与待办 Request 隔离；轮询、切换、提交失败与迟到响应不得清空较新的用户输入或抢占焦点。
- **未知结果不盲目重放**：创建或发送结果未知时保留输入并先核对状态；Browser 动作发生后若模型未正常结束，须经「查看工作记录与核对」门禁后才允许继续发送。
- **输入与浮层规范**：文本域无拖拽手柄、随内容自动增高并在超限后有界滚动；IME 组合输入期间的 `Escape` 不误关弹窗或清空搜索；覆盖层按栈逐层消费 `Escape` 并归还焦点给实际触发按钮。

## 响应式与可访问性验证尺寸

所有核心界面修改均需在真实 Electron（`npm run test:ui:runtime:full`）覆盖以下六档尺寸且无整页横向溢出：

- **1500×960 / 1440×900**（桌面宽屏与常规笔记本宽屏布局）
- **1024×720**（紧凑桌面）
- **600×800**（中等窄窗：左侧导航收拢为抽屉）
- **390×844 / 390×610**（窄屏抽屉与模态覆盖层，背景设 `inert` 与 `aria-hidden`）
