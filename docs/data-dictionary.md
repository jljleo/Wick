# CodeLead 数据字典

2026-11-11 更新，对应**当前 SQLite schema v8**。本文件描述实际表、列、持久化 JSON、所有权与删除/保留规则；实现契约以 `src/agent-contract.ts`、`src/workspace-contract.ts`、`src/domain.ts`、`src/usage-contract.ts`、`src/agent-store.ts`、`src/workspace-store.ts` 为准。

当前产品是无项目、单一内置 Browser Agent 的任务工作台。schema v8 不包含 `projects`、`agent_definitions`、`project_id`、旧 Manager、委派或项目分组表。迁移历史从 Git 与 [validation](validation.md) 追溯，不用旧 schema 冒充当前状态。

## 数据库位置与版本

- 默认路径：Electron `userData/data/tasks.sqlite`。
- 隔离运行：`$GOALLEAD_USER_DATA_DIR/data/tasks.sqlite`。
- `PRAGMA user_version=8`。
- 空文件或不存在的数据库会以单事务创建 v8 schema。
- 非空且不是 v8 的数据库会被拒绝并保留原文件；应用不会自动删除、迁移或覆盖。当前开发任务均为假数据，允许用户确认后手动删除并重建。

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

## 合约入口

| 数据 | 契约 |
| --- | --- |
| Task/Session 视图 | `src/workspace-contract.ts` |
| Agent Record/Message/Turn/Event | `src/agent-contract.ts`、`src/domain.ts` |
| Usage | `src/usage-contract.ts` |
| 表与事务 | `src/agent-store.ts`、`src/workspace-store.ts`、`src/store.ts` |
| 表示层字段 | `src/renderer/` 只消费经 IPC 校验的 DTO |

新增或修改 schema、JSON 契约、外键、删除/保留规则时，必须在同一变更更新本文件，并核对实际 `sqlite_master`、`PRAGMA table_info`、调用方和测试。无法从代码确认的语义应标为未知，不根据列名猜测。
