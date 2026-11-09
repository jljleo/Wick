# 数据字典

2026-11-09 建立，对应 SQLite schema v6。这里解释当前数据库中表、列和持久化 JSON 的业务含义、关系及删除/保留范围；迁移历史仍以代码和[验证记录](validation.md)为准。

## 入口与限制

- 默认数据库：`~/Library/Application Support/GoalLead/data/goallead.sqlite`
- 隔离运行：`$GOALLEAD_USER_DATA_DIR/data/goallead.sqlite`
- 当前是 14 张业务表，另有 `sqlite_sequence` 和 `sqlite_master`。DataGrip 显示 16 个对象时，后两者不是业务表。
- SQLite 不支持表/列原生注释，DataGrip 的 Comment 为空是正常现象。业务语义以本文件为准，不为显示注释修改 DDL、创建影子表或重建数据库。
- 数据库包含本机项目路径、提示词、回复、工具事件、浏览器截图路径和用量，属于敏感本地数据。排查时优先只读连接，不把行内容复制到公开文档。
- 应用以 WAL 模式运行。备份使用 SQLite 在线备份（如 `sqlite3 "$DB" ".backup backup.sqlite"`），不要只复制主文件而遗漏 WAL。

## 通用约定

- 业务实体 ID 是 UUID 字符串；`agent_definitions` 的内置配置使用稳定 ID。`events` 和 `agent_events` 使用 SQLite 自增整数 ID。
- 时间列是 TEXT。当前写入使用 ISO 8601；SQLite 不校验格式，旧数据可能保留原值。
- `data` 列是 JSON TEXT，读取时由对应 Zod 契约严格解析。字段限制和枚举以契约源码为准。
- SQL 查询列与 `data` JSON 同名时，查询列用于索引、外键和筛选，完整业务对象在 JSON。写入必须在同一路径同时保持一致，不能把两者当成可独立修改的两份数据。
- `foreign_keys=ON` 在应用打开数据库时设置；删除没有 `ON DELETE CASCADE`，由存储层按依赖顺序显式执行。

## 关系总览

```text
projects
├─ workspace_tasks ── task_participants ── agents
│                                      ├─ agent_messages
│                                      ├─ agent_turns
│                                      └─ agent_events
├─ agents
├─ manager_messages                 # 旧 Manager 对话，保留
├─ runs / events                    # 旧 Manager 执行记录，保留
└─ task_groups ── agent_tasks       # 历史规划记录，保留

agent_definitions ── task_participants.definition_id
usage_records                        # 历史快照，无外键；删除任务/项目后保留
```

## 表目录

| 表 | 用途 | 主要关系 | 删除/保留 |
| --- | --- | --- | --- |
| `projects` | 已添加的本机项目 | 多个业务表的项目根 | 删除项目时删行，不删除磁盘目录 |
| `manager_messages` | 旧 Manager 对话 | 属于项目 | 随项目删除 |
| `runs` | 旧 Manager 执行记录 | 属于项目 | 随项目删除 |
| `events` | 旧 Manager 事件流 | 属于项目；`run_id` 无外键 | 随项目删除 |
| `task_groups` | 历史规划分组 | 属于项目 | 随项目删除 |
| `agent_tasks` | 历史规划任务 | 属于项目和分组 | 随项目删除 |
| `agent_definitions` | 可复用 Agent 配置 | 被任务参与者引用 | 全局保留；只用 `archived` 停用 |
| `workspace_tasks` | 当前任务 | 属于项目 | 删除任务时删除 |
| `task_participants` | 任务与 Agent 会话的参与关系 | 连接任务、Agent 和配置快照 | 随任务删除 |
| `agents` | 任务中的 Agent 会话与运行状态 | 属于项目；被参与者引用 | 随任务/项目删除 |
| `agent_messages` | Agent 对话消息 | 属于 Agent | 随 Agent 删除 |
| `agent_turns` | 单次执行轮次 | 属于 Agent | 随 Agent 删除 |
| `agent_events` | 工作记录、状态、工具和待办事件 | 属于项目和 Agent | 随 Agent/项目删除 |
| `usage_records` | 已发生模型用量快照 | 逻辑关联任务、Agent、轮次；无外键 | 任务/项目删除后仍保留 |

## 项目与旧 Manager

### `projects`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 项目 UUID，所有项目级数据的归属根 |
| `path` | TEXT UNIQUE NOT NULL | 规范化后的本机项目目录；同一目录只能添加一次 |
| `name` | TEXT NOT NULL | 界面显示名 |
| `created_at` | TEXT NOT NULL | 添加时间 |

索引：主键及 `path` 唯一约束。删除项目会删除任务、Agent 和旧 Manager 记录，但保留 `agent_definitions`、`usage_records`，也不删除项目目录。

### `manager_messages`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 消息 UUID |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `role` | TEXT NOT NULL | 当前契约：`user`、`assistant`、`system` |
| `text` | TEXT NOT NULL | 消息正文；契约上限 100000 字符 |
| `at` | TEXT NOT NULL | 发生时间 |

索引：`manager_messages_project(project_id)`。这是旧 Manager 对话，当前任务对话使用 `agent_messages`；升级时原位保留。

### `runs`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 旧执行 UUID |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `kind` | TEXT NOT NULL | 当前契约只有 `manager` |
| `status` | TEXT NOT NULL | `running`、`succeeded`、`failed`、`cancelled`、`interrupted` |
| `started_at` | TEXT NOT NULL | 开始时间 |
| `finished_at` | TEXT NULL | 结束时间 |
| `pid` | INTEGER NULL | 旧执行进程 PID，用于启动恢复 |
| `error` | TEXT NULL | 失败说明 |

无额外索引。当前 Agent 执行轮次使用 `agent_turns`；本表用于保留和恢复旧 Manager 执行状态。

### `events`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | 事件序号 |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `run_id` | TEXT NULL | 旧执行 UUID；无外键 |
| `at` | TEXT NOT NULL | 发生时间 |
| `data` | TEXT NOT NULL | `eventSchema` JSON，见[事件 JSON](#agent_events-与-events-的-event-json) |

索引：`events_project(project_id, id)`。当前任务事件写入 `agent_events`。

### `task_groups`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 分组 UUID |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `title` | TEXT NOT NULL | 分组标题 |
| `created_at` | TEXT NOT NULL | 创建时间 |
| `updated_at` | TEXT NOT NULL | 更新时间 |

索引：`task_groups_project(project_id, created_at, id)`。历史规划数据，保留兼容读取；当前任务使用 `workspace_tasks`。

### `agent_tasks`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 历史任务 UUID |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `group_id` | TEXT NOT NULL FK → `task_groups.id` | 所属分组 |
| `title` | TEXT NOT NULL | 任务标题 |
| `description` | TEXT NOT NULL | 任务说明 |
| `status` | TEXT NOT NULL | 当前契约只允许 `pending` |
| `depends_on` | TEXT NOT NULL | JSON 数组，元素是历史任务 UUID |
| `created_at` | TEXT NOT NULL | 创建时间 |
| `updated_at` | TEXT NOT NULL | 更新时间 |

索引：`agent_tasks_group(project_id, group_id, created_at, id)`。历史规划数据，不代表当前任务状态。

## 当前工作区

### `agent_definitions`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 配置 UUID；内置通用、Manager、Research、Review 使用稳定 ID |
| `data` | TEXT NOT NULL | `agentDefinitionSchema` JSON |

`data` 字段：

- `id`、`name`、`role`（`general`、`manager`、`specialist`）
- `instructions`：角色说明，最多 4000 字符
- `model`：`PiModelSelection | null`，见[模型选择 JSON](#模型选择-json)
- `toolIds`：`repository`、`browser`、`delegate` 的去重数组
- `skillIds`：`browser-use`、`research`、`review`、`planning` 的去重数组
- `builtin`、`archived`、`createdAt`、`updatedAt`

这是跨项目复用的全局配置，不属于单个项目。停用只更新 `archived`，历史参与者仍可通过快照解释当时配置。

### `workspace_tasks`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 任务 UUID |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `data` | TEXT NOT NULL | `taskRecordSchema` JSON |

`data` 字段：

- `id`、`projectId`：与查询列重复，必须保持一致
- `title`：任务标题，最多 160 字符
- `primarySessionId`：主参与会话 UUID，逻辑关联 `agents.id`
- `paused`：是否暂停；布尔值存于 JSON
- `createdAt`、`updatedAt`

索引：`workspace_tasks_project(project_id)`。应用层限制每个项目最多 100 项任务。

### `task_participants`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `task_id` | TEXT NOT NULL FK → `workspace_tasks.id` | 所属任务 |
| `session_id` | TEXT UNIQUE NOT NULL FK → `agents.id` | 该任务的 Agent 会话；一个会话只属于一个任务 |
| `definition_id` | TEXT NOT NULL FK → `agent_definitions.id` | 使用的配置 |
| `data` | TEXT NOT NULL | `taskParticipantSchema` JSON |

主键：`(task_id, definition_id)`，每个任务对同一配置最多一个参与者。

`data` 字段：

- `taskId`、`sessionId`、`definitionId`：与查询列重复，必须保持一致
- `definition`：加入任务时的完整 `AgentDefinition` 快照

快照保留当时的名称、角色、说明、模型默认值、工具和技能。Agent 的实际运行模型以 `agents.data.model` 为准。

### `agents`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 会话/Agent UUID，也是 Pi 会话身份 |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `data` | TEXT NOT NULL | `agentRecordSchema` JSON |

`data` 字段：

- `id`、`projectId`、`title`、`instructions`
- `model`：实际使用的模型选择，见[模型选择 JSON](#模型选择-json)
- `status`：`exited`、`starting`、`idle`、`running`、`stopping`、`failed`、`interrupted`
- `generation`：进程代次
- `pid`：当前进程 PID，可为 `null`
- `sessionFile`：Pi JSONL 会话文件路径，可为 `null`；文件内容不在本库
- `lastRunId`、`action`、`error`、`exitReason`
- `createdAt`、`updatedAt`

索引：`agents_project(project_id)`。删除 Agent 会删除其消息、轮次和事件；执行中的轮次会阻止删除。

## 对话与执行

### `agent_messages`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 消息 UUID |
| `agent_id` | TEXT NOT NULL FK → `agents.id` | 所属 Agent 会话 |
| `data` | TEXT NOT NULL | `agentMessageSchema` JSON |

`data` 字段：

- `id`、`role`（`user`、`assistant`、`system`）、`text`、`at`
- `senderAgentId`：委派或协作来源 Agent，可为 `null`
- `runId`：产生该消息的轮次，可为 `null`

索引：`agent_messages_agent(agent_id)`。读取最近 500 条。

### `agent_turns`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | TEXT PK | 轮次/执行 UUID |
| `agent_id` | TEXT NOT NULL FK → `agents.id` | 所属 Agent 会话 |
| `data` | TEXT NOT NULL | `agentTurnSchema` JSON |

`data` 字段：

- `id`、`agentId`、`projectId`、`senderAgentId`
- `status`：`running`、`succeeded`、`failed`、`cancelled`、`interrupted`
- `text`：输入，最多 20000 字符
- `result`：最终回复，最多 100000 字符
- `error`、`startedAt`、`finishedAt`

索引：`agent_turns_agent(agent_id)`。读取最近 100 条；`running` 轮次用于阻止删除 Agent。

### `agent_events`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | 项目内递增的事件序号 |
| `project_id` | TEXT NOT NULL FK → `projects.id` | 所属项目 |
| `agent_id` | TEXT NOT NULL FK → `agents.id` | 所属 Agent |
| `run_id` | TEXT NULL | 关联轮次 UUID；无外键 |
| `at` | TEXT NOT NULL | 发生时间 |
| `data` | TEXT NOT NULL | `eventSchema` JSON |

索引：`agent_events_project(project_id, id)`。读取时按项目增量取最近 500 条。

事件正文在落库前截断到 16000 字符。`data` 不保存事件 ID 和归属，读取时与查询列合并。

### `agent_events` 与 `events` 的 event JSON

`data` 使用 `eventSchema`：

- `kind`：`status`、`message`、`command`、`change`、`error`
- `text`、`exitCode`
- `browser?`：浏览器执行 ID、worker ID、session、阶段、结果、截图相对路径和截断标记
- `plan?`：方案 ID、修订号、变更级别、摘要、详情、理由、依据和阶段
- `interaction?`：人工问题的请求 ID、阶段、题目/选项和回答
- `usage?`：单次模型调用用量；`usageHistorical` 标记从会话文件补录的数据

浏览器截图只保存相对路径，文件位于 Agent 的 `browser` 工作目录；读取时还要核对事件登记和文件边界。

## 用量

### `usage_records`

| 列 | 类型/约束 | 含义 |
| --- | --- | --- |
| `session_id` | TEXT NOT NULL | 参与会话 UUID；与 `entry_id` 组成主键 |
| `entry_id` | TEXT NOT NULL | SDK 用量条目 ID；与 `session_id` 组成主键 |
| `task_id` | TEXT NOT NULL | 任务 UUID 快照，无外键 |
| `project_id` | TEXT NOT NULL | 项目 UUID 快照，无外键 |
| `definition_id` | TEXT NOT NULL | Agent 配置 UUID 快照，无外键 |
| `task_title` | TEXT NOT NULL | 记录发生时的任务标题 |
| `agent_name` | TEXT NOT NULL | 记录发生时的 Agent 名称 |
| `run_id` | TEXT NULL | 关联轮次 UUID；无外键 |
| `at` | TEXT NOT NULL | 规范化后的用量发生时间 |
| `provider` | TEXT NOT NULL | 模型供应商标识 |
| `model` | TEXT NOT NULL | 模型标识 |
| `data` | TEXT NOT NULL | `usageEntrySchema` JSON |

主键：`(session_id, entry_id)`。写入使用 `INSERT OR IGNORE`，同一会话的同一条 SDK 用量只记一次。

`data` 字段：`entryId`、`timestamp`、`provider`、`model`、`input`、`output`、`cacheRead`、`cacheWrite`、`totalTokens`。任务、项目和 Agent 归属来自查询列，不在 `usageEntrySchema` 内。

索引：`usage_records_task(task_id)`、`usage_records_time(at)`。

本表是历史用量快照：没有外键，删除任务或项目不删除记录；查询用 `LEFT JOIN workspace_tasks` 判断任务是否仍存在。统计分组读取 `data` 中的 token 数值，筛选使用 SQL 列。

## JSON 契约

### 模型选择 JSON

`PiModelSelection`：`provider`、`model`、`thinkingLevel`。`thinkingLevel` 取值 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`，默认 `medium`。

### 契约源码

| 内容 | 源码 |
| --- | --- |
| 建表、迁移、项目/旧 Manager 记录 | `src/store.ts` |
| Agent 运行时记录、消息、轮次、事件 | `src/agent-store.ts`、`src/agent-contract.ts` |
| 工作区、配置、参与者、用量 | `src/workspace-store.ts`、`src/workspace-contract.ts` |
| 事件、方案、人工请求 | `src/domain.ts` |
| 模型选择和用量条目 | `src/pi-contract.ts`、`src/usage-contract.ts` |

## 维护要求

新增或修改表、列、`data` JSON 字段、外键、索引、删除或保留规则时，在同一变更中更新本文件，并对照实际 schema 和契约源码。无法从代码确认的业务语义保留为未知，不根据列名猜测。
