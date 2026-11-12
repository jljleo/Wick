# CodeLead 统一任务空间：历史迁移计划

> **状态：历史（2026-11-09 至 2026-11-10）**。本文只解释统一任务空间和任务空间优先导航的来源，不是当前实施清单。当前产品与行为以 [Browser Agent 首版规格](browser-task-first-spec.md)、[REQ-029](requirements.md#req-029)、[ADR-0008](adr/0008-supervised-browser-workbench.md) 和[任务工作区规格](group-workspace-spec.md) 为准；当前实施与证据只维护在 [plan](../tasks/plan.md)、[todo](../tasks/todo.md) 和 [validation](validation.md)。

## 保留的视觉与导航决定

- Task 是用户的工作对象；打开应用直接进入有效 Task Space，不先经过独立的“全部工作”页。
- 左侧常驻任务搜索、状态筛选、当前/活跃/历史 Task 与切换；窄窗口使用覆盖式导航。
- 中央保留卡片画布，右侧保留任务消息、待办、成果和 Composer。聚焦只改变查看范围，不启动执行。
- 启动、筛选和切换只恢复导航，不恢复 Agent 或重放消息、审批。
- 状态、消息、截图和审批必须来自宿主真实数据；未实现的能力明确显示空态，不用原型画面伪装。
- 1500×960、1024×720、390×844 和 390×610 的布局、键盘、焦点、Escape 与草稿隔离继续作为验收范围。

以上决定由 [ADR-0006](adr/0006-unified-task-space.md)、[ADR-0007](adr/0007-task-space-first-navigation.md) 和用户认可的统一任务空间[视觉参考](design/reference/unified-task-space/README.md)记录。后续 [ADR-0008](adr/0008-supervised-browser-workbench.md) 只替代其中项目、Agent Definition 和首版多 Agent 部分，保留视觉容器、任务优先导航和安全要求。

## 已被替代的计划内容

本文件旧正文中的下列内容已经退出当前产品，不得按旧步骤继续实施：

| 旧计划内容 | 当前处置 |
| --- | --- |
| 新任务必须选择项目，导航按项目筛选 | 删除；每个 Task 无项目，创建只接收标题和可选模型 |
| 用户创建、编辑和停用 Agent Definition | 删除；每个 Task 固定创建一个内置 Browser Agent |
| 一个 Task 默认拥有 Manager、Research、Review 或多个参与者 | 删除；首版只有一个 Browser Agent Session |
| 添加 Agent、自动委派、父子 Run 与多 Agent 调度 | 删除；工具集合不允许 `request_agent` 或 delegate |
| R1–R3 作为当前后续交付片 | 不再是当前计划；未来恢复必须由 REQ-023/027/028 另行授权 |
| 旧 v6 项目/模板任务原位迁移 | 删除；当前开发任务为假数据，schema v8 使用全新库 |

统一任务空间的卡片和定向消息容器仍被复用，但当前公开创建入口只产生一张 Browser Agent 卡片。容器存在不代表多 Agent、并发、实时预览或人工接管已经实现。

## 当前替代文档

- 产品定位与范围：[PRODUCT](../PRODUCT.md)
- 稳定需求和验收：[requirements](requirements.md)
- 当前架构：[architecture](architecture.md)
- Task、Session、Run 与安全协议：[任务工作区规格](group-workspace-spec.md)
- 当前数据模型：[数据字典](data-dictionary.md)
- 当前实施计划：[Browser Agent 首版实施计划](../tasks/plan.md)
- 当前状态与运行证据：[todo](../tasks/todo.md)、[validation](validation.md)

旧的 `D0/U1–U4/R1–R3` 分片、详细组件目录、多 Agent 迁移表和原型交互说明只保留在 Git 历史与当时的验证记录中。它们可用于理解视觉演进，不能覆盖当前需求或代替新的规格、迁移和验收。
