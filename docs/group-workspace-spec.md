# 任务工作区协议（当前有效）

> 产品呈现由 [DESIGN](../DESIGN.md) 负责；稳定需求及验收由 [requirements](requirements.md) 负责；架构与当前实现由 [architecture](architecture.md) 负责；阶段状态由 [todo](../tasks/todo.md) 负责。本文件只维护身份、执行、交互与安全协议。多 Agent 方向参见 [ADR-0006](adr/0006-unified-task-space.md)，当前任务空间优先导航见 [ADR-0007](adr/0007-task-space-first-navigation.md)；已替代的首页方案保存在 [ADR-0003](adr/0003-direction-a-with-c-home-styling.md) / [ADR-0004](adr/0004-direction-b-live-operations.md)。

## 对象与入口

1. 左侧任务导航直接提供新建任务、搜索、项目/状态筛选、当前/活跃/历史 Task 与切换；Task Space 以 taskId 为唯一导航身份，不经过独立「全部工作」页。Agent 管理保留独立入口，设置与用量是次级入口。
2. 一个 Task 承载任务级对话、计划、审批、成果和历史。一个 Task 的卡片按参与 Agent 实例呈现，而非按 Task 或 Agent Definition 呈现。
3. Agent Definition 可跨任务复用；参与者持有加入时的配置快照。**目标**允许同任务、同 Definition 的多个独立实例，独立 Pi Session 与 Browser Session。**当前存储**仍对同任务相同 Definition 复用参与会话；正式多实例和有界并发须经过存储/调度迁移与验证。
4. 任务空间卡片可排序、调整宽度和聚焦；布局操作不调用 Agent 工具。Dockview 只组织聚焦后的浏览器、事件和 Inspector。
5. 新建任务维持项目、模型、Thinking、自然语言输入和「创建并发送」。成功进入新 Task Space；重试/重连/继续不得生成新 Task 或丢失原身份。
6. 启动与 Task 恢复顺序为当前有效 Task → 上次有效 Task → 最近更新 Task → 空状态。只恢复导航选中状态，不得自动启动、恢复或重试 Agent；删除或不可访问 Task 时安全回退。

## 群聊、草稿与操作

- 普通消息默认发送当前 Task 的通用参与会话；定向仅能指定此 Task 的参与者。宿主必须校验 projectId、taskId、sessionId 和 Definition/工具关系；跨任务、过期或未知身份必须拒绝。
- 任务、目标 Agent 与人工 Request 草稿分别保存。刷新、轮询、切换、返回、失败和迟到响应不得清空用户的新输入或抢焦点。
- 创建、发送、响应或任何可能产生副作用的操作若结果未知，**不自动重试**。先核对宿主状态，继续使用相同身份；任务繁忙或执行中不绕过门禁。
- 任务级 Composer、待办、消息和成果在 Task Space 可访问；旧详情可保留完整历史/截图的次级入口，但不能成为处理审批的唯一入口。
- 打开卡片、查看记录或切换 Task 不得自动发起新的执行。暂停、停止、取消、介入、退出和删除的含义分别显示。

## Agent 配置、协作和执行

- 简单任务默认由通用 Pi Agent 执行。仅在独立职责、上下文隔离或审阅获益时增加 Manager / 领域 Agent；不强制固定多 Agent 流水线。
- Manager 按配置默认不装配 `browser_exec`。工具和 skills 由宿主按配置快照显式装配；skills 只从允许目录按 ID 加载，不能由模型提交任意路径、安装程序或权限。
- `request_agent` 只能调度当前宿主批准的本任务配置；循环、深度和次数有界。父等待子结果、子失败/取消、父取消/恢复均遵守参与身份及真实状态迁移。
- **当前**：全局一个实际执行任务，同 Task 受控串行委派；全部等待人工时可让另一个任务执行。**后续目标**：同任务多个 Agent 实例上的有界并发，需独立 Worker Owner/Lease/配额，不能直接删除旧门禁。
- Browser Agent 是拥有 Browser Tools 的 Pi Agent 实例；Browser Use CLI 负责实际浏览器操作，不另引入第二套必须的 LLM Runtime。

## 人工请求、澄清与方案

1. 每项待办绑定 taskId、发起 sessionId 及 RequestId，或 PlanId + revision。一个任务可有多个待办，过期、跨任务或重复响应不能消费其他请求。
2. `confirmation`、`choice`、`input`、`questions` 与方案审批是不同的协议；普通聊天或推荐选项不等于授权。
3. `questions` 每次 1～3 题。每题有稳定 questionId、prompt、required，可附 description/placeholder；options 为空或 2～5 个唯一值，至多一个推荐且说明理由。推荐不预选，不从自然语言聊天猜表单。
4. 问题在上、可选答案逐行、末尾无编号「或自行填写答案」；选择与自填互斥，不自动提交。按 Agent 提供的顺序显示，支持部分回答；每题文字最多 4000 字符。全空、无效 optionId 或错误 requestId 拒绝并保留待办。
5. 已明确的信息不重复追问；允许多轮持续澄清和有界推理。已提交回答后若任务仍真实执行，显示真实继续状态；下一轮待办原位接续。关闭/稍后处理不得丢已成功回答的上下文。
6. 方案有 PlanId、revision、变更原因及依据。目标、范围、风险或关键做法变化，以及敏感操作，先得到新确认；可逆小调整可记录后继续。
7. 暂停必须等待真实 Agent/Browser 执行停止后才允许介入；复杂修改走方案确认。普通群聊不能绕过暂停、审批或执行权限。

## 浏览器证据、数据与删除

- `browser_exec` 可执行拥有当前 OS 用户权限的 Python，**不是沙箱**。独立 Chromium Profile 与最小环境不是文件/网络隔离；Renderer 不接收任意 CDP/本地执行权。
- 真实静态截图来自已登记的 browser finished 事件，严格绑定项目/任务/session/事件及引用。拒绝绝对路径、路径逃逸、软链接和未登记文件；单张 PNG 不超过 10MiB。查看截图和日志不触发后续执行。
- 当前没有独立多浏览器实时画面和人工 Browser 接管协议；后续多 Session CDP 预览需独立订阅身份、限速、停流、控制权 Lease 和故障隔离，不能以静态图片模拟直播。
- 任务删除须在相关执行/进程全部退出后确认；清理目标任务业务记录和无效草稿，保留其他任务、项目源码、磁盘执行历史以及已发生用量统计。
- 用量取自已持久化 SDK entry，以 sessionId + entryId 去重，失败/取消也结算，恢复幂等补齐。按日期/项目/任务/配置/模型归因，缺失明确标记，费用不是供应商账单。
- 原 v5→v6 数据迁移与既有 session/JSONL/截图路径兼容条款沿 [历史迁移设计](workspace-refactor.md#存储与恢复) 及 [数据字典](data-dictionary.md) 继续有效；后续多实例升级须再设计迁移版本。

## 验证与边界

覆盖相同 Definition 多卡片显示、任务与 Session 隔离、旧数据/请求恢复、暂停/取消、审批错误、创建发送未知结果、截图归属与删除，及 1500×960 / 1024×720 真 Electron 窗口。具体门槛见 [REQ-003～028](requirements.md)、[测试规范](standards/testing.md)；证据只记录在 [validation](validation.md)，当前完成只记录在 [todo](../tasks/todo.md)。
