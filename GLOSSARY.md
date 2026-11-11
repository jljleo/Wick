# GoalLead领域词汇

产品方向见[PRODUCT](PRODUCT.md)与[统一任务空间计划](docs/unified-task-space-plan.md)，历史底层技术边界见[整体方案](docs/workspace-refactor.md)。以下是重构采用的领域约定，实际完成状态见[README](README.md)。

| 术语 | 定义 |
| --- | --- |
| 任务 / Task | 用户持续拥有的一项工作，属于一个项目；承载要求、对话、参与者、运行、待办与成果。重试、取消、继续不换任务。新任务ID不等同于可复用配置或参与会话ID。统一使用“任务”，避免以“目标”指代同一概念。 |
| Agent | 理解意图、决定下一步并调用已授权工具的模型执行者；不是Browser Use CLI或Chromium。 |
| Agent配置 / AgentDefinition | 跨任务复用的名称、角色、职责、模型、固定工具与skills绑定；不是任务历史。编辑只影响以后新建的参与会话。 |
| Agent 实例 / AgentInstance（目标） | 一次 Task 执行中的独立参与者身份，可由同一个 Definition 创建多个实例；与 Pi Session、Browser Session 分开。当前代码仍通过 TaskParticipant.sessionId 标识参与者，正式多实例需后续存储升级。 |
| Browser Agent | 拥有浏览器工具的 Pi Agent 实例；Agent 决策与 Browser Worker/Chromium 执行解耦。不是另一个必需的 LLM Runtime。 |
| Browser Session（目标） | 一个独立受控的 Chromium/Profile/Tab 环境，未来有单独身份、owner、lease；不等于 Task 或 Agent Definition。 |
| Task Space | 按 taskId 组织同 Task 多 Agent 卡片、对话、待办、成果的统一操作空间；不是新数据任务类型。 |
| 新任务默认模型 | 设置页维护、供之后新建任务的初始通用Agent继承的模型与思考等级；新建任务时为本次任务改选模型不回写该默认值。 |
| 本次任务模型 | 创建任务时为初始通用Agent确定的模型与思考等级；不同任务可采用不同模型，既有任务不随后续全局默认值变化。 |
| 通用Agent | 默认执行与沟通者；简单任务直接完成，不强制先调用Manager。 |
| Manager | 按需协调的Agent角色，主要组织交接；默认不装配browser_exec，不是固定组织层级。 |
| 领域Agent | 有明确专业职责的可复用配置，如Research、Review；只在职责、审阅或上下文隔离有收益时参与。 |
| 任务参与者 / TaskParticipant | taskId、definitionId、sessionId与加入时配置快照的关系。同任务继续其会话，不同任务建立不同会话。 |
| 参与会话 / sessionId | 当前任务中某一参与者的实际模型上下文与运行身份；重构沿用agents行、SDK JSONL和驻留生命周期。旧AgentId保留为旧参与会话ID。 |
| 任务群聊 | 只属于一项任务的沟通入口，显示带来源的关键交接、结论与人工请求。普通消息默认通用参与者；定向目标必须属于该任务，不广播到其他任务。 |
| 任务卡片 | 一项任务的真实状态与结果摘要，不对应一条消息、一次模型调用或一个进程。 |
| 人工待办 | 绑定任务、发起会话及RequestId或PlanId/revision的结构化请求；普通聊天不能冒充真实等待或授权确认。 |
| 方案 / Plan | 随最新事实修订的当前做法；关键目标、范围、风险与做法变化须明确确认，旧版本不能放行新动作。 |
| skills | 宿主管理有限目录中的操作知识，按ID绑定并按需读取；不自行授予工具、安装脚本或宿主权限。 |
| 串行委派 | 父参与会话等待子会话完成后恢复，任务内不同时运行多个模型；全部等待人工时让出全局实际任务名额。 |
| 用量记录 / UsageRecord | 来自真实持久化SDK entry，以sessionId+entryId去重并归因任务/项目/配置/模型的消耗记录；不是供应商账单，任务删除后仍保留统计。 |
| Worker | 执行资源的运行单元，拥有身份、执行状态与工作目录；与可复用Agent配置分离。 |
| browser-worker | 执行Browser Use工作的worker，接收Python，返回有界输出、截图引用和明确outcome。 |
| WorkerId | worker执行、取消和关闭的稳定路由身份；现有browser-worker沿用参与会话的旧AgentId，不能用配置ID跨任务共享。 |
| ExecutionId | worker内一次执行身份，用于定向取消及迟到结果隔离。 |
| 执行 | worker内一次代码运行；每个worker最多一个活动执行，全应用本轮最多一个实际执行任务。 |
| 暂停 / 取消 | 停止任务当前活动链，尽量保留浏览器会话；实际停止后才允许介入，不代表回滚已发生动作。 |
| 关闭 / 退出 | 回收任务参与会话及其worker资源；不等于取消一次执行。删除任务前须全部退出确认。 |
| 浏览器会话 | 同一worker/session下持续的标签页、Cookie和页面状态；不保留跨调用的Python变量。 |
| 工作目录 | worker保存截图、Profile与产物的独立目录；与产品中的任务工作区界面分开。 |
| Browser Use CLI | 浏览器控制执行器；Pi负责推理，不再引入第二套Browser Use Agent。 |
| 本地执行 | 完整Python在当前OS用户权限下运行，不是文件、网络或系统调用沙箱。 |
| 静态截图 / 实时预览 | 前者是带事件身份和时间的回看证据；后者是同一Chromium的瞬态只读画面，仍属后续Task12–15。 |
| 完成 / 验证 | 进程completed、Agent汇报、独立验证与用户人工验收是不同事实；退出码或自述不能单独证明网页目标完成。 |
