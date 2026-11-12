# ADR-0008：首版收敛为可监督 Browser Agent 工作台

**状态**：已接受
**日期**：2026-11-11
**工作 ID**：`CHG-20261111-browser-task-first`
**替代范围**：ADR-0006 中“首版多 Agent、Agent Definition 与项目作为任务基础”的条款；ADR-0007 中项目筛选与 Agent 管理入口。任务空间优先导航、真实状态与安全要求继续有效。

## 背景

此前方向在通用 Agent、领域 Agent、项目工作区、多 Agent 卡片和 Browser Use 工作台之间多次变化。结果是身份模型和界面入口先于主业务路线扩张：

- 用户需要先理解项目、Agent 模板和角色；
- 任务、Agent Definition、参与实例、Pi Session、Browser Session 同时存在，当前首版难以用真实用例证明其价值；
- 项目选择没有解决 Browser Agent 的核心闭环，反而把首版推向通用 Agent 平台；
- 未完成的 Manager、Research、Review 和委派能力增加了身份、权限、恢复与测试复杂度。

当前开发任务是假数据，且没有旧任务迁移需求，因此可以删除无证据支持的预建结构。

## 决定

CodeLead 首版定位为**可监督的 Browser Agent 工作台**，主路线为：

`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档/取消归档/删除`

- 用户工作对象只有 `Task`。
- 每个新 Task 在事务中创建一个固定内置 `Browser Agent` Session，用户不选择、创建、编辑或添加 Agent。
- Task 不包含项目、目录、Agent Definition、角色或执行路径。
- Browser Agent 工具固定为 `browser_exec`、`submit_plan`、`request_user_input`、`load_skill`；不装配 repository、shell 专用工具、直接文件 API 或自动委派。`browser_exec` 运行完整 Python，拥有当前 OS 用户权限，不是沙箱。
- 保留 `Task → Session → Run` 身份结构、按 Session 路由消息和现有 Task Space 卡片容器。首版实际只有一张卡片；未来若增加参与者，扩展该身份路径，不重做 Task 模型。
- 当前存储使用 schema v8，不包含项目、Agent Definition、Manager、委派或旧项目表。开发任务库可以重建，但模型、Thinking、供应商配置与认证文件必须保留。
- 首版完整交付任务生命周期：新建、发送、人工问答、方案确认、暂停并介入、取消、退出进程、重命名、归档、取消归档和确认删除。
- 活动任务可以归档。宿主先取消执行与待办、等待关联进程停止，成功后才写 `archivedAt`；失败时保持未归档。取消归档不自动恢复执行。

## 未采用方案

### 保留项目作为任务归属

项目当前没有独立用户价值，也没有旧数据需要兼容。作为必填或隐藏归属会让无项目创建、导航、IPC、用量和测试继续承担无效复杂度。未来若出现真实的任务分组或代码工作区需求，可增加不参与现有身份校验的可选元数据。

### 保留可配置 Agent Definition

模板只有在多个真实角色或跨任务复用场景被验证后才值得存在。首版固定角色足以跑通 Browser Agent 主路线；保留创建时参与者快照即可记录模型、工具和指令。

### 首版保留 Manager、领域 Agent 与委派

这些能力会引入父子 Session、循环/深度控制、资源生命周期、错误传播和更多存储身份。当前没有证明它们提高网页任务成功率的业务证据，因此不进入首版。

### 删除多卡片 Task Space

任务空间和卡片容器是已确认的视觉与交互基础。首版通过固定单 Session 控制复杂度，同时保留卡片和多 Session 数据路径，未来可在不改变 Task 身份的情况下扩展。

## 后果

- 产品入口更短，用户可以零项目配置直接创建网页任务。
- 任务库和 IPC 明显缩小，安全重点集中到 Browser 执行、人工审批、截图、归档/删除和进程生命周期。
- 首版不能配置领域 Agent，也不支持同一任务多 Agent、Manager、自动委派、并发、Computer Use、实时预览或人工浏览器接管。
- 未来增加分组、多 Agent 或并发时，必须有真实用例、独立规格、迁移与验证；不能把当前容器或占位按钮解释为已实现。
- 历史 ADR 与旧验证继续保留，用于解释决策演变；当前实现与通过条件以 [REQ-029](../requirements.md#req-029)、[任务工作区规格](../group-workspace-spec.md) 和 [验证记录](../validation.md) 为准。
