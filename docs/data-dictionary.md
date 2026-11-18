# CodeLead 数据字典

2026-11-17 更新，对应**当前源码 SQLite schema v9（R30-F1 基础验收已完成）**；未迁移真实任务库。本文件描述实际表、列、持久化 JSON、所有权与删除/保留规则；实现契约以 `src/agent-contract.ts`、`src/workspace-contract.ts`、`src/browser-contract.ts`、`src/domain.ts`、`src/usage-contract.ts`、`src/agent-store.ts`、`src/workspace-store.ts`、`src/browser-execution-store.ts` 为准。

当前产品是无项目、单一内置 Browser Agent 的任务工作台。schema v9 保留原 v8 Task/Session 表，不包含 `projects`、`agent_definitions`、`project_id`、旧 Manager、委派或项目分组表。迁移历史从 Git 与 [validation](validation.md) 追溯，不用旧 schema 冒充当前状态。

## 数据库位置与版本

- 默认路径：Electron `userData/data/tasks.sqlite`。
- 隔离运行：`$GOALLEAD_USER_DATA_DIR/data/tasks.sqlite`。
- 当前源码注册 `PRAGMA user_version=9`；R30-F1 已通过临时合成库基础验收，不表示真实任务库已迁移。
- 空库在一个 `BEGIN IMMEDIATE` 事务中创建原 Task/Session schema，再走与 v8 相同的新增结构入口，成功后才推进版本。
- 现存非空库先只读预检；支持结构完整的 v8 增量升级与 v9 重开，写锁内再检查版本/结构。旧项目库、非空 v0、未知未来版本、损坏或缺失注册结构均拒绝；不静默补表或重建。DDL 失败回滚，保留旧数据。预检同时检查 SQLite 完整性与外键。
- 迁移只建立结构，不初始化预算、计时、恢复执行、连接浏览器或生成/解锁密钥。现有数据/文件与独立配置保持所属；首版开发假数据说明不构成当前删库或重建授权。

## 对象关系

```text
workspace_tasks
└─ task_participants ── agents
                         ├─ agent_messages
                         ├─ agent_turns
                         └─ agent_events

usage_records
  # 保存 Task/Session/Run 文本快照；无外键，删除 Task 后继续保留
```

业务 ID 使用 UUID。`agent_events.id` 是 SQLite 自增整数。所有业务 JSON 在写入和读取时都经过严格 Zod schema 校验；跨 Task/Session/Run 关系由应用层和 SQLite 外键共同校验。

## 表

| 表 | 业务含义 | 所有权 | 删除/保留 |
| --- | --- | --- | --- |
| `workspace_tasks` | 用户可见 Task 身份与生命周期 | Workspace | 永久删除 Task 时删行；归档只改 JSON 中 `archivedAt` |
| `task_participants` | Task 与固定 Browser Agent Session 的关系和创建快照 | Workspace | 随 Task 或 Agent 级联删除 |
| `agents` | Browser Agent Session 的运行状态与 Pi 会话位置 | Agent | 删除 Task 时随 Participant 业务清理；活动 Turn 未结束时拒绝 |
| `agent_messages` | 用户、Agent 与系统消息 | Agent | 随 Agent 级联删除 |
| `agent_turns` | 每次 Agent Run/Turn 的状态和结果 | Agent | 随 Agent 级联删除；`running` 时阻止 Agent 删除 |
| `agent_events` | 工具、状态、方案、人工请求、截图和用量事件 | Agent | 随 Agent 级联删除 |
| `usage_records` | 已发生模型用量的不可变快照 | Workspace/Usage | Task 删除后保留 |
| `browser_execution_controls` | 当前执行身份、控制代次和未确认停止基础 | Browser execution | 归档保留，随所属 Participant 级联；不含可信停止收据 |
| `browser_task_bindings` | 当前任务的非秘密连接/目标绑定 | Browser execution | 归档保留，随所属 Participant 级联 |
| `browser_target_requests` | 稳定创建/交付目标请求及结果 | Browser execution | 归档保留，随所属 Participant 级联 |
| `browser_action_requests` | 尚未派发的动作意图与脱敏去重记录 | Browser execution | 归档保留，随所属 Participant 级联 |
| `task_execution_budgets` | 每 Task 唯一的有限许可账户基础 | Browser execution | 归档保留，随所属 Participant 级联；本身不授权删除 |
| `task_budget_operations` | 初始化/单片预占/保守结算固定回执 | Browser execution | 与所属账户按 Task 保留，随 Participant 级联 |

### `workspace_tasks`

```sql
CREATE TABLE workspace_tasks(
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
```

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT 主键 | Task UUID；导航、IPC 和视图查询身份 |
| `data` | TEXT NOT NULL | `taskRecordSchema` 严格 JSON |

`data`：

- `id`：与 `workspace_tasks.id` 相同。
- `title`：任务标题，去除首尾空白后 1～160 字符。
- `primarySessionId`：唯一主 Browser Agent Session UUID。
- `paused`：用户暂停状态；取消归档不会自动清除。
- `archivedAt`：ISO 时间或 `null`；非空表示任务位于已归档列表。
- `browserOutcomeReviewedRunId`：最近一次由用户核对过“浏览器动作结果未知”的失败 Run UUID，或 `null`。它只记录核对凭据，不改变 Run 状态；新任务写入 `null`，旧记录解析时默认 `null`。发送新消息前，宿主以最新 Run 的完整浏览器事件判断结果是否未知；若事件包含已完成的 `browser` 执行，或存在没有对应 `finished` 的 `started`，且该字段不等于当前 Run，则拒绝发送。
- `createdAt` / `updatedAt`：ISO 时间。

没有 `projectId`、目录、Agent Definition 或模板字段。

### `task_participants`

```sql
CREATE TABLE task_participants(
  task_id TEXT NOT NULL,
  session_id TEXT UNIQUE NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY(task_id, session_id),
  FOREIGN KEY(task_id) REFERENCES workspace_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY(session_id) REFERENCES agents(id) ON DELETE CASCADE
);
```

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `task_id` | TEXT NOT NULL，复合主键、FK | 所属 Task |
| `session_id` | TEXT UNIQUE NOT NULL，复合主键、FK | Browser Agent Session；一个 Session 只能属于一个 Task |
| `data` | TEXT NOT NULL | `taskParticipantSchema` 严格 JSON |

`data`：

- `taskId`、`sessionId`：与列身份一致。
- `agent.name`：当前固定为 `Browser Agent`。
- `agent.instructions`：固定内置指令。
- `agent.model`：创建时 `provider`、`model`、`thinkingLevel` 快照。
- `agent.toolIds`：固定 `browser_exec`、`submit_plan`、`request_user_input`、`load_skill`。
- `agent.skillIds`：固定 `browser-use`、`research`、`review`、`planning`。

索引：`task_participants_task(task_id)`。

### `agents`

```sql
CREATE TABLE agents(
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
```

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT 主键 | Pi Session/Agent UUID；创建 Task 时生成 |
| `data` | TEXT NOT NULL | `agentRecordSchema` 严格 JSON |

`data`：

- `id`：Session UUID。
- `title`：创建时任务标题。
- `instructions`：固定 Browser Agent 指令快照。
- `model`：`provider`、`model`、`thinkingLevel`。
- `status`：`exited | starting | idle | running | stopping | failed | interrupted`。
- `generation`、`pid`：进程恢复代次与活动 PID；无进程为 `null`。
- `sessionFile`：Pi JSONL 会话文件路径或 `null`。
- `lastRunId`：最近 Run UUID 或 `null`。
- `action`、`error`：可显示动作与有界错误。
- `exitReason`：`manual | idle | shutdown | crash | null`。
- `createdAt`、`updatedAt`：ISO 时间。

该表不保存项目、Definition、角色或委派目标。

### `agent_messages`

```sql
CREATE TABLE agent_messages(
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE
);
```

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT 主键 | Message UUID |
| `agent_id` | TEXT NOT NULL，FK | 所属 Session |
| `data` | TEXT NOT NULL | `agentMessageSchema` JSON |

`data`：

- `id`、`role`（`user | assistant | system`）、`text`、`at`。
- `senderAgentId`：发送 Agent UUID 或 `null`。
- `runId`：关联 Run UUID 或 `null`。

索引：`agent_messages_agent(agent_id)`。视图最多读取最近 500 条。`TaskDetail.messageCursor` 是同一 Task 全部参与 Session 的 `MAX(agent_messages.rowid)`，即使旧消息已被 500 条详情窗口截断，发送事务仍可用它判断哪些 user Message 是发送后新增的。

### `agent_turns`

```sql
CREATE TABLE agent_turns(
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE
);
```

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT 主键 | Run/Turn UUID |
| `agent_id` | TEXT NOT NULL，FK | 所属 Session |
| `data` | TEXT NOT NULL | `agentTurnSchema` JSON |

`data`：

- `id`、`agentId`、`senderAgentId`。
- `requestId`：可选的发送/介入操作 UUID。数据库与内部 Workbench 路径允许省略以兼容内部调用；Electron 公开的 `tasks:send`、`tasks:intervene`、`tasks:submission` 均要求 UUID。相同 Session、相同 `requestId` 且文本一致时返回已有 Run；同一 `requestId` 用于不同文本时拒绝。它只用于操作幂等，Run 的主身份仍是 `id`。介入文本在持久化前按统一 `browserInterventionPrompt` 规则包装，提交核对使用相同规则。
- `status`：`running | succeeded | failed | cancelled | interrupted`。
- `text`：用户/介入输入，最多 20,000 字符。
- `result`、`error`：有界结果或错误。
- `startedAt`、`finishedAt`。

索引：`agent_turns_agent(agent_id)`。`requestId` 通过严格 JSON 校验和 `agent_id + json_extract(data,'$.requestId')` 查询去重，不单独作为数据库主键。提交确认直接按 `requestId` 查询 Turn/Message，不依赖详情视图最近 500 条的历史窗口。单 Session 有 `running/stopping` 状态时禁止开始另一 Turn。

### `agent_events`

```sql
CREATE TABLE agent_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  run_id TEXT,
  at TEXT NOT NULL,
  data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE
);
```

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | INTEGER 自增主键 | 事件顺序与截图 IPC 身份 |
| `agent_id` | TEXT NOT NULL，FK | 所属 Session |
| `run_id` | TEXT 可空 | 可选 Run UUID；写入时若存在则校验属于该 Session |
| `at` | TEXT NOT NULL | 服务器写入时间 |
| `data` | TEXT NOT NULL | `eventSchema` JSON |

`data`：

- `kind`：`status | message | command | change | error`。
- `text`：有界人类可读文本。
- `exitCode`：命令/浏览器退出码或 `null`。
- `browser?`：`executionId`、`workerId`、`session`、`phase`、`outcome`、`screenshots`、`truncated`。截图是最多 4 个工作区相对引用。
- `plan?`：`planId`、`revision`、`change`、`summary`、`details`、`reason`、`basis`、`phase`。
- `interaction?`：`requestId`、`phase`、结构化 request、answer 与 reason。
- `usage?` / `usageHistorical?`：模型用量条目或历史补录标记。

索引：`agent_events_agent(agent_id, id)`。待办与历史读取最多 500 条。

### `usage_records`

```sql
CREATE TABLE usage_records(
  session_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  task_title TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  run_id TEXT,
  at TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY(session_id, entry_id)
);
```

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `session_id` + `entry_id` | TEXT 复合主键 | 幂等去重身份 |
| `task_id` | TEXT NOT NULL | Task UUID 快照 |
| `task_title` | TEXT NOT NULL | 写入时任务标题快照 |
| `agent_name` | TEXT NOT NULL | 当前通常为 `Browser Agent` |
| `run_id` | TEXT 可空 | 对应 Run；历史恢复补录可为 `null` |
| `at` | TEXT NOT NULL | 用量条目 ISO 时间 |
| `provider` / `model` | TEXT NOT NULL | 供应商与模型 |
| `data` | TEXT NOT NULL | `usageEntrySchema` JSON |

`data`：`entryId`、`timestamp`、`provider`、`model`、`input`、`output`、`cacheRead`、`cacheWrite`、`totalTokens`。

索引：`usage_records_task(task_id)`、`usage_records_time(at)`。此表没有外键；Task 删除后保留快照，查询通过 LEFT JOIN 标记 `available=false`。费用字段不冒充供应商账单。

## 发送确认与 Renderer 持久事务

`tasks:submission` 按 Task、Session、`requestId`、发送者、文本和 user Message 身份返回三种结果：

- `applied`：目标 Session 存在同 `requestId` Turn，发送者为用户，文本一致，且关联 user Message 是新消息。
- `not-applied`：没有目标 Turn，也没有同文本的未见 user Message。
- `ambiguous`：身份或文本不一致、user Message 缺失、消息已在发送前基线中，或存在同文本新消息但没有目标 `requestId`。

Renderer 通过 `SEND_TRANSACTIONS_KEY` 保存尚未确认的发送事务，恢复时同时恢复原稿。该 JSON 是按 `draftKey` 索引的对象：

| 字段 | 含义 |
| --- | --- |
| `kind` | `message` / `intervention` |
| `requestId` | 本次发送的 UUID；重试沿用原标识 |
| `taskId`、`sessionId` | 目标 Task 与 Session |
| `draftKey` | 普通消息通常为 `taskId/sessionId`，介入为 `taskId/intervene` |
| `text` | 实际发送文本；介入不保存包装后的宿主提示词 |
| `originalDraft` | 用户完整原稿，用于恢复 |
| `messageBaseline` | 发送前 fresh `TaskDetail.messageCursor`；只有 `rowid` 大于基线的同文本 user Message 才能作为本次发送的新证据 |
| `phase` | `sending` / `uncertain` / `not-applied` |
| `error` | 恢复后展示的核对提示 |

状态规则：

- 恢复事务逐条使用严格 schema：request/task/session 必须是 UUID，`messageBaseline` 必须是非负整数，普通消息与介入的 `draftKey` 必须分别匹配目标 Task/Session 或 `taskId/intervene`，并拒绝额外字段。顶层必须是按 `draftKey` 索引的对象；顶层非对象或单条无效数据都从本地存储删除，合法条目及其原稿继续恢复。
- 先持久化事务，成功后才调用发送 IPC；本地保存失败时不发送，并保留原稿。
- `sending`、`uncertain` 禁止自动重发。发送 API 无论 resolve 还是 throw，都以 `tasks:submission` 的精确证据结算。
- 只有 `applied` 才清除事务；原稿仅在文本与 renderer revision 均未变化时清除，避免迟到响应覆盖核对期间的新输入。
- 发送调用已失败或用户主动核对得到 `not-applied` 时，普通消息可解除旧事务并保留原稿供再次发送；介入保留 `not-applied` 状态，并用原 `requestId` 重试。
- `ambiguous`、核对失败或未知结果继续锁定事务。事务更新/清除无法持久化时保留内存锁。
- Task 删除成功但本地草稿/事务清理失败时，只提示本地清理问题，不把已成功删除误报为失败。
- 顶层持久 JSON 损坏时丢弃恢复事务；单条结构不符时忽略该无效条目。旧 `owner` 字段已删除，不参与恢复、身份判定或发送。

## 删除与保留

永久删除 Task 的宿主流程：

1. 取消 live Run 与持久化待办；
2. 取消 Browser Worker 并等待关联进程退出；
3. 停止未确认时保留 Task 和诊断错误；
4. 停止确认后删除 `workspace_tasks`、`task_participants`、`agents` 及其 Message/Turn/Event；
5. `usage_records` 保留；
6. Renderer 清理该 Task 草稿与失效导航，迟到响应不得复活该 Task。

归档不是删除：只设置 `archivedAt`，保留所有消息、Event、截图引用、Session 和用量。取消归档只清除时间。归档活动 Task 时，必须先取消执行/待办并确认进程停止。

## 数据库外资源

以下文件/目录不是任务表的一部分，独立管理：

- `data/pi/settings.json`：全局模型、Thinking、超时与 Turn 上限等运行设置。
- `data/pi/auth.json`：供应商认证信息。
- `data/sessions/<sessionId>/`：Pi JSONL 会话记录。
- `data/browser-tasks/<sessionId>/`：Browser Use 工作区、独立 Profile 与 `evidence/<executionId>/...` 截图。
- `logs/main.log`、`logs/pi-worker.log`：运行日志。

重建或删除 `tasks.sqlite` 不得删除模型设置、认证、供应商配置或用户正常 Profile。Browser Worker 的 Python 拥有当前 OS 用户权限，目录权限与独立 Profile 不等于系统级沙箱。

## REQ-030 基础存储映射

R30-F1 的存储实现集中于 `src/browser-execution-store.ts`，严格载荷由 `src/browser-contract.ts` 定义，`src/store.ts` 统一装配。下列结构记录已核对的源码映射；F1 完成情况与运行证据分别见 [todo](../tasks/todo.md) 和 [validation](validation.md#2026-11-17-r30-f1-基础切片已完成)，不能据此认定新执行路径已装配或浏览器停止已实现。

四类基础记录均保留 `data TEXT NOT NULL` 严格 JSON 与 `state_version INTEGER NOT NULL CHECK(state_version>=0)`。JSON 为 `schemaVersion: 1`，有独立 `stateVersion`、UTC `createdAt/updatedAt`；读取时核对 JSON 与关系列的身份和 CAS 版本。Task/Session 使用到 `task_participants(task_id,session_id)` 的复合外键，随所属 Participant 级联删除；归档保留。尚未装配的新执行记录不改变旧 `usage_records` 的独立保留规则，也不授权直接调用现有删除路径清理用户证据。

| 表 | 关系列、键与索引 | `data` 的基础事实 |
| --- | --- | --- |
| `browser_execution_controls` | `session_id` 主键；`task_id`；`run_ref` 外键到 `agent_turns(id)`；`execution_ref` UNIQUE；`adapter_instance_id` UNIQUE；`state_version` | 完整执行身份、`hostInstanceId`、`controlEpoch`、`evidenceProductionEpoch`、`stopState`（基础片只允许 `idle/unconfirmed`）、`stopRequestRef/scopeRef/stopReason`、`unresolvedTotal`、`recoveryRequired`。idle 不得携带停止请求/范围/原因且 recoveryRequired=false；unconfirmed 必须有请求/范围且 recoveryRequired=true。不能通过普通 setter 写入停止 confirmed。 |
| `browser_task_bindings` | `task_id` 主键；`session_id`；`binding_ref` UNIQUE；`target_ref`；`state_version` | 配置非秘密别名、连接引用/代次、绑定引用/代次、目标引用、固定 `task_page` 范围、有效性与失效原因。不保存 endpoint 或 Profile 路径，不由历史行恢复活连接。 |
| `browser_target_requests` | `(session_id,request_id)` 主键；`task_id`；`state_version` | `create/deliver` 类型、连接引用/代次、配置别名/范围、原请求指纹、`pending/known/unknown/rejected`、可空目标与取消事实；known 必须有目标引用。结果写入检查 pending 和 CAS。 |
| `browser_action_requests` | `action_ref` 主键；`UNIQUE(session_id,request_id)`；`task_id/run_ref/execution_ref/adapter_instance_id/binding_ref`；Run、Execution、Binding 分别有外键；索引 `browser_action_requests_run(session_id,run_ref,action_ref)`；`state_version` | 不可变原执行/请求身份、动作类型、指纹/`keyVersion`、脱敏摘要和连接/绑定/目标/控制代次。基础片固定 `dispatchIntended=false`、`dispatch=not_dispatched`、`tool=not_started`、`verification=not_checked`、`userResolution=none`、`receiptSequence=0`、`error=null`，只登记意图，不实现派发或回执推进。 |

Task/Session/Run 归属与 Run running 状态由同一写事务核对；Execution/adapter 须匹配已登记控制。动作同 Session 请求键同参返回原记录，异参拒绝，不能因换动作引用重复占用。摘要不保存 fill 原值，导航最多保存规范 origin；F3 才拥有完整 HMAC 密钥与派发/回执服务，基础存储不生成或解锁密钥。

### 最小预算账户与操作

以下为 F1 有限许可基础，不是完整累计计量器；无滚动续租、正常退款、轮数占用、恢复链或追加接口。

| 表 | 实际关系列、约束与索引 | 严格 JSON |
| --- | --- | --- |
| `task_execution_budgets` | `task_id` 主键；`session_id` UNIQUE；`owner_epoch >= 1`；`state_version >= 0`；`reserved_active_ms` 为 0～5000 整数；`data`；Task/Session 复合外键，随 Participant 级联删除 | `schemaVersion=1`、完整 Task/Session、`initialSnapshot`（`settingsVersion/readAt/timeoutMinutes/maxTurns`）、累计授予/确认/保守消耗/轮数、当前预占及可空 `reservation`、`ownerEpoch/grantRevision/stateVersion`、`accountingState=ready/reserved/accounting_uncertain`、`historyUnknown=false`、`recoveryRequired`、审计时间。严格核对授予与快照、预占与回执的身份/代次/数值、累计不超授予和状态一致性。 |
| `task_budget_operations` | `(task_id,operation_id)` 主键；`session_id`；可空 `run_ref/execution_ref` 分别外键关联 Run/控制；`kind` CHECK 限 `initialize/reserve_time/settle_time`；`data`；Task/Session 复合外键；部分唯一索引 `task_budget_initialize_request(operation_id) WHERE kind='initialize'` | `schemaVersion=1`、Task/Session/操作/原执行身份、按 kind 区分的严格 `request/result`、UTC 创建时间。initialize 保存新任务请求及固定身份/版本回执；reserve_time 保存完整许可请求与固定租约回执；settle_time 保存原 lease、保守结算原因（restart/expired/revoked）及本次保守扣减、应用后版本与 owner 代次。 |

`createTaskWithBudget` 只允许显式创建全新 Task，并将 Task/Session、初始快照/账户和 initialize 操作同事务写入；全局稳定初始化 operationId 重传返回原 Task，异参冲突。它不是已有任务预算补零或前瞻基线入口。迁移与普通 `workspace.createTask` 不建账；没有可信账户的既有/历史任务查询保持受阻，旧历史未知不被改写成零。首次自动工作及已有任务前瞻基线的完整生命周期事务仍属后续切片，不能把本基础工厂当作其完成证据。

`reservePermit` 先持久化至多 5000ms 的单个预占及操作，再返回内部状态投影。预占路径的非业务存储故障只对完整匹配本进程已登记 Execution Identity 的请求撤权；错误所有者不能借 `BEGIN IMMEDIATE` 锁/IO 等前置失败撤销他人许可。许可固定回执包含原请求身份/版本、宿主实例、span/lease、`sequence=1`、`validForMs`（1～5000）、`grantRevision/stateVersionAfter`；宿主本进程单调期限从请求进入时起算，存储耗时消耗原片。同键不重设期限，历史回执不恢复内存许可；调用方须检查 `permitStatus` 的当前 `valid/currentLeaseRemainingMs`，不能将回执原 `validForMs` 从收到时重新授满。`permitStatus` 对当前预占与固定操作回执做完整比较并核对账户 CAS；本进程已验证归属的许可遇存储/归属读取异常立即内存撤权，故障消失不自动恢复；返回前再次检查单调期限。内部单调截止值只供同进程检查，不用于跨进程比较。可新预占余额和现租约剩余分开解释。

未结片段通过显式 `recoverReservation` 或正确所有者撤权保守结算：结算前重新读取原 `reserve_time` 操作并完整比较固定回执，金额以原回执为准；缺失或不一致时事务回滚，已发生的内存撤权不恢复。原预占全额转入 `uncertainChargedMs`，清空当前预占，推进 owner/CAS 并保留 `accounting_uncertain/recoveryRequired`；停止仍为 unconfirmed。重开 Store 不在构造/迁移时自动结算或恢复执行；旧宿主实例和缺少内存期限的历史回执均不能继续使用。此基础不退款，不以保守扣满证明浏览器已停止。

## REQ-030 目标持久化契约（尚未迁移）

2026-11-17；关联 [REQ-030](requirements.md#req-030)、`CHG-20261114-browser-supervision-plan`。**本节保留完整正式目标设计，标题锚点沿用原规划入口以兼容既有引用；已落地的 F1 基础子集以[基础存储映射](#req-030-基础存储映射)为准，其余字段、状态推进及恢复/交接/证据/清理实体仍未实施。** 当前源码版本为 v9，F1 基础验收已完成；未检查或迁移真实任务库。不能把整张目标表中的字段当作已实现 SQL/JSON、IPC 或安全文件 API。

本节唯一拥有字段含义、唯一性、关联和保留关系；[执行规格](task-execution-spec.md)拥有动作/停止/预算算法与数值限值，[人工恢复](human-resume-spec.md)拥有交接/继续语义，[监督规格](task-supervision-spec.md)拥有采集、文件提交、读取、清理的操作协议。正式通过条件不依赖本地草案。

### 共同身份与版本

- 所有活动业务记录绑定 `taskId` 与该 Task 唯一 `sessionId`；存在 `runRef`/`executionRef` 时严格验证归属。UUID/引用、文本与消息大小沿执行规格，字段缺失、版本损坏或关系不符不能默认零或授予资格。
- `schemaVersion` 表示载荷版本；`stateVersion` 为每次条件写的 CAS；`ownerEpoch` 撤销旧预算许可，`controlEpoch` 撤销旧动作控制权；`evidenceProductionEpoch` 撤销旧证据采集/登记资格并须跨重启保留。`grantRevision` 仅初始授予/明确追加改变，不能被高频结算推进。版本不能混用。
- 连接/目标绑定/观察及适配器实例由宿主绑定；模型不提供。持久化只存脱敏引用、代次和授权范围摘要，不存可复用 CDP 地址、连接认证、完整 Profile 路径或供应商凭证。活连接/密钥与内存观察句柄不能由历史行直接恢复为许可。
- UTC 时间用于审计；单调时间只在产生它的进程内计量，持久化片段/累计量及来源实例，不把跨进程裸单调时间相减。安全整数、单位及溢出按执行规格严格验证。

### 动作、绑定与控制记录

| 逻辑实体 / 唯一约束 | 字段与业务含义 | 关联、保留与拒绝 |
| --- | --- | --- |
| `browser_action_requests`；数据库 UNIQUE(sessionId, requestId)，actionRef 唯一 | 不可变 taskId/sessionId/runRef/executionRef/requestId/actionRef；动作类型、payloadFingerprint、keyVersion、脱敏参数摘要；连接/绑定/目标/观察/控制代次；dispatchIntended、dispatch/tool/verification/userResolution 独立事实；adapterInstanceId、最后 receiptSequence、错误/证据引用、stateVersion、审计时间 | 同键比较规范化指纹及完整归属，同参复用、异参冲突、无法比较保持 dedupe_unavailable。不存 fill 原值/完整 URL/密钥，无法从摘要重建动作。归档保留，删除按 Task 归属处理。 |
| `browser_execution_controls`；sessionId 唯一并校验 taskId | controlEpoch、evidenceProductionEpoch、活动 execution/adapter 引用、stopRequestRef/scopeRef/reason/state、停止证据摘要及完整集合引用、unresolved 总数、recoveryRequired、stateVersion、时间 | 当前控制事实只由执行服务写；历史 StopReceipt 进入事件及可完整查询的原归属证据。截断摘要不决定门禁，旧 confirmed 不授重启执行权。 |
| `browser_task_bindings`；taskId 唯一，bindingRef 唯一 | sessionId、授权配置的非秘密别名、connectionEpoch、bindingEpoch、targetRef、当前绑定有效性/失效原因、授权范围摘要、stateVersion、时间 | 一个当前任务目标；换页/重连使旧观察失效，历史引用保留。替代页候选与执行绑定分开，不按 URL 猜绑定；共享 Chrome 不承诺 Cookie 隔离。 |
| `browser_target_requests`；UNIQUE(sessionId, requestId) | taskId、创建或交付类型、原请求指纹/范围摘要、原连接代次、pending/已知/未知/拒绝事实、可信原 targetRef 或候选引用、取消事实、stateVersion、时间 | 未绑定也能登记建页请求；未知不重复建页，取消后迟到目标只登记保留，不导航。候选不是正文/动作授权。 |
| `agent_events` 目标严格扩展 | action/stop/binding/预算/交接/证据等稳定引用、阶段、脱敏摘要、真实缺失/截断说明 | 同事务历史投影，不是独立许可事实源。继续保留旧 browser 载荷；完整门禁查询不依赖 500 条详情窗口或分页。 |

每条 AdapterReceipt 绑定原 actionRef/adapterInstanceId/sequence 及载荷指纹；按执行规格保留重复、乱序、缺号、冲突和错误归属的可查事实。错误回执不能污染另一动作、生成可信停止或解锁继续。`browserOutcomeReviewedRunId` 继续服务旧 browser_exec Run；旧/新未知独立检查，不把旧记录伪装成受控动作。

### 累计账户与操作

| 逻辑实体 / 唯一约束 | 字段与业务含义 | 保留与原子边界 |
| --- | --- | --- |
| `task_execution_budgets`；taskId 主键/唯一 | sessionId、schemaVersion、initialSnapshot（配置来源版本/读取时间、已校验 timeoutMinutes/maxTurns）；累计 grantedActiveMs/grantedTurns、confirmedUsedMs、uncertainChargedMs、usedTurns；当前未结 reservedActiveMs、spanRef/leaseRef/sequence/消费者引用/结算状态；accountingState、历史unknown标志、等待原因集合、ownerEpoch/grantRevision/stateVersion、UTC审计时间 | Task 唯一账户，一个活动区间/未结预占。所有活动时间单位毫秒，轮数是 SDK 轮。高精度累计后向上换算，不能逐片重复取整。归档保留；删除时先停再清所属账户，usage保留。 |
| `task_budget_operations`；数据库 UNIQUE(taskId, operationId) | sessionId/runRef/executionRef、operationId、kind、规范化请求数值/指纹、expectedGrantRevision、应用前后版本、固定结果回执、span/lease/turn/step归因、时间 | kind 包含 initialize/add/reserve_time/settle_time/consume_turn/consume_recovery/legacy_baseline。已应用同参优先返原回执，不因当前 revision 变化重复执行；异参冲突。 |
| `task_recovery_steps`；数据库 UNIQUE(taskId, stepRef) | sessionId、原推进意图脱敏引用、关联观察/失败/动作、开放/解决状态、恢复占用ordinal及run/execution/operation引用、证据与userResolution来源、legacyRecoveryRequired、stateVersion、时间 | 同一步两次恢复持久占用，首次不计；中断不退，换Run/标题/绑定/追加不清链，无法识别是否新步骤保留阻塞。 |

consume_turn 的操作子键绑定 sessionId/runRef/driverInstanceId/turnOrdinal，consume_recovery 子键绑定 taskId/stepRef/recoveryOrdinal，真实数据库唯一性保护重复占用。`legacy_baseline` 除操作键唯一外，还须保证每旧账户最多一个已应用基线（独立唯一约束或账户 CAS）；换 requestId 不能建立第二次。轮数占用 uncertain 与时间 uncertain 分开，不将未知历史写成零。

查询投影 `availableActiveMs` = grantedActiveMs − confirmedUsedMs − uncertainChargedMs − reservedActiveMs；`availableTurns` = grantedTurns − usedTurns。还须返回 `currentLeaseRemainingMs`：能新预占为零不等于当前有效租约已耗尽。投影由完整账户生成，不能从展示事件或消费者自报余额重算。历史 unknown 和前瞻 allowance 分列，原始不可重建消耗不编数。

### 人工交接与明确继续

| 逻辑实体 / 唯一约束 | 字段与业务含义 | 事务与错误 |
| --- | --- | --- |
| `browser_handoffs`；handoffRef 唯一，taskId/sessionId 与 revision CAS | originRunRef、originExecutionRef、不可变原 bindingRef/targetRef/connectionEpoch/bindingEpoch、stopRequestRef、交接原因/进度、handoffRevision、请求来源、待办引用、原Run结束/模型静默/停止事实引用、未决业务引用、stateVersion、时间 | 浏览器交接独立于 SDK 问答/方案。宿主校验原连接/目标代次与 Task/Session/originExecution 归属，交接后换页/重连仍保留历史，不能用当前绑定反推旧身份。原Run已终态则保留；否则满足撤权/静默/停止条件才结束，不能以“等待”隐藏自动续跑。交接待办跨Run保留且取消/归档可使其失效。 |
| `browser_continue_requests`；数据库 UNIQUE(sessionId, continueRequestRef) | taskId、handoffRef、originRunRef、expectedHandoffRevision、请求规范化内容/指纹、draftVersion、expectedControl/owner版本、saved/rejected/applied事实、拒绝原因、appliedRunRef、固定回执、stateVersion、时间 | saved不是授权，不能后台自动应用；rejected无可执行Run。applied同键只查原Run、不重建。异参冲突，旧revision/取消/归档/未知/预算不足拒绝或仅保存意图。 |
| `agent_turns.data` 目标可选扩展 | 新Run保存 originRunRef、handoffRef/handoffRevision、continueRequestRef；原Run使用现有 interrupted终态并保存handoff原因引用（已有终态不覆盖） | 不新增虚构的现有 status。新Run身份仍是agent_turns.id，原Task/Session不变；对原待办的消费引用明确。 |

继续应用、对应待办消费、新Run及其原Run关联、下一活动预扣/轮数等适用占用、消息/事件在同一同步事务提交；未取得资格不消费待办、不建可执行Run或先预扣暗跑。提交后才让SDK/适配器工作，新观察失败保留原未知与失败链。结果丢失按原continueRequestRef只读查询，旧回执只能结算所提交draftVersion；Renderer持久未决事务沿既有保存失败不发送/未知不重发规则，最终字段注册在实施时同步，当前不声称已扩展浏览器存储schema。

### 关键截图登记、文件与清理收据

| 逻辑实体 / 唯一约束 | 字段与业务含义 | 保留与关系 |
| --- | --- | --- |
| `browser_evidence_captures`；captureRequestRef 唯一，稳定 evidenceRef 唯一 | taskId/sessionId/runRef/eventRef、nodeKind（四类节点）、captureRequestRef、目标/文档/连接/绑定代次、登记时 evidenceProductionEpoch、请求/实际采集时间、敏感抑制原因、阶段/错误/截断、stateVersion | 任何采集/写入前先有可查请求与原归属manifest。captureRequest绑定不可变触发归属，重传不跨节点/Run占用；实际采集及登记前均与当前持久代次比较，旧代次迟到结果不可读、不改归属。抑制/缺失不伪造文件。 |
| `browser_evidence_files`；fileRef 唯一，captureRequestRef+产物角色唯一 | evidenceRef、原task/session/run/event/node引用、宿主生成的受控相对引用、类型/大小/摘要、临时/已提交/已登记/待核对/清理阶段、最后可读性核对/错误与时间 | 引用不可由模型指定；未登记不读，已登记不保证当前存在。所有阶段残留有归属；不在表/事件/JSONL保存连续帧或base64。 |
| `task_resource_cleanup_requests`；cleanupRequestRef 唯一，UNIQUE(taskId, requestId) | task/session归属快照、原生命周期请求、停止/证据生产撤权引用及撤销时 evidenceProductionEpoch、固定manifest版本/摘要、请求/执行/部分失败/已完成事实、重试序号与回执、时间 | 删除业务行后仍须独立可查，不能级联丢失；墓碑不授执行权，不包含任务秘密正文。重复请求查询原清理；新重试只限该manifest仍可证所属项。 |
| `task_resource_cleanup_items`；UNIQUE(cleanupRequestRef, fileRef) | 原Task/Session/证据/文件引用、允许清理原因、检查对象摘要/身份、阶段、实际结果、缺失/权限/归属/竞态/持久化错误、尝试收据与时间 | 原始manifest及失败记录保留直到结论可查；不明归属、跨Task、逃逸、父/文件符号链接或检查到使用竞态拒绝。失败重启可查、显式幂等重试，不扫根或补删未知文件。 |

这里的阶段字段需在实现中严格定义合法迁移，不能把字符串存在视为已安全提交。采集前登记、临时写→文件原子提交→数据库登记、读取检查及实际操作、停止证据生产→持久清理manifest→业务删除/文件清理的具体顺序与崩溃补偿唯一由[监督规格](task-supervision-spec.md)维护。文件系统和SQLite没有跨系统事务；先持久资源归属和待办收据，再允许文件变更，不能因登记失败丢掉孤立文件信息或先删manifest再清理。清理墓碑/项不对已删除业务行设会自动级联清除的FK；实施须明确持久关系约束及最小保留策略，不能预设已实现安全删除API或未经验证的容量/释放期限。

归档保留截图、账户/失败链/交接与未知事实。永久删除先满足停止及证据生产门禁；目标业务行按所属清理，失败保留最小归属manifest/收据/墓碑供查询及显式重试，不复活Task。Pi JSONL、旧Profile/runtime、日志分别记录实际所有者和允许保留/清理范围，截图清理成功不意味全部原参数副本已删除。`usage_records`、其他Task、模型/Thinking/供应商、`data/pi/settings.json`、`data/pi/auth.json`、用户Chrome及全部页面不在清理范围。

### 事务、迁移与完整查询

首次自动启动将Run归属、设置快照、账户初始化、首预扣及事件同事务；静默等待将区间结算、等待原因、待办/交接事实及事件同事务；finishTurn将终态、最终结算与事件同事务。占用动作、dispatchIntended、回执阶段与控制撤权的持久顺序沿执行规格。所有SQLite事务同步、无浏览器/SDK/IPC await；提交后许可也必须在发送前复查。存储失败先内存撤权，拒绝新模型/动作/续租，保留recoveryRequired；不能用事件补写代替事务一致性。

F1 的 v8→v9 仅新增基础子集；其余上述实体/字段沿后续显式 additive 迁移及兼容可选载荷扩展，按实际结构分配版本；先有幂等、失败回滚入口再开放新版本读取。覆盖空库、v8、重复打开、中断/损坏/唯一冲突/未知新版本及新旧双未知。保留旧Task/Session/Run、文本、JSONL、截图和browserOutcomeReviewedRunId；迁移不启动任务、连接浏览器、计时或创建密钥。未执行旧Task首次工作才建账；有历史但无法重建者legacy_unknown，一次明确前瞻基线也不清历史/恢复链或停止门禁。旧开发假数据说明不授权本轮重建。

完整验收沿[六关口](browser-supervision-validation-plan.md)的 V-04/V-05/V-06 及 CA/TE/TS/HR；需对真实生产 Store、临时 SQLite、实际迁移与文件入口分别验证，不能靠重写 Store 或删除临时库证明无损。F1 基础聚焦证据见 [validation](validation.md#2026-11-17-r30-f1-基础切片已完成)，不代替六关口真实运行；未检查或迁移真实任务库元数据。

## 合约入口

| 数据 | 契约 |
| --- | --- |
| Task/Session 视图 | `src/workspace-contract.ts` |
| Agent Record/Message/Turn/Event | `src/agent-contract.ts`、`src/domain.ts` |
| Usage | `src/usage-contract.ts` |
| Browser 动作/宿主身份/有限许可基础 | `src/browser-contract.ts` |
| 表与事务 | `src/agent-store.ts`、`src/workspace-store.ts`、`src/browser-execution-store.ts`、`src/store.ts` |
| 表示层字段 | `src/renderer/` 只消费经 IPC 校验的 DTO |

新增或修改 schema、JSON 契约、外键、删除/保留规则时，必须在同一变更更新本文件，并核对实际 `sqlite_master`、`PRAGMA table_info`、调用方和测试。无法从代码确认的语义应标为未知，不根据列名猜测。
