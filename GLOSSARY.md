# CodeLead 领域词汇

当前产品是**可监督的 Browser Agent 工作台**。方向见 [PRODUCT](PRODUCT.md)，稳定要求见 [REQ-029](docs/requirements.md#req-029)，身份与协议见 [任务工作区规格](docs/group-workspace-spec.md)，当前实施与证据见 [计划](tasks/plan.md)、[状态](tasks/todo.md) 和 [验证记录](docs/validation.md)。

| 术语 | 当前定义 |
| --- | --- |
| 任务 / Task | 用户持续拥有的一项网页工作。Task 是导航、搜索、归档和删除的主身份；不包含项目、目录或 Agent 模板。重试、取消、继续不换 Task。 |
| Browser Agent | 宿主代码中固定配置的 Pi Agent 角色，负责理解任务、调用浏览器与人工交互工具。用户不能创建、编辑、选择或添加 Agent。 |
| 任务参与者 / Task Participant | Task 与其唯一 Browser Agent Session 的关系。参与者保存创建时的名称、指令、模型、工具和 skill 快照，用于历史和用量解释。 |
| Session / sessionId | Browser Agent 的实际 Pi 上下文与运行身份，承载消息、Turn、事件、审批和截图归属。当前一个 Task 固定拥有一个 Session。 |
| Run / runId | 一次实际 Agent 执行，对应当前 `agent_turns` 中的一轮执行；用于停止、历史、事件和用量关联。 |
| Task Space | 按 `taskId` 组织的监督界面，包含 Browser Agent 卡片、任务对话、待办、成果、草稿和输入区。卡片容器保留 Session 身份，但首版只显示一个 Browser Agent。 |
| 模型 | Task 创建时写入 Browser Agent 快照的供应商模型。创建时没有显式选择则使用全局默认；后续修改全局默认不改变已有 Task。 |
| Thinking | Browser Agent 每次创建或运行使用的思考等级；由设置提供可选值，并写入 Task/浏览器 Agent 配置快照。 |
| 浏览器工具 / browser_exec | 模型提交完整 Python、由宿主生成 Execution ID 并路由到 Browser Worker 的唯一浏览器执行工具。它拥有当前 OS 用户权限，不是沙箱。 |
| 方案工具 / submit_plan | Browser Agent 提交需要用户确认的目标、范围、风险或关键做法的结构化工具。方案修订后旧确认不能放行新方案。 |
| 人工请求 / request_user_input | 绑定 Task、Session 和稳定 requestId 的结构化问题或确认。普通聊天、推荐项或 Agent 自述不能冒充人工授权。 |
| skill / load_skill | 宿主提供的静态操作知识，由模型按 ID 按需读取。skill 文本不能扩大工具、凭证或文件权限。 |
| 人工待办 | 已持久化、仍等待用户回答或确认的请求或方案。归档、删除和取消执行时必须一并失效，迟到响应不能复活。 |
| 执行 / Run | 一次 Browser Agent turn。`completed` 只表示执行进程成功，不代表网页目标已经独立验证。 |
| ExecutionId | Browser Worker 内一次代码执行的身份，用于定向取消、事件配对和迟到结果隔离。 |
| WorkerId | Browser Worker 的宿主路由身份，当前取 Session/AgentId；模型不能提供或覆盖。 |
| browser-worker | 执行 Browser Use Python 的本地 worker，返回有界 stdout/stderr、截图相对引用和明确 outcome。 |
| Browser 工作区 | 用户数据目录下由宿主创建的 `browser-tasks/<sessionId>` 资源目录；不是项目目录，也不是 Renderer 可指定路径。 |
| Browser Profile | Browser Worker 使用的独立 Chromium Profile，不连接用户常用 Chrome，也不转发模型供应商凭证。它不构成系统级隔离。 |
| Browser Session | 同一 Browser Worker/session 名称下持续存在的标签页、Cookie 和页面状态；Python 变量不跨调用保留。 |
| 暂停 / 停止 | 取消当前 Task 的 live Run、待办和关联进程，并等待真实停止确认。界面收到“正在停止”不等于进程已经退出。 |
| 取消执行 | 停止当前执行并让旧 Turn 的迟到事件失效；浏览器状态可以按后续安全策略复用。 |
| 退出进程 | 关闭 Browser Worker 与相关 Browser 资源；与仅取消一轮执行不同，删除活动 Task 前必须确认退出。 |
| 介入 | 执行真实停止后，由用户明确发送新消息形成新 Run。不能在进程仍运行时把输入当作安全暂停或控制权接管。 |
| 归档 / archivedAt | Task 退出普通关注列表但保留消息、Session、事件、截图和已发生用量。活动 Task 必须先停止成功再写归档时间。 |
| 取消归档 | 只清除 `archivedAt`，保留暂停状态和历史；不自动执行、不恢复旧进程、不重放旧消息或审批。 |
| 删除 | 永久删除 Task 及其本地 Session、消息、Turn、事件和截图引用。活动 Task 必须先停止并确认进程退出；用量快照保留。 |
| 静态截图 | Browser Worker 实际生成、带 Task/Session/Event/路径归属的 PNG 回看证据。查看截图不触发后续执行。 |
| 实时预览 / 人工接管 | 同一 Chromium 的只读实时画面与 Browser Control Lease。首版均未实现，不得由原型或静态截图冒充。 |
| 用量记录 / Usage Record | 来自已持久化 SDK entry，以 `sessionId + entryId` 去重，按 Task、Browser Agent、供应商和模型归因。费用不冒充供应商账单。 |
| 本地执行 | 完整 Python 在当前 OS 用户权限下运行；独立 Profile、最小环境和 Worker 目录不是文件、网络或进程沙箱。 |
| 完成 / 验证 | 进程 completed、Agent 汇报、自动测试、独立审阅和用户人工验收是不同事实。任何一项都不能单独证明所有网页目标完成。 |

## REQ-030 目标术语（未实现）

以下补充[日常 Chrome 正式目标](docs/requirements.md#req-030)，不把上表的现有 browser_exec/独立Profile语义改成虚构实现。

| 术语 | 目标含义 / 所有者 |
| --- | --- |
| 日常 Chrome 接入 | 只连用户手动运行并明确授权的实例；共享登录环境，不等于读取/控制全部标签。[接入规格](docs/chrome-access-spec.md)。 |
| 目标绑定 / 候选页 | 绑定是有授权/连接/绑定代次的任务目标；候选只供明确交付，不按URL猜绑或清旧停止门禁。 |
| 受控动作 | 宿主绑定真实身份、最终复查并发出的observe/navigate/click/fill/select/scroll/wait；不含任意Python/JS/CDP旁路。[执行规格](docs/task-execution-spec.md)。 |
| 停止确认 | 有证据证明全部本应用自动输入来源已收敛；不保证网站脚本/服务端事务/用户行为停止。与detach、CLI退出及业务结果分开。 |
| 业务未知 / 人工核对 | 派发、工具、业务核验、用户陈述分别保留；用户陈述只解决明确原请求，不冒充系统verified或停止证据。 |
| 业务观察 / 实时帧 / 关键截图 | 观察用于动作决策，消耗活动预算；实时帧只读、瞬态、不落盘；关键图是四节点有持久登记的本地证据。[监督规格](docs/task-supervision-spec.md)。 |
| 外部人工交接 / 明确继续 | 撤权/静默/停止确认后结束原自动Run，用户在真实Chrome处理；明确继续原Task/Session新Run，先新观察。SDK问答等待另沿既有机制。[人工恢复](docs/human-resume-spec.md)。 |
| 累计活动预算 / 前瞻基线 | Task唯一账户，确认/保守消耗与当前预占分列；继续不补满，追加不自动执行。旧历史无法重建保持unknown，一次明确前瞻基线不清旧门禁。 |
| 证据登记 / 清理墓碑 | 登记不保证文件仍存在；清理失败保留所属manifest/收据供显式重试，不复活Task或扩大删除范围。[数据字典](docs/data-dictionary.md#req-030-目标持久化契约尚未迁移)。 |

本项目当前没有项目、任务分组、Agent Definition、用户模板、Manager、领域 Agent、自动委派、多 Agent 并发或 Computer Use。未来若增加，必须先有真实用例、规格、迁移、权限与验收，不能从历史原型、卡片容器或占位入口推定已实现。
