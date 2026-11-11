---
name: CodeLead
description: 统一任务空间的浅色桌面 UI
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

# CodeLead 当前 UI 设计

**状态：2026-11-10 生效的任务空间优先设计。** 本文件只维护当前可执行的视觉与布局规范，**不记录旧版本 UI 决策、历史验收或任务完成率**。导航决策见 [ADR-0007](docs/adr/0007-task-space-first-navigation.md)；产品目标见 [PRODUCT](PRODUCT.md)，功能/通过条件见 [REQ-026～028](docs/requirements.md#req-026)，执行计划见 [统一任务空间计划](docs/unified-task-space-plan.md)。

## 当前视觉与导航参考

**[打开统一任务空间视觉原型](docs/design/reference/unified-task-space/codelead-unified-taskspace-prototype.html)** · [桌面](docs/design/reference/unified-task-space/codelead-unified-preview-desktop.png) · [窄屏](docs/design/reference/unified-task-space/codelead-unified-preview-mobile.png) · [完整说明](docs/design/reference/unified-task-space/README.md)。

用户认可的浅色任务空间仍是当前视觉基准：左侧任务索引、中央点阵 Agent 卡片画布、右侧固定任务协调区；一个 Task 可显示多个参与 Agent 卡片，设置与用量保持次级入口。按照 [ADR-0007](docs/adr/0007-task-space-first-navigation.md)，左侧导航直接承载任务搜索、筛选、当前/活跃/历史任务与切换，不再经过独立「全部工作」页。旧原型的「全部工作」视图只保留为视觉历史，不是当前信息架构。

导航与响应式补充参考见 [Task Space First 原型](docs/design/reference/taskspace-first/README.md)。它沿用同一视觉语言展示任务空间优先布局，但仍是合成原型。**实现先实际打开参考 HTML，按真实 Electron 多卡片截图对比**；模拟任务/网页/执行/审批只能用于设计展示，不能用于证明后端能力或真实浏览器直播。

## 信息架构

- 左侧常驻导航直接提供新建任务、任务搜索、项目/状态筛选、当前/活跃/历史 Task、Agent 管理；设置与用量放在次级入口。没有独立「全部工作」页。
- 启动、重载或切换 Task 后，在同一个 Task Space 内操作 N 个 Agent 参与卡片、任务对话、待办和成果；只恢复导航，不自动执行 Agent。无有效 Task 时显示新建任务空状态。**任务、Agent 实例、Pi Session、Browser Session 是不同对象**。
- 任务创建仍使用项目、模型、Thinking、自然语言与「创建并发送」流程。新建成功进入对应 Task Space。
- 卡片自动排列；标题拖动与键盘顺序调整、宽度切换、点击聚焦是卡片动作，**不提供 Grid/Canvas/Focus 三个互斥页面**。
- 任务级输入/待办必须始终易于到达。放大某 Agent 时可使用 Dockview 浏览 Browser、事件与 Inspector。设置、认证和删除不转化为画布卡片。

## 视觉约定

| 区域 | 当前目标 | 实现/验证 |
| --- | --- | --- |
| 全局导航 | 浅色侧栏、低饱和紫色主操作、可搜索/筛选任务、当前/活跃/历史分组、底部次级入口 | `AppRail`、`shell.ts`、`prototype-alignment.css` |
| 工具栏与任务标题 | 紧凑项目选择、层级明确的任务标题/状态，不重复主操作 | `AppTopbar`、`TaskSpacePage` |
| Agent 画布 | 暖白/浅紫点阵背景，自适应卡片；16px 左右的卡片圆角、细边框、轻阴影 | `TaskSpacePage`、`prototype-alignment.css` |
| Agent 卡片 | 明确 Agent 身份和真实状态，Browser 卡片显示已知浏览器信息/证据；有动作时可排序、调宽和聚焦 | `TaskSpacePage`、`AgentEvidencePreview` |
| 任务协调 | 右侧浅色固定面板，含对话、待办、成果和可达的 Composer；来自当前 Task 的真实数据 | `TaskSpaceConversation` |
| 聚焦 | 浏览器/事件/Inspector 拆分面板；关闭可返回原卡片与输入上下文 | Dockview，仅用于聚焦检查 |

**设计令牌的唯一当前来源是本文件的 frontmatter**；机器可读扩展 `.impeccable/design.json` 必须与之同步，真实渲染由 `src/renderer/styles/prototype-alignment.css` 和 `task-space.css` 负责。基础组件以 `src/renderer/components/ui/` 中的 shadcn/ui 源码为唯一入口；Radix 是其内部无头依赖，功能代码不直接引用。新页面优先组合既有组件，不再扩展自研按钮/弹窗/选择器/Tabs。

## 内容与交互

- 默认画面、空状态、等待、失败、恢复和暂停必须呈现真实来源；**没有实时 Browser Frame 时标明未接入**，不得将静态截图或占位误称直播。
- 同任务多个 Browser Agent 应是多个参与实例卡片，不能把多卡片当作已实现多进程并发。
- 卡片拖拽/宽度设置只改变用户布局，绝不执行新 Tool Call；键盘排序和可见焦点必须保留。
- 草稿按 Task / Agent / Request 身份隔离；对话发送结果未知时保留草稿，避免自动重试；待办仍经原有严格审批协议。交互边界见 [工作区规格](docs/group-workspace-spec.md) 与 [交互规范](docs/standards/interaction.md)。
- 状态文字、错误原因、来源、可执行的下一步优先于装饰性元素。不同浏览器页面的内容不得串入其他 Task 或 Agent 卡片。

## 窗口与验收

- **1500×960 与 1024×720**：左侧任务导航、Agent 画布和任务协调区同时可辨，不出现整页水平溢出；1024 保持单列卡片。更窄窗口使用覆盖式任务导航与任务对话，主要入口可到达。
- 还要检查 0/1/多 Agent、超长标题、待办、消息错误、卡片调宽/拖拽、焦点/Escape 与减少动效；涉及浏览器时验证截图归属。
- 真实 Electron 画面保存在测试运行目录 `work/react-workspace-ui/`，属于带合成数据的实际渲染证据，**不等于用户验收**。完成与缺口只在 [todo](tasks/todo.md)、[validation](docs/validation.md) 记录。

## 历史资料（按需查阅，不参与当前 UI 决策）

- [ADR-0003](docs/adr/0003-direction-a-with-c-home-styling.md)、[ADR-0004](docs/adr/0004-direction-b-live-operations.md)：曾经采用的首页方案。
- [ADR-0006](docs/adr/0006-unified-task-space.md)：多 Agent 任务空间、身份与审批依据；其导航部分由 ADR-0007 替代。
- [ADR-0007](docs/adr/0007-task-space-first-navigation.md)：当前任务空间优先导航。
- 旧 UI 的详细技术演进可从 Git 历史与 [验证记录](docs/validation.md) 追溯；OAuth 回调页面的独立技术约定见 [架构](docs/architecture.md#oauth-回调页面)。
