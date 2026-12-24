# Wick 数据字典

覆盖当前 SQLite v11 和宿主管理的持久化文件。`taskId` 关联内置任务，`sessionId` 标识参与会话，`runId` 标识一次执行。旧任务可以关联多个会话，发起交办和实际执行的轮次分开记录。下文用 `表.data.属性` 表示 JSON 路径。修改字段、外键、兼容读取或删除策略时，随实现同步本页并核对历史数据测试。

## 数据库与迁移

[Store](../src/storage/store.ts) 管理 `tasks.sqlite`，版本由 `PRAGMA user_version` 标记。

全新空库在同一事务中建立 v11 基线（agent/workspace 旧表 + 4 张认知表 + 3 张主动提醒表 + 2 张外部账本表）与 `PRAGMA user_version=11`。

既有 v8/v9/v10 库打开时在同一事务内依次执行内置 `migrateV8ToV9` / `migrateV9ToV10` / `migrateV10ToV11`：仅 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` 增量新增表与索引，不重建任何旧表；提交前执行 `PRAGMA foreign_key_check`，任一步失败完整回滚且原文件保持可读。

混合自定义迁移链按外键模式分组：同一 `foreignKeysOff` 模式保持单事务原子性，仅模式切换处在事务外切换并提交上一组，普通步骤不会被无关表重建步骤连带为 FK OFF；每组提交前均执行外键校验并推进 `user_version`，失败组完整回滚且可从最后成功组恢复。`user_version > 11` 时以 `409 UserError` 拒绝打开且不修改原文件。`data/pi/*` 与 `usage_records` 在迁移中零重建、零清空。

## 外部会话与交办

[ExternalSessionRecords](../src/storage/external-session-store.ts) 由宿主独占写入。两表的 `id` 为 Wick UUID 主键，`created_at` / `updated_at` 记录 ISO 创建和更新时间。停止跟进、断开和删除内置任务均保留账本。仅删除登记行会通过外键级联删除对应交办，不触碰原生文件。两表不占内置任务配额，不保存原生对话全文、图片、凭据或工具日志。

Main 发起的初次交办和补充以主会话轮次 UUID 作为交办 ID。同一请求重放复用原轮次及其宿主状态事件中的回执，账本中的执行状态可继续推进。目录确认沿用现有用户输入事件，候选和手填目录均由宿主校验。

| 表 | 列与含义 |
| --- | --- |
| `external_sessions` | `provider` 固定为 codex，与原生线程 `external_thread_id` 联合唯一。`project_path` 为用户确认的项目目录或无目录线索时 Codex 返回的默认工作目录，不能据此推断用户已授权该目录，`title` 为标题。`follow_state` 为 following / stopped。`last_known_status` 为最后确认的 idle / running / waiting_external / completed / failed / interrupted / unreachable。`active_turn_id`、`last_verified_turn_id`、`last_notified_turn_id` 分别为活跃、最近核对和最近提醒的原生轮次，未知时为空。 |
| `external_dispatches` | `external_session_id` 指向登记表 id（ON DELETE CASCADE）。`home_run_id` 记录发起交办的主会话轮次。灵动岛直接补充时没有主会话轮次，普通消息用首次投递 ID，手机端补测用 `verify_mobile:<来源投递 ID>`，以便重投时核对原轮次。`kind` 为 initial / supplement / evidence_followup。`user_raw_text` 保存当轮原话与限制。`delivery_mode` 为 started / appended_current_turn / queued_next_turn，`receipt_state` 为 queued / accepted / running / completed / failed / unknown。写入协议前先记 unknown，未确认禁止自动重发。投递 ID 对应原生用户消息 clientId。手动重投另建记录，沿用原 home_run_id 和原话，不将截图及附件写入账本。拒绝某个审批不会改写排队中的补充。当前轮失败、中断或恢复后无法安全出队的补充转为 failed，保留原话供用户决定是否再发。canOpenNative、待决请求、可授予权限和问题草稿仅在运行时使用，不写入账本。withContext 为仅运行时的现场可用标记，现场自首次投递起最多保留 5 分钟，重投不续期，重启后不可恢复。`external_turn_id` 为已确认绑定轮次，未绑定为空。`verification_json` 由宿主在完成时写入该轮首条交办，未核对为空。无追问时快照与核对、提醒水位同事务提交。有追问时先同步写快照和追问占位，收尾时再同步更新快照、追问状态和两项水位。随交办删除。 |
| `external_dispatches.verification_json` | `requirements` 为本轮已接收的要求，`pendingNextTurnSupplements` 为当时排队、未在本轮生效的补充。`reportedItems` 为最终回复与追问自报，`verifiedItems` 为有来源的命令、文件或差异事实，`unverifiedGaps` 和 `needsUserDecision` 为缺口和待决定事项。同轮补充回执迟到时，以唯一的 clientId 绑定为准，用已保存的证据重算本轮要求和缺口。查询时返回的 `previousVerification` 表示旧轮快照，属于工具返回值，不增加表列。确定性核对 `wickTokens=0`，外部用量未知 `externalTokens=null`。`followupId` 指向单次追问交办（未触发为空，原生追问轮次由该交办的 external_turn_id 记录），unknown 不重发。可选 `pendingFollowup=true` 表示等待临时分支回复，期间不提醒也不可标为已读，收尾时移除此字段。历史快照无该字段。写入严格校验，读取列表跳过损坏行，投递幂等查询保留其 ID。`read` 为双窗共用已读位，确认不回退水位。 |

## 会话与工作区

物理列见 [AgentRecords](../src/storage/agent-store.ts) 与 [WorkspaceRecords](../src/storage/workspace-store.ts)。`data` 是 JSON 文本，结构见[会话记录](../src/storage/agent-contract.ts)、[工作区记录](../src/storage/workspace-contract.ts)和[事件](../src/storage/domain.ts)。

| 表 | 物理列与关联 | data 的业务含义 |
| --- | --- | --- |
| `workspace_tasks` | `id` 为任务主键 | `title`、`primarySessionId`、`paused`、`archivedAt` 记录标题、主会话、暂停和归档。布尔值 `home` 标识 Home，旧行缺失时为 false。`browserOutcomeReviewedRunId` 记录用户已核对的浏览器执行轮次。 |
| `task_participants` | `task_id` 与 `session_id` 为联合主键，分别外键指向任务与会话，均级联删除。`session_id` 唯一 | `taskId`、`sessionId` 和 `agent` 快照记录参与者、模型、技能和工具。兼容 WALLA、GoalLead、Browser Agent 旧快照。 |
| `agents` | `id` 是会话 ID | 模型、指令、状态、`sessionFile`、`lastRunId`、进程代际、PID 和退出原因，用于续接及崩溃恢复。 |
| `agent_messages` | `id` 为消息主键，`agent_id` 指向会话 | 角色、正文、时间与可空的发送方和轮次。旧消息缺归属字段时按 null 读取。 |
| `agent_turns` | `id` 是 Run ID，`agent_id` 指向会话 | `requestId`、原文、可选的有序 `imageIds` 和 `fileContextIds` 用于请求去重和附件对账。Home 新请求仅将用户显式附图写入 `imageIds`，自动帧只在执行时传递。状态、起止时间、结果和失败原因保留该轮事实。 |
| `agent_events` | `id` 自增，`agent_id` 是来源会话，`run_id` 可空，`at` 是发生时间 | 事件类型、文本、附件、工具操作、方案、问题、审批、交办和回执。严格校验写入，历史事件兼容读取，文本上限 16,000 字符。无轮次的事件仅作历史线索。 |
| `usage_records` | `session_id` 与 `entry_id` 联合去重。`task_id`、`task_title`、`agent_name` 保存归属快照，`run_id` 可空，`at`、`provider`、`model` 用于筛选 | 输入、输出、缓存读写和总 Token 数。独立于会话外键。 |

归档保留原记录。删除任务时，宿主先隔离受管文件，事务内删除各参与会话和任务，消息、轮次和事件通过 `agent_id` 级联删除。失败时回滚还原。其他会话中已有的交办记录保留，不能用已删除的目标重建权限。

| 表名 / 路径 | 所有者 | 含义与保留策略 |
| --- | --- | --- |
| `usage_records` | `WorkspaceRecords` | 无外键快照表，按 `session_id + entry_id` 去重，写侧显式传 `UsageOwnerSnapshot` 不强查 `workspace_tasks`，查询侧按活跃任务标题左连接实时刷新；**任务删除或库迁移时严格保留**；Dreamer 用量以合成 `session_id = 'cognition:dreamer'`（`Wick 认知整理`）写入、主动门禁用量以 `session_id = 'proactivity:gate'`（`Wick 主动提醒`）写入，二者 `byTask.available = false` |

### 主会话事件

| 表名 / 路径 | 所有者 | 含义与保留策略 |
| --- | --- | --- |
| `agent_events.data.taskDispatch` | `Workbench` 发起，`AgentRecords` 存储 | 主会话交办记录。`dispatchId` 标识一批，`kind` 区分新建、续接和改派，`taskIds` 记录目标。`sourceText/sourceImageIds/sourceFileContextIds` 用于显式改派。续接的 `targetTaskId/targetRunId` 标识原目标，改派保留原目标并用 `supersedesDispatchId` 关联原交办，`supersededByTaskId` 指向新目标。旧记录可缺轮次。 |
| `agent_events.data.dispatchReceipt` | 仅 `Workbench` 写入 | 每个目标一条，随主会话事件保留。以发起会话、发起轮次、`dispatchId` 和 `taskId` 关联，`sessionId/runId` 指向执行方。`accepted` 表示调度器接收，`failed` 表示未能启动，未创建执行时 `runId` 为空。缺失或损坏的回执显示未确认，不自动重发。后续执行失败、目标删除或改派都不改写原回执。 |

`taskDispatch` 与 `dispatchReceipt` 由宿主写入。接收、执行和验收分别判断。`unknown` 是缺少可靠回执时的展示结果。方案、提问和授权以事件中的 `plan`、`interaction`、`approval` 记录阶段。待办键由宿主投影，重启后由 [Workbench](../src/core/workbench.ts) 重新判断待办是否有效。

## 认知与主动提醒

[认知表](../src/storage/cognition-store.ts)与[提醒表](../src/storage/proactivity-store.ts)独立保存。除 `cognition_meta` 外各表以 `id` 为主键。`created_at`、`updated_at` 分别表示创建与最近更新时间。引用任务或会话的标识用于定位，不能授予访问权限。

| 表名 / 路径 | 所有者 | 含义与保留策略 |
| --- | --- | --- |
| `memory_items` | CognitionRecords | `scope/scope_key/condition` 限定适用范围，`content/origin` 区分内容及明确陈述或推测，`evidence_refs_json` 存依据。`version` 防并发覆盖，`status/expires_at` 控制有效期。过期只改状态，撤回时同事务写入墓碑。 |
| `attention_items` | CognitionRecords | `summary/due_at` 记录关注事项和期限，`linked_task_ids_json/evidence_ref` 记录关联和出处。按 `version` 更新 `status`，过期只标记。 |
| `retraction_tombstones` | CognitionRecords | `topic_fingerprint/summary` 标识撤回主题，`evidence_cutoff_id/session_id/retracted_at` 限定撤回的证据范围和时间，避免从旧依据重新学习。 |
| `cognition_meta` | CognitionRecords | `key` 为主键，`value_json` 按键保存整理水位、最近报告或外部轮询哈希与时间，`updated_at` 记录更新时间。 |
| `commitments` | `ProactivityRecords` | 一次性守约（`summary`/`condition`/`entity_refs_json`/`task_id`/`check_at`/`expires_at`/`status`/`result_summary`）；`entity_refs_json` 中 `mcp:<sourceId>` 指向已配置只读 MCP 信号源，其余引用继续走 `PathBoundaryGuard`；`pending`→`offered`/`resolved_silently`/`unverifiable`/`expired_missed`/`cancelled` 只改状态不删行 |
| `proactive_offers` | `ProactivityRecords` | `category/task_id` 对应类别与关联任务，`title/reason` 解释建议，`surfaced_at/responded_at` 记录展示与回应时间。可忽略请缨（`source_kind`/`dedup_key`/`evidence_fingerprint`/`actions_json`/`preview`/`invalidation_json`/`status`/`expires_at`）；`dismissOnce` 仅按 `dedup_key + evidence_fingerprint` 抑制，失效/归档只改状态。`dreamer_candidates` 仅保留对历史记录的兼容 |
| `proactive_mutes` | `ProactivityRecords` | 类别/实体 `Mute Rule`（`scope_kind`/`scope_key`/`label`/`expires_at`/`revoked_at`）；到期由查询过滤、撤销写 `revoked_at`，永不作用于阻塞型 `Intervention` |

## 用户文件与配置

| 表名 / 路径 | 所有者 | 含义与保留策略 |
| --- | --- | --- |
| `data/pi/settings.json`、`auth.json`、`models*.json` | `PiHost` / `ModelRuntime` | 独立于任务库之外的用户模型与认证状态，严禁清理 |
| `data/external-agents.json` | 宿主 ExternalAgents | 原子替换，权限 `0600`。保存 `codex.enabled`、首次确认共享时间 `codex.consentAcceptedAt`（ISO 时间或 null）、`developerToolOrder`（首位优先，必须含 wick）和 `confirmedProjectPaths`（已确认绝对路径，仅宿主维护）。断开保留顺位和确认记录，不存凭据或探测结果。审批卡及可选授权范围仅在宿主内存中保留至请求失效或决断。Wick 不存持续授权白名单。会话授权和永久规则由 Codex 或对应 MCP 服务管理。 |
| `data/bridge.json` | 主进程 | `0o600` 每浏览器独立授权凭证 |
| `data/screen-settings.json` | `ScreenPreferences` | 独立看屏偏好，`version: 2`。新配置默认开启自动看屏与桌面操控（`autoContextEnabled`、`desktopControlEnabled`），实际能力另受系统权限和角色限制。手动图片默认保存（`ephemeral=false`），读取 v1 时保留原图片偏好，补齐开关并尝试升级。首次写入以 `0o600` 原子替换，损坏时保留原文件并报错 |
| `data/cognition-settings.json` | `CognitionPreferences` | 独立认知与空闲整理偏好，`version: 1`（`enabled` / `dreamerEnabled` / `idleThresholdMinutes` / `maxDreamsPerDay` / `allowOnBattery` / `dreamerModel`）；同目录临时文件 + `rename` 原子替换、`0o600`，损坏时保留原文件并报错 |
| `data/proactivity-settings.json` | `ProactivityPreferences` | v1 保存总开关 `enabled`、`sources`（`internalTasks`、`commitments`、`externalMcp`）、`maxGateCallsPerDay`、最多 10 条只读 `mcpSources`（轮询间隔 15–1440 分钟）。旧文件仅在 `tier=B` 且外部开关为真时保留轮询开关。读取不回写。保存时按外部开关推导 B 或 A，固定 `sources.dreamerCandidates=false`，两项兼容字段均不进入 IPC。同目录临时文件 + `rename` 原子替换、`0o600`，损坏时保留原文件并报错 |
| `data/local-capabilities.json` | `LocalCapabilitiesPreferences` | `version: 1`：`folderGrants[{id,path,addedAt}]`（长期授权）、`commandsEnabled`（默认 `true`）、`externalSkillDirs[{id,path,addedAt}]`、`disabledSkillIds`；串行读改写、同目录临时文件 + `rename`、`0o600`，损坏保留原文件并 `500` |
| `data/mcp-servers.json` | `McpConfigStore` | `version: 1`：每个 Server 的传输定义（`stdio` / `Streamable HTTP`）、启停、单工具禁用集、已信任工具清单缓存与「配置 + 工具清单」SHA-256 指纹；原子 `0o600` 写入 |
| `data/pi/mcp-credentials.json` | `McpConfigStore` | 系统 `safeStorage` 不可用时的隔离凭据块（`version: 1`，`0o600`），只保存 MCP `env` / HTTP Headers 密文或受限于隔离文件的明文块；Renderer、模型与日志永不回传明文 |
| `data/artifacts/<taskId>/` | `LocalFileCapability` / `CommandCapability` | 每个 Task 独立可写受管产物目录（目录 `0o700`、文件 `0o600`）；命令完整日志 `command-<id>.log` 也落在此处；随任务删除，不删除授权目录内的用户文件 |
| `data/backups/<taskId>/` | `LocalFileCapability` | Folder Grant 既有文件首次覆写前的唯一原始副本（`.orig` + `.json`，上限 50 MiB）；对模型与 Seatbelt 子进程完全禁止读写，任务删除时随受管目录隔离清理 |
| `data/skills/<slug>/SKILL.md` | `SkillRegistry` | 应用管理的本机动态技能目录；内置 4 项只读基线优先，其次本机，最后按设置顺序扫描外部只读目录，冲突写结构化诊断 |

### 桌面资料

[MaterialLibrary](../src/electron/material-library.ts) 按来源严格解析后的 JSON 计算 SHA-256，以 `data/materials/<摘要>.json` 保存本机变更。摘要只用来寻址，访问能力由原任务、事件或外部会话决定。未改变 SQLite v11。

| 字段 | 约束 |
| --- | --- |
| `source` | 消息引用含 taskId 和 messageId。截图引用含 taskId、sessionId、eventId 和受管 path。Codex 引用含 externalSessionId 和 dispatchId。每次都回查原来源。 |
| `revision`、`updatedAt` | 首次打开为 0，首次写入从 1 开始，更新时间为 ISO 字符串。主进程串行比较版本号，同目录以 0600 临时文件写入并原子替换，过期写入报冲突。 |
| `text`、`history` | 只有助手草稿存可编辑正文，最多 100000 个 UTF-16 代码单元。历史只存正文变化前的版本号、时间、正文，最多 20 条，保留初稿。恢复正文不会恢复旧批注或改动外部文件。 |
| `notes` | 最多 50 条。正文和可选摘录各限 2000 个 UTF-16 代码单元。图片区域以 0–1 的相对矩形表示，不能越出图片。 |
| `kept` | 第一次保存修改或批注时自动保留。搜索范围为保留项和当前打开的资料。撤下仅从成果列表移除，本地草稿仍能由原消息找回。 |

置顶、专注、布局和选区只在本次窗口内有效。归档会隐藏相应资料，恢复任务后可再打开。删除任务和启动时清理已失去任务的可解析记录。停止跟进的外部简报不能再展示，相关本地批注不会因此自动擦除。搜索不会读取截图内容生成索引。只在明确改写时将所选文本提交给原会话模型，用量记入原会话。

### 会话文件与附件

- `data/browser-tasks/<sessionId>/` 是会话工作目录，存放浏览器截图与持久化的 `screen-<uuid>.<ext>` 原图。`agent_events.data.screenAttachments` 记录来源、类型和相对路径。其中 `picker` 表示用户通过「＋」选取的图片，由主进程标记。临时图片的路径为 null，自动帧始终临时处理。
- `data/sessions/<sessionId>/` 保存 Pi 会话记录，可能含持久化图片的 base64。临时图片写入前替换为占位文本。
- [删除任务](../src/core/workbench.ts)时先隔离上述两类目录。数据库删除失败时回滚，成功后清理。

### `data/voice-settings.json`（v1）

[VoicePreferences](../src/voice/voice-preferences.ts) 持有该文件。读取失败或校验不通过时保留原文件，使用 `DEFAULT_VOICE_SETTINGS`。写入前按 [voiceSettingsSchema](../src/voice/voice-contract.ts) 校验，串行写入同目录 `0600` 临时文件后用 `rename` 原子替换。

| 字段 | 含义 |
| --- | --- |
| `voiceHotkey` | 默认 `RightOption`。可选左 Option、Fn、预设组合键、`disabled` 或 `Custom`。与唤出文字输入的 `window-state.json` 中的 `hotkey` 分开。 |
| `dictationHotkey`、`dictationMode` | 可选。独立听写键支持 `LeftOption`、`RightOption`、`Fn`、`disabled`，省略时禁用。不能与对话键冲突。文字处理默认 `smart`，可选 `raw`。 |
| `recordedVoiceHotkey` | 可选。自定义键的 `accelerator` 和显示名 `label`。单修饰键另存 `keyCode` 与 `modifier`，两者必须同时出现或同时省略。 |
| `sttEngine`、`ttsEngine`、`languageHint`、`downloadMirror` | 识别引擎、播报引擎、语言提示和下载镜像，默认均为 `auto`。 |
| `ttsEnabled`、`ttsSpeed`、`autoSendAfterTranscription` | 默认开启播报和转写后自动发送。默认语速为 1，可设范围为 0.8 至 1.4。 |

原始音频、瞬时字幕、系统权限和当前引导步骤不写入语音偏好。见[热键仲裁](../src/electron/hotkey-arbiter.ts)、[按键监听](../native/macos-helper/main.swift)及[权限检查](../src/electron/permission-readiness.ts)。

### `data/window-state.json`（v3）持久化与迁移约束

`theme` 保存解析出的 `dark` 或 `light`。`followSystem: true` 时跟随系统，新建资料默认跟随，旧配置缺省时保留原选择。`responseMode` 支持 `normal`（缺省）、`focus`、`silent`。`reduceMotion` 保存减少动效偏好，`hotkey/stealth` 保存快捷键与隐身状态，`mainBounds/todoPanelOpen` 保存窗口尺寸位置和任务面板状态。兼容字段包含 `homeTaskId` 与 `suggestionDismissed`。

`DualWindowController`（`src/electron/window-topology.ts`）维护该文件，字段、类型与默认值以同文件中的 `persistedStateSchema` 为单一真源。写入以目录 `0o700`、同目录临时文件 `0o600` + `rename` 原子落为 `version: 3`。迁移与运行态约束：读取 v1/v2 时向后兼容（`visible` 按 `stealth = !visible` 迁移；`x`/`y` 仅读取时成对接受且不再写回，灵动岛位置由显示器工作区顶部派生）；`mainBounds` `resize`/`move` 防抖 `300ms` 后保存并在启动时钳位到可见工作区。
