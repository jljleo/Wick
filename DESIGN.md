---
name: CodeLead
description: 可监督 Browser Agent 工作台的浅色任务空间 UI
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

**状态：2026-11-11 起适用于 Browser Agent 首版。** 本文件维护当前视觉、信息架构和交互约束，不记录历史验收或完成率。产品目标见 [PRODUCT](PRODUCT.md)，稳定要求见 [REQ-026/029](docs/requirements.md#req-026)，身份与行为协议见 [任务工作区规格](docs/group-workspace-spec.md)，方向决定见 [ADR-0008](docs/adr/0008-supervised-browser-workbench.md)。

## 当前布局

CodeLead 保留用户认可的浅色任务空间视觉：左侧任务导航、中央卡片画布、右侧固定任务协调区。当前产品按构造只有一张内置 Browser Agent 卡片，因此界面的关键是让任务目标、真实状态、待办和用户操作清楚，而不是展示 Agent 管理或伪并发。

```text
左侧任务导航
├─ 新建任务
├─ 任务搜索与状态筛选
├─ 当前 / 活跃 / 历史任务
├─ 已归档任务（通过筛选访问）
└─ 用量 / 设置

Task Space
├─ 顶栏：任务标题、真实状态、任务详情
├─ 画布：固定 Browser Agent 卡片；聚焦后查看 Browser / 事件 / 对话 / 会话信息
└─ 任务协调：对话、待办、成果和 Composer（待办页隐藏但保留草稿）
```

应用启动后直接进入当前有效 Task Space。没有任务时显示可新建的真实空态。导航恢复只恢复选中状态，不启动 Agent。

## 信息架构

- 左侧导航提供新建、搜索、状态筛选、当前/活跃/历史任务和已归档入口；不提供项目选择、项目筛选、项目设置或 Agent 管理。
- 当前任务、活跃任务和历史任务分组只在有匹配结果时出现。窄窗口以覆盖式导航打开，Escape 关闭并把焦点还给入口。
- 新建任务只包含网页目标、模型、Thinking 与「创建并发送」。不显示项目、目录、Agent 模板或角色；首次执行授权是独立安全确认。
- Task Space 以 `taskId` 为导航身份。卡片容器继续按参与者 Session 渲染并沿用定向消息路径，但当前契约只创建一张 `Browser Agent` 卡片。
- 卡片点击可进入聚焦详情。Dockview 只组织 Browser、事件、对话和 Inspector 四个检查面板，不承担任务导航或多 Agent 编排。
- 任务详情提供重命名、归档/取消归档和删除。任务详情是生命周期与完整历史入口，右栏是日常监督入口。

## 视觉约定

| 区域 | 当前目标 | 主要实现 |
| --- | --- | --- |
| 全局导航 | 低密度浅色侧栏；新任务为紫色主操作；任务搜索、状态筛选和分组清楚 | `AppRail`、`shell.ts`、`base.css` |
| 工具栏与标题 | 任务标题是主信息；状态、详情与窄屏导航入口紧凑；没有项目面包屑 | `AppTopbar`、`TaskSpacePage` |
| Browser Agent 卡片 | 暖白点阵画布上的一张大卡；身份、真实状态、动作、截图入口和控制按钮可辨 | `TaskSpacePage`、`AgentEvidencePreview` |
| 聚焦详情 | 单 Agent 的 Browser 证据、事件、对话与会话信息；关闭后返回原任务与焦点 | Dockview 面板、`AgentFocus` |
| 任务协调 | 右侧固定浅色面板，包含消息、待办、成果和 Composer；待办页隐藏 Composer 但保留其 DOM 与草稿 | `TaskSpaceConversation`、`PendingForms` |
| 生命周期操作 | 重命名、归档、取消归档和删除在任务详情内；危险操作需要明确确认 | `TaskDetailDialog`、`ConfirmActionProvider` |

设计令牌的唯一当前来源是本文件 frontmatter。机器可读文件 `.impeccable/design.json` 必须与当前方向同步；真实渲染由 `src/renderer/styles/` 承担。基础交互组件以 `src/renderer/components/ui/` 的 shadcn/ui 源码为入口，功能代码不直接引用其 Radix 内部依赖。

- 共享按钮不得暴露浏览器默认边框；默认和主要操作保持无边框，`outline` 变体使用现有 1px 语义边框，键盘焦点始终可见。
- 侧栏搜索和状态筛选属于同一组控件，必须同宽；只有一个筛选项时占满整行，不保留空列。
- 紧凑操作图标复用 `.icon`：通用尺寸 14px，模型设置入口 12px，供应商连接方式 16px；侧栏和装饰/空态图标按所在区域显式设定尺寸，不得遗漏后回落为 Lucide 默认 24px。
- 模型供应商页的顶部工具区与分组标题使用白色遮挡层，不显示独立浅灰底板；刷新与帮助图标使用 14px 共享图标规格，hover 不铺底色，但保留颜色变化、焦点轮廓和说明 tooltip。

## 内容与交互

- 状态同时使用文字与颜色。等待人工、运行、暂停、停止中、失败、已归档和删除中必须能通过文字区分。
- Browser 卡片只显示真实已登记截图。没有实时画面时写明「实时画面尚未接入」；不得使用原型网页、静态占位或旧截图冒充当前画面。
- `completed` 表示浏览器进程成功，不自动等于业务目标完成。成果区和卡片文案沿用真实的 Agent 状态与事件。
- 草稿按 Task、参与者 Session 和人工 Request 隔离。筛选、切换、轮询、失败和迟到响应不得清空用户的新输入或抢走焦点。
- 创建或发送结果未知时保留输入并提示先检查任务，不自动重放。保存的未知介入事务在任务完成、关闭介入窗口或重开详情后仍提供「核对调整结果」，核对不要求暂停新的执行。归档或删除的未知结果先重读任务状态，再决定下一步。
- 首次任务读取失败后，成功重试或轮询恢复当前任务的发送与生命周期操作；切换任务后的迟到读取不得解锁其他任务。
- 已有成功工作区快照后刷新失败时保留上次内容，标明上次成功读取时间并提供「重新读取」；不把旧快照显示成刚刷新的空态或实时结果。
- 活动任务或有待办时，归档入口仍可用，但确认文案为「停止并归档此任务？」；空闲任务直接归档。删除始终确认，活动任务文案为「停止并删除此任务？」。
- 取消归档只恢复入口，不自动发送、恢复进程或复活旧审批。归档任务的消息、审批和介入操作必须禁用并解释原因。
- 「退出任务进程」只在 Agent 进程真实存在时显示；已完成、失败、取消或中断后进程已退出时显示「无需退出」。取消执行与退出进程分别表达。
- 回答与方案确认使用稳定 Request ID、Plan ID 和 revision；推荐选项不预选，普通聊天不代替敏感操作授权。
- 待办来源只显示 Agent 名称并单行省略，类型徽标保持单行并位于同一行右侧；中等宽度面板中二者不得互相挤压或溢出卡片。
- 文本输入没有拖拽手柄，自动增高后有界滚动。模型/Thinking 菜单支持键盘选择、Escape 和焦点返回；IME 组合输入不能误提交。

## 响应式与可访问性

- **1500×960**：导航、Browser 卡片和任务协调区同时可见，信息层级清楚。
- **1024×720**：卡片和协调区不得因固定宽度产生整页横向溢出；主要输入、待办和危险操作仍可到达，待办标题与类型徽标不互相挤压。
- **600×800**：任务导航收为图标栏；设置与新建任务关闭后焦点回到仍可见的实际入口。
- **≤830px**：任务协调使用覆盖层；被覆盖画布不可交互，Escape 关闭并恢复入口焦点。
- **≤550px**：任务导航改为覆盖层，不再永久占用横向轨道；关闭时主内容使用完整视口。
- **390×844 / 390×610**：任务导航与任务协调均使用覆盖层；默认先呈现 Browser 卡片。
- 所有图标按钮必须有可访问名称；可见焦点不能被全局 outline reset 删除。Tab 顺序、Dialog 焦点陷阱、Escape、关闭后回焦和减少动效均需保留。
- 完整页面与受影响状态必须在真实 Electron 中检查。当前自动 fixture 覆盖五档窗口、空态、错误、人工待办、截图、活动归档、取消归档、删除和设置；任何未覆盖的 VoiceOver、Windows、打包或人类视觉认可单独列出。

## 当前参考与历史

统一任务空间原型和 Task Space First 原型继续提供浅色布局、间距、卡片和覆盖层视觉参考，但其中的多 Agent 卡片、项目入口、模拟 Browser 画面和模拟审批只属于设计历史，不定义当前功能：

- [统一任务空间参考说明](docs/design/reference/unified-task-space/README.md)
- [Task Space First 参考说明](docs/design/reference/taskspace-first/README.md)
- [ADR-0006](docs/adr/0006-unified-task-space.md)：统一任务空间与多 Agent 的历史决定，部分由 [ADR-0008](docs/adr/0008-supervised-browser-workbench.md) 取代。
- [ADR-0007](docs/adr/0007-task-space-first-navigation.md)：任务空间优先导航；其中项目筛选与 Agent 管理入口由 ADR-0008 取代。

当前实现与验证证据只从 [todo](tasks/todo.md) 和 [validation](docs/validation.md) 读取；静态参考图与自动截图都不构成人工验收。
