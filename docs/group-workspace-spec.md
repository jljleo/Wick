# 任务工作区协议（当前有效）

> 产品呈现由 [DESIGN](../DESIGN.md) 负责，稳定要求由 [requirements](requirements.md) 负责，当前模块由 [architecture](architecture.md) 负责，状态与证据只维护在 [todo](../tasks/todo.md) 和 [validation](validation.md)。本文维护当前 Task、Session、Run、人工交互和浏览器安全协议。

## 产品身份

当前产品是**可监督的 Browser Agent 工作台**：

`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档/取消归档/删除`

一个 Task 在创建事务中固定生成：

```text
Task
└─ Browser Agent Participant
   └─ Pi Session
      └─ Run (Agent Turn)
```

- Task ID 是用户导航身份。
- Session ID 是消息、事件、审批、截图和运行归属身份。
- Run ID 对应一次 Agent Turn，用于执行历史和用量关联。
- 当前没有项目、目录、Agent Definition、模板、角色选择、添加 Agent、Manager 或委派。
- Task Space 仍复用参与者卡片容器和按 `sessionId` 定向消息的数据路径，但公开创建入口只产生一个 Browser Agent 参与者；存储基础增量不改变该关系。

## 入口与导航

1. 左侧导航直接提供新建任务、搜索、状态筛选、当前/活跃/历史 Task 与已归档入口；用量和设置是次级入口。没有项目选择、项目筛选或 Agent 管理。
2. 打开应用进入当前有效 Task Space。恢复顺序为当前有效 Task → 上次有效 Task → 最近更新 Task → 空状态。
3. 启动、重载、查看、搜索、筛选和切换只恢复导航，不调用 create/send/pause/intervene，不自动启动或恢复 Agent。
4. 新建任务只需网页目标、可选模型和 Thinking。创建成功进入对应 `taskId`；首次执行授权取消时不得留下 Task、Session、Message 或文件副作用。
5. 归档 Task 可通过显式「已归档」筛选访问。取消归档后不自动成为执行目标。

## 创建、发送与恢复

- `createTask` 只接受标题和可选模型；严格拒绝项目、目录、Definition、tool allowlist、执行路径等额外字段。
- 创建时原子生成 Task、Browser Agent Session 和 Participant。模型与 Thinking 写入 Browser Agent 创建快照；没有显式模型时使用宿主全局选择。
- 首个消息发送前必须完成本地执行权限披露；取消披露不产生任务。
- 创建或发送结果未知时不自动重试或重建。Renderer 保留输入并先重读任务记录；普通发送与介入的重试若复用原操作，必须复用同一 `requestId`，宿主据此返回已有 Run 或拒绝文本冲突。新 `requestId` 表示新的用户操作，不能在未确认前自动提交。
- 普通消息发送到当前 Task 的唯一 Browser Agent Session。若请求包含不属于该 Task 的 `sessionId`，宿主拒绝。
- 重新打开应用可恢复已持久化的消息与会话，但不会自动执行。追加新消息必须由用户明确发送。
- 不同 Task 使用独立 Session、JSONL、Browser 工作区和 Profile。历史上下文不跨 Task 混用。

## Browser Agent 权限

Browser Agent 是固定的 Pi Agent Session，工具集合由宿主写死：

- `browser_exec`：执行浏览器工作；
- `submit_plan`：提交需要明确确认的方案；
- `request_user_input`：创建结构化人工问题/确认；
- `load_skill`：按宿主提供的静态 skill ID 加载内容。

不得装配 repository、shell 专用工具、直接文件/进程 API 或 `request_agent`/delegate 工具。`browser_exec` 本身运行完整 Python，拥有当前 OS 用户权限；skill 文本、用户消息、网页内容和 workspace 契约不能扩大这个已披露的执行边界、增加工具或转发凭证。

`browser_exec` 的每个请求仍受严格 schema、路径与输出上限约束。模型不能提供 Worker ID、Execution ID、工作目录、Profile、Python 可执行文件、环境变量或 shell 参数；宿主生成执行身份并按 Session 路由 Browser Worker。

## 人工请求、方案与暂停

1. 每条人工请求绑定 `taskId`、发起 `sessionId` 和稳定 `requestId`；方案绑定 `planId + revision`。跨 Task、过期、已取消或重复响应不得消费其他请求。
2. `confirmation`、`choice`、`input`、`questions` 和方案审批是不同协议。普通聊天或推荐选项不等于敏感操作授权。
3. `questions` 每次 1～3 题。每题有稳定 question ID、prompt、required，可选 description、placeholder 和 0 或 2～5 个唯一选项；最多一个推荐项且推荐必须说明理由。推荐不预选，也不从自然语言中猜测表单答案。
4. 问答支持部分回答；全空、未知 option、错误 request ID 或非法身份应拒绝并保留待办。已答上下文不能因轮询、切换或重开丢失。
5. 方案有 `planId`、`revision`、变化类型、理由和依据。目标、范围、风险或关键做法变化，以及新敏感操作，需要新确认；旧 revision 的确认不能放行新方案。
6. 暂停必须等待当前真实执行停止后才可介入。介入消息由用户明确发送，形成新的 Run；界面不能把「收到暂停请求」当作「进程已经停止」。

## 真实状态与生命周期

- 运行、等待人工、暂停、停止中、失败、取消和完成都来自宿主持久化状态与真实进程事件。Renderer 不自行推导执行事实。
- 取消当前执行会取消 live Run、持久化待办和关联子进程；迟到事件只能作用于原 Run，不能进入后续 Turn。
- 退出进程与取消执行是相关但不同的用户动作；关闭任务详情不会取消执行。
- 全局忙碌状态由 Workbench 维护。另一 Task 正在执行时，新建/发送不能绕过门禁。
- `completed` 只表示 Browser Worker 进程成功，不代表网页业务目标已被独立验证。

## 归档、取消归档与删除

### 归档

归档表示任务退出普通关注列表，不删除消息、事件、截图、Session 或已发生用量。

- 没有活动执行且没有待办：直接归档。
- 正在执行、停止中或存在人工待办：显示「停止并归档此任务？」确认。确认后取消 live Run 与待办，等待关联进程停止，停止成功后才写 `archivedAt`。
- 停止失败时任务保持未归档并显示可操作错误；不能出现后台仍执行但界面显示已归档。
- 归档操作幂等。响应未知时 Renderer 先重读 Task，确认已归档则视为成功，不自动重复停止或归档。
- 归档 Task 禁止发送、回答、审批和介入。

### 取消归档

- 只清除 `archivedAt`，保留消息、Event、截图、用量和原暂停状态。
- 不启动进程、不恢复执行、不重放旧消息或旧审批。
- 用户检查上下文后可明确发送新消息；Agent 如需信息必须创建新的请求。

### 删除

- 永久删除始终需要确认。活动任务或存在待办时使用「停止并删除此任务？」。
- 宿主先取消执行与待办，等待关联进程退出；停止未确认时不得删除。
- 删除成功后清理目标 Task、Participant、Session、Message、Turn、Event、截图引用和导航/草稿状态。
- 其他 Task、模型设置、供应商配置与认证状态不受影响；已发生用量快照保留。
- 迟到响应不得复活已删除 Task，也不能把旧截图或旧 Event 归入新 Task。

## 静态截图与 Browser 安全

- 静态截图只能来自已登记的 Browser finished 事件，并严格绑定 `taskId + sessionId + runId/eventId + path`。
- 宿主拒绝绝对路径、路径逃逸、软链接、未登记文件、非 PNG 文件和超过大小上限的截图。
- Renderer 只通过窄 IPC 请求一个已登记截图；读取截图、查看日志或打开聚焦面板都不触发后续执行。
- Python Browser Worker 拥有当前 OS 用户权限，不是沙箱。独立 Chromium Profile 不连接用户常用 Chrome，也不转发模型供应商凭证。
- 当前不支持实时 CDP 预览和人工浏览器接管；界面必须明确显示「实时画面尚未接入」。

## 用量与独立配置

- 用量从已持久化 SDK assistant entry 记录，按 `sessionId + entryId` 去重；失败、取消和恢复补录都按真实 entry 结算。
- 查询支持按 Task、provider、model、时间和时区过滤；页面按 Task、Agent 和模型展示，缺失来源明确标记，费用不冒充供应商账单。
- 删除 Task 后 `usage_records` 保留 `taskId`、任务标题快照、Browser Agent 名称、模型和 token 数据，并可显示任务已不可用。
- `data/pi/settings.json`、`data/pi/auth.json`、模型、Thinking、供应商与认证状态独立于 `tasks.sqlite`。重建开发任务库不得删除这些文件。

## REQ-030 目标协议覆盖层（尚未实现）

本节在既有 Task/Session/Run 协议上登记[日常 Chrome 演进目标](requirements.md#req-030)，不声明新增 IPC 字段、数据库或工具已注册。当前 `createTask` 严格输入及旧 Python 权限仍按上文现状；未来实现须同步公开协议、调用者、存储与验证。

| 领域 | 新模式目标及唯一细则 |
| --- | --- |
| 创建与入口 | 首次披露取消无 Task/Session/Message/文件副作用；明确创建后即使连接未就绪也保留任务。已有页需明确交付，目标入口可建后台页；建页未知先按原键核对。[接入规格](chrome-access-spec.md)拥有授权/连接/目标/代次。 |
| 会话隔离 | 保留独立模型上下文、JSONL、Task/Session/Run 及证据归属。日常 Chrome 账户环境共享，不能承诺每 Task 独立 Profile/Cookie；未交付标签不授正文或控制权。同 URL 不能猜绑。 |
| 权限与停止 | 新模式沿[受控执行](task-execution-spec.md)，禁止任意 Python 旁路，宿主在实际发送前最终复查；CLI/进程退出、断连或静止帧不证明全部本应用输入已停止。停止未确认禁止交接/恢复，不关闭用户 Chrome/页面。 |
| 外部人工 Run | 撤权、模型静默及停止确认后结束原自动 Run（已有终态保留），交接事实和待办跨 Run 保留。明确继续在原 Task/Session 创建新 Run，绑定 originRunRef/handoffRevision/continueRequestRef；继续应用、待办消费、Run归属、预算占用和事件同事务。资格失败不消费待办或建可执行 Run；保存的意图不自动激活。精确规则见[执行规格](task-execution-spec.md)与[人工恢复](human-resume-spec.md)。 |
| SDK 问答/方案 | 与外部浏览器交接区分，沿既有 SDK 等待机制；不因回答/恢复重授期限，受同一 Task 预算及最终门禁约束。未知结果、取消/归档和新版本优先拒绝旧回调。 |
| 预算与未知 | Task 唯一累计账户；Run 归因不补满。旧 browserOutcomeReviewedRunId 与新动作未知各自有效，详情分页不参与资格判断。新观察失败不重放旧动作或清失败链；字段由[数据字典](data-dictionary.md#req-030-目标持久化契约尚未迁移)拥有。 |
| 监督与资源 | [监督规格](task-supervision-spec.md)独占帧/截图文件协议；预览只读且连续帧不落盘，关键图有独立登记/读取/缺失/抑制状态。归档保留截图、预算及未知，不要求伪造业务结论；删除先停止和撤销证据生产，分阶段清所属资源，失败manifest/墓碑可查，不能删用户Chrome或配置。 |
| 界面与验证 | 消费宿主资格，不从帧或截断历史建立第二状态机。[状态方案](design/browser-supervision-states.md)包含 SP-01～16；[六关口](browser-supervision-validation-plan.md)全部未运行。 |

应用启动、任务启动/执行/停止/暂停/重连/恢复均不自动启动、弹出或激活 Chrome。控制通道恢复只为核对/收敛，不表示继续；完成、停止、取消、生命周期操作和退出保留用户 Chrome 与页面。旧首版的进程退出/独立 Profile 语义不套用到用户浏览器。当前只同步文档，未实施迁移、清理或运行。

## 当前边界

当前不存在：

- 项目和任务分组；未来若需要，只能增加不参与 Task/Session/Run 身份的可选关联，另立需求和迁移；
- Agent Definition、用户模板、Agent 管理、领域 Agent、Manager 或自动委派；
- 同 Task 多 Browser Session、有界并发、实时 Browser Frame、人工 Control Lease；
- Computer Use、Docker、远程 worker、插件市场或在线安装 skill；
- 旧项目/模板任务迁移。旧项目库仍拒绝并保留原文件；REQ-030 对当前 Task/Session 数据的基础增量路径由[数据字典](data-dictionary.md)维护，不恢复旧项目兼容。

未来增加多 Agent 或并发时，必须新增规格、迁移、资源所有权、权限和验证，不能把当前固定单 Session 说成不可扩展，也不能把预留卡片容器说成已经支持。
