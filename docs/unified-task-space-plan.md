# CodeLead 统一任务空间：产品、架构与分片实施计划
> **2026-11-10 当前决策**：视觉语言以用户认可的统一任务空间 [可点击原型与参考图](design/reference/unified-task-space/README.md) 为准；导航按 [ADR-0007](adr/0007-task-space-first-navigation.md) 采用任务空间优先。左侧直接整合任务搜索、筛选、历史与切换，中央是多 Agent 卡片画布，右侧是固定任务协调区；没有独立「全部工作」中间页。

> 状态：用户已确认统一任务空间视觉（2026-11-09）与任务空间优先导航（2026-11-10）。本文是**设计目标与实施依据**；具体实现状态和验证结果只以 [todo](../tasks/todo.md)、[validation](validation.md) 为准。

## 0. 决策与边界

- **一个 Task 是用户的工作对象**。一个 Task 可拥有多个 Pi Agent 实例；具浏览器工具的 Agent 实例可拥有独立 Browser Session。Task 不等于 Browser、Agent Definition 或卡片。
- **采用任务空间优先导航**：取消“首页/工作台/任务”三个重叠一级入口，也取消独立「全部工作」中间页。新建任务、搜索、项目/状态筛选、当前/活跃/历史 Task 与切换并入左侧导航；启动直接进入有效 Task Space。Agent 管理保留独立入口；设置与用量从次级入口访问。
- **只恢复导航，不恢复执行**：当前有效 Task → 上次有效 Task → 最近更新 Task → 空状态；删除或不可访问时安全回退。任何恢复、筛选、排序或切换都不得启动/恢复 Agent 或重放发送。
- **不强制 Grid / Canvas / Focus 三选一**。默认自适应卡片排列，支持排序/拖动、调整大小；聚焦是单卡片放大或内部详情状态（Escape/返回退出），不是另一个一级模式。
- **任务会话 Composer 始终易于访问**，保留“新建任务：项目、模型、Thinking、自然语言输入、创建并发送”和多轮澄清、计划审批、待办、群聊、暂停/介入、成果/静态截图、历史与用量。
- **技术**：Electron + React 19 + TS + Tailwind 4；Radix 兼容的 shadcn/ui 组件实现；Dockview 专用于聚焦视图的 Browser / Log / Trace 可调整面板，不承担任务列表和自由卡片排列。沿用 Pi SDK、Browser Use CLI、SQLite、IPC/Preload。
- **拒绝虚假功能**：真实 CDP 预览、并发执行、人工接管、结构化浏览器动作 Trace 未接通之前明确呈现“尚未接入/当前仅支持静态截图”，不展示假的浏览器实时画面、操作进度或权限按钮。
- **迁移方式**：保持历史数据、任务和 Agent 会话可读；原有交互与 API 逐片迁移。旧入口只在其所有调用者、关键回归及可访问性检验完成后删除。先交付任务空间 UI，再依赖单独协议/数据计划推进多浏览器真正并发。

## 1. 产品信息架构与内容布局

```text
CodeLead
├─ 左侧任务导航
│   ├─ 新建任务：项目/模型/Thinking/自然语言/创建并发送
│   ├─ 任务搜索、项目筛选、状态筛选
│   ├─ 当前 Task / 活跃 Task / 历史 Task
│   ├─ Agent 管理
│   └─ 用量、设置（次级入口）
└─ Task Space（默认主区域，taskId 为唯一导航身份）
     ├─ 顶栏与任务标题：项目/任务、状态、操作
     ├─ 卡片画布：Task 的参与 Agent Card × N
     │    ├─ Browser Agent：身份、已知静态证据、状态、动作
     │    └─ 其他 Agent：会话摘要、最近活动、可展开详情
     ├─ 任务协调面板：对话、待办、成果、固定 Composer
     └─ 聚焦：单 Agent Browser/事件/对话/Inspector，Dockview
```

### 页面交互

| 入口 | 主对象/动作 | 正常、空、等待、失败 |
| --- | --- | --- |
| 左侧任务导航 | 新建、Task 搜索、项目/状态筛选、当前/活跃/历史分组、切换、Agent 管理、用量/设置 | 无任务可新建；任务刷新失败保留上次快照或显示重试，不伪造结果；窄屏以覆盖式抽屉呈现 |
| 任务空间 | 一个有效 Task 的卡片及任务级对话/待办 | 无有效 Task 时显示新建空态；1/2/4/N Agent 自动响应式排布；恢复选中不执行 Agent |
| Agent 卡片 | 一个**参与 Agent 实例**；有 browser 工具时显示预览占位/已登记静态证据入口 | 区分 running/waiting/paused/exited/error；长标题截断有完整查看 |
| 聚焦详情 | 单 Agent Browser / Trace / Log / Chat 面板，Dockview | 关闭返回任务空间，不新建/重置 Agent；没有 Trace 时明确空态 |
| 新建任务 | 保留项目/模型/思考等级/消息草稿，创建并立即发送 | 断网/创建不确定不可盲目重试；正在忙/未授权提示继续有效 |
| 待办与群聊 | requestId + sessionId 定向答复、计划版本、普通消息 | 不能被假审批跳过；输入/取消/恢复焦点完整 |

### 布局策略与键盘

- 桌面大窗口（1500×960）使用双/多列自适应卡片，1024×720 保持主输入和待办可达，窄窗口回落到单列，**不得横向滚动整个应用**。
- 卡片支持鼠标拖拽标题进行排序，并始终保留可访问的「向前/向后移动」键盘按钮；支持在多列空间里将单卡切换为双列宽度；顺序与宽度按 Task 独立保存在本地。**不强制无限画布**，不存在 Grid/Canvas/Focus 三模式切换。
- 聚焦卡片使用 Dialog 或页内可返回详情，保留原 Card/Task ID；Escape 返回、焦点恢复原卡片；不能在未持有 Browser Lease 时提供可执行“接管”。
- 最小存储：`codelead-card-order-v1:<taskId>` 保存有序 sessionId 数组；`codelead-card-wide-v1:<taskId>` 保存双列卡片 sessionId 数组，不包含执行业务真相。丢失或无效数据回退自动布局；未来正式同步与删除 Task 清理键需单独实现。
- 除“卡片列表”之外，Coordinator/任务级输入应固定在易发现区域；不同 Agent 的待办必须标出来源并通过原 sessionId 路由。

## 2. 领域模型与现状映射

```mermaid
flowchart TD
  P[Project] --> T[Task]
  T --> R[Task Run — future]
  T --> I[Agent Instance / Task Participant]
  D[Agent Definition / template] --> I
  I --> S[Pi Session + event history]
  I --> B[Browser Session — optional]
  B --> C[Chromium Context/Profile]
  C --> TAB[Tabs]
  T --> W[Task Space Layout]
```

**当前证据**（2026-11-09）：`workspace-store.ts` 创建 Task 同时创建默认 Pi Session；`task_participants` 通过 sessionId 归属 Task；`joinTask()` 按 definitionId 复用同任务参与者；`pi-session.ts` 根据 browser toolId 为 Pi Agent 创建 Browser Worker；`pi-browser.ts` 注册 `browser_exec`；`workbench.ts` 的 `#hasExecuting()` 保持全局一次真实执行约束；`pauseTask()` 会取消当前 Run，**不是**浏览器交互的安全暂停/人工接管。

| 概念 | 当前 | 目标/迁移 |
| --- | --- | --- |
| Task | workspace_tasks：已有 | 保留 ID、历史、状态；成为导航与画布主键 |
| Task Run | Agent Turn / Task 概括 | 需要重复运行的正式业务 Run 语义时新增，不能覆盖既有 Agent Turn |
| Agent Definition | 已有 general/manager/specialist 模板 | 继续保留，不假定一个模板只能有一个实例 |
| Agent Instance | 当前 participant(sessionId, definitionId) | 下一阶段显式 instanceId；同一 Task 可启动同一个 Definition 的多个实例；采用数据迁移+回归 |
| Pi Agent Session | 已有 SDK session及持久化数据 | 保留，在 Agent 实例内运行 |
| Browser Session | 当前 Browser Worker 会话名及 profile | 独立 registry + owner/lease；初期每个 browser-capable Pi Agent 绑定单独 Browser 实例 |
| Browser Frame | 当前登记 PNG | 后续可靠控制通道与可丢帧预览通道分别设计 |

**重要实现约束**：不能把“多个浏览器卡片”当成“多个独立并发 Browser Agent 已可执行”。允许多个 Browser Agent 同一时刻工作，需要单独调整全局门禁、调度和资源配额；不能直接删除门禁。Python `browser_exec` 对本地 OS 权限并非沙箱，必须延续权限、审批、Profile 隔离与执行边界。

## 3. 组件与目录改造

```text
src/renderer/
  app/AppRail.tsx                  # 新建、搜索、筛选、当前/活跃/历史 Task 与次级入口
  stores/shell.ts                  # 当前 Task、页面与上次导航恢复
  pages/TaskSpacePage.tsx          # 任务级容器
  features/task-space/
    AgentCard.tsx                  # Agent/Browser 差异化卡片
    AgentFocus.tsx                 # Dockview 仅用于聚焦详情
    TaskConversation.tsx           # 尽量复用现有交互及状态逻辑
    TaskPending.tsx                # 从旧 TaskDetail 可提取的稳定业务界面
  components/ui/*                 # 分片替换自研基础组件为 shadcn/ui
  stores/shell.ts                 # 当前 selectedTaskId、导航与详情状态
```

遵守现有协议边界：React UI 只能使用 `GoalLeadApi` 与 WorkspaceSnapshot / TaskDetail，禁止直接持有 Pi / Playwright / Python 对象。实现在变更前核对所有调用者和测试。禁止通过 CSS 隐藏旧按钮替代业务迁移。

### 视觉与素材

视觉语言沿用用户认可的统一任务空间原型：浅色中性底色、低饱和紫色强调、点阵卡片画布、固定审批/对话区。导航结构采用 [Task Space First 参考](design/reference/taskspace-first/README.md) 中的左侧常驻任务索引与窄屏抽屉。**原型内容均为合成状态，不构成真实 Browser 画面或执行证明**。具体 Token 由 `DESIGN.md` 负责；交付时必须实际打开仓库内 HTML/PNG 并与真实 Electron 截图对照，而不是仅凭文字令牌。

## 4. 迁移顺序与验收

| 片 | 修改内容 | 通过条件 | 测试方式 |
| --- | --- | --- | --- |
| D0 文档（先） | 创建本计划，更新 PRODUCT/requirements/DESIGN/architecture/导航及 todo，查旧文档引用再判定删除 | 新旧决策不冲突、链接可达、历史证据未丢失 | Git diff/链接检查 |
| U1 导航 | 左侧导航直接承载新建、搜索/筛选、当前/活跃/历史 Task 与切换；启动恢复有效 Task 或空态 | 无独立「全部工作」页；历史任务可访问；恢复/切换不执行 Agent | UI 组件+正式 Electron |
| U2 任务空间 | 一个 Task 的 N 参与 Agent 卡片、自动排布、任务级对话/待办/成果入口 | 同一个 Task 中多个 browser-capable 参与者显示多个卡片，无伪造浏览器画面 | UI 集成/窄宽窗口/键盘 |
| U3 焦点 | 卡片详情/回退、Dockview Browser/Log/Trace 面板、布局保持 | 放大与返回不丢任务、对话草稿、未答审批 | UI + Electron |
| U4 UI 组件迁移 | 分片使用 shadcn/ui Radix-compatible Button/Input/Select/Dialog/Tabs/Popover 等，删除无调用旧组件与重复规则 | 交互/焦点/键盘/对话结果不回归 | TypeScript、UI、真实 Electron |
| R1 多实例 | Agent Instance 正式身份，同一模板多实例，持久化数据迁移 | taskId×instanceId 正确、旧任务不损坏 | DB/IPC/恢复测试 |
| R2 真并发 | 有界调度、任务配额、浏览器资源 owner；保守失败处理 | 多任务或同任务多个 Browser Agent 可并发，无跨 Session 干扰 | 运行时+真实 Chromium |
| R3 预览与接管 | CDP Frame/只读预览、后续 Lease/人工接管、动作 Trace | 多会话帧隔离、越权拒绝、接管无双写入 | 浏览器 E2E、权限与崩溃测试 |

**交付口径**：本文授权的是方向与分片，未完的 R1–R3 绝不能用前端模拟状态声称“完成”。每片完成后，更新唯一状态源 `tasks/todo.md` 和真实 `docs/validation.md` 证据；不可凭历史截图称“新版本人工验收”。

## 5. 验收矩阵（必须保留的旧行为）

1. 新任务：选择项目/模型/Thinking、创建并发送、取消、本轮草稿、供应商缺失跳转、忙碌与状态不确定安全提示。
2. Task：历史任务仍可查、单 Task 多参与 Agent、目标无串话；每条卡片能打开对应 Agent/任务详情。
3. 多轮澄清、Plan 接受/拒绝、等待中保持状态、任务群聊定向发送、草稿按任务/requestId 隔离。
4. 暂停/介入（既有取消语义不可伪装浏览器 Lease）、取消、失败、延迟响应、进程恢复、截图归属/拒绝未登记路径。
5. UI：1500×960 与 1024×720 无横向溢出；任务选择/切换、卡片聚焦/退出、Overlay Escape/Tab/焦点恢复、缩小窗口；辅助技术命名。
6. 安全：无新 Renderer 特权、IPC 仍在 Preload/Main 校验；不能跨 task/session 访问截图和命令。
7. 性能：空闲时不启动无关 Pi/Chromium；卡片数量增长时避免每卡片独立高频大帧轮询，必要时只更新可见窗口。

## 6. 可撤销性与旧文档处置规则

先写本计划，再更新旧文档，再开始代码工作。保留历史 ADR、变更验证和 schema 文档作为事件记录；过时的当前描述改为“历史方案/已被替代”并指向本计划。不因文件名旧就删除。**删除必须满足：已定位所有引用、证明其不再有唯一事实/证据、迁入有效内容并完成链接检查**；否则先保留归档。旧的 BrowserWorkbenchPage 独立导航是实验片，待新 TaskSpace 能替代后删除，而不是直接沿用旧 Dockview 三分栏为新主屏。

## 7. 风险与未解决问题

- **UI 切片可先完成，但真正并行不在本切片内**；保证状态真实，不在 CSS 卡片数量上偷换“多并发”。
- Canvas 拖动/自由缩放过早引入会引发移动端、键盘、布局碰撞问题；优先自动布局+可访问顺序调整，再逐片引入尺寸拖动。
- 分离 Agent Instance 和 Browser Session 涉及持久化/跨会话恢复；必须对当前数据库版本和回放定义升级策略。
- 对于被用户暂停、人工接管、取消中的执行边界，不能仅依赖 LLM/Prompt 自律；独立 Browser Control Lease 及 fencing token 属后续关键安全范围。
