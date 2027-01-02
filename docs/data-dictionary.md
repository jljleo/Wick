# Wick 数据字典

覆盖 V1 任务库 v11、V2 Home 库 v1 和宿主管理的持久化文件。`taskId` 关联内置任务，`sessionId` 标识参与会话，`runId` 标识一次执行。旧任务可以关联多个会话，发起交办和实际执行的轮次分开记录。下文用 `表.data.属性` 表示 JSON 路径。修改字段、外键、兼容读取或删除策略时，随实现同步本页并核对历史数据测试。

## Wick V2 模型资料

M1 使用当前 V2 资料目录的 `pi/`，不读取下文 V1 的 `data/pi/` 或 SQLite。终端为 `Wick V2 Preview`，独立包为 `Wick V2 Dev`，烟测仅用本次临时目录。目录权限为 0700，文件权限为 0600。主进程通过临时文件和原子替换写入。文件损坏时保留原件，界面只报告类别。

| 文件 | 所有者与内容 | 保留和失效 |
| --- | --- | --- |
| `selection.json` | [模型宿主](../v2/main/models.ts) 保存 `null` 或联合键 `providerId`、`modelId` 和可选 `thinkingLevel`。推理档位取 Pi 支持的值，不支持推理时省略 | 首次为空。改选时替换，断开默认服务商时清空。模型失效保留原选择并提示。档位失效时按 medium 映射修复并提示 |
| `connections/<providerId>.json` | [Pi 凭据存储](../v2/pi/accounts.ts) 保存单个连接的 `version` 随机 UUID、`credential` 和可选的 `catalog`、`disabledModelIds`（停用的模型 ID，缺省全部启用）、`reconnect: true`。文件名仅取已准入服务商 ID | 确认凭据失效时标记需重连，公共目录刷新和重启均保留标记。重新连接成功后原子更换凭据和代次，清除标记、原目录和停用名单。刷新目录和 Pi 轮换令牌均保留停用名单。断开时用 `null` 替换整份内容 |
| `credential` | [认证准入](../v2/pi/admission.ts) 校验 Pi 原值。API Key 保存 `type=api_key`、`key`，Cloudflare 还保存 `env.CLOUDFLARE_ACCOUNT_ID` 和网关所需的 `CLOUDFLARE_GATEWAY_ID`。OAuth 保存 `type=oauth`、`access`、`refresh`、过期毫秒 `expires` 以及服务商所需的 `clientId`、`scopes`、`gateway` 或 `scope` | 仅供宿主侧 Pi 登录、刷新和调用使用。凭据为受文件权限保护的明文。禁止交给渲染层、日志和验收材料 |
| `catalog[]` | [Pi 目录适配](../v2/pi/catalog.ts) 保存可见图片输入模型的 `id`、`name`、`api`、`baseUrl`、`reasoning`、`thinkingLevelMap`、`maxTokens`、`contextWindow` 和可选的 `cost`（输入、输出、缓存读写及可选图片输出、分档价格）。旧缓存无价格时沿用 SDK 值。模型 ID、地址和适配器须匹配同一内置图片模型 | 成功刷新后写入，空数组表示无可用模型。网络失败保留同一代的目录。Pi 的原始 ModelsStore 和运行时快照仅在单次操作内存中存在 |
| `device-id.json` | 主进程在首次 OpenAI 账号登录时生成的安装 UUID 字符串 | 仅在同一 V2 资料目录内复用，断开服务商后保留 |

认证步骤、测试结果和在途操作只存于内存。重启不自动发送测试文字，也不产生 Home 记录。

## Wick V2 Home

M2 在同一份 V2 资料目录内分别保存产品记录和 Pi 上下文。两处都有明文，包含未发布一轮的原话。请勿分享真实资料目录。仅主进程的 [HomeStore](../v2/main/home-store.ts) 写 `home.sqlite`。首次在同目录独占创建权限为 0600 的临时文件，在事务内建表并设 `PRAGMA user_version=1`，提交并关闭后再改名为正式库。初始化中被强制终止可能留下 `.new` 文件，重启不会使用该文件。已有库只接受版本 1。M3 打开旧库时仅在缺列时向 `home` 添加 `input_captions INTEGER NOT NULL DEFAULT 0` 和 `voice_key TEXT NOT NULL DEFAULT 'left_option'`，版本号不变，不重建已有表。外键限制删除，无级联。重启、换模、断开账号、停止执行和压缩均保留历史与用量。M2 没有删除入口。

| 表 | 列、关联和写入时机 |
| --- | --- |
| `home` | 唯一行 `singleton=1`，`id` 为本资料的 Home UUID，也用作 Pi 会话 ID。`has_file` 表示重开时必须找到对应文件。整数开关 `voice`、`captions`、`input_captions` 分别控制自动朗读、回答字幕和输入字幕，初值为 1、0、0。临时转写不落库。`voice_key` 保存已校验的语音快捷键，例如 `left_option`、`Control+Shift+V` 或 `left_control+left_option`。纯修饰组合按 Control、Option、Shift、Command 排序，同类键左侧在前。只保存最终键位。旧库如有 `keep_warm` 列则原样保留，应用忽略其值 |
| `executions` | `id` 为执行 UUID。`selection` 固定本轮选择的 JSON，字段同上文 `selection.json`，不可为空。`connection_version` 为连接代次，不含凭据。`status` 为 running、completed、failed、stopped 或 interrupted。部分唯一索引 `one_home_run` 只允许一个 running。异常重开时遗留的 running 转为 interrupted。`error` 为可空的[错误分类](../v2/core/home.ts)，不保存服务商原始错误。为兼容旧版，新增细分类在 SQLite 中仍记为 `model`、`limited` 或 `offline`。当前 HomeStore 按执行 ID 在内存中保留最近 40 次细分类，关闭后清空 |
| `executions` 的恢复与覆盖 | `start_position` 保存旧版执行前的检查点 JSON。文件未写入时 `kind=unwritten`，空分支为 `empty`，已有末条记录时为 `leaf` 并带条目 ID `entry`。新执行留空。`restored=1` 表示执行已完成或无需再恢复。`restore_entry` 指向 Pi 状态条目或旧版回退标记。正常完成和旧版已越过的未投递轮次都留空。`covered` 为正式回答覆盖的有序输入数，发布前为 0 |
| `messages` | `seq` 为全局递增的整数主键和历史分页游标，`id` 是消息 UUID，`run_id` 外键指向执行。`text` 为原文，`time` 为宿主写入的 Unix 毫秒。`role=user`、`source=text` 的消息用唯一 `operation_id` 防止重复提交，`ordinal` 从 1 起按执行递增。相同文字的新提交有自己的标识。正式回答为 assistant、home，操作标识为空，序号为 0。`(run_id, ordinal)` 唯一，限制每轮只有一个回答 |
| `messages` 的 Pi 关联 | `entry_id` 对应实际 Pi 消息条目，非空值唯一。待投递时为空，恢复时也可补记。`requested` 标识该输入已进入正式推理请求，摘要不置位。发出回答请求前，在同一事务核对末条输入序号并置位。没有新增输入时拒绝重复推理。仅当主进程核对本次执行的请求前缀、工具调用和结果后，允许同一组输入继续工具轮，不重复置位。若 Pi 同时接收了插话，仍须核对并标记新增输入。主进程核对磁盘回答和有序输入，再在同一事务中写回答、覆盖数与完成状态。用户消息在历史中沿用所属执行的状态 |
| `usage_records` | `request_id` 为模型调用 UUID 主键，重复回报只计一次。`run_id` 外键指向执行。新请求的 `kind` 为 `answer`（含插话续推、历史截图回查与上限收敛的后续请求，各次使用独立请求 ID）或 `handoff`（摘要）。原库中历史 `cache_warm` 用量保留，不再新增。`time` 为记账的 Unix 毫秒。失败或停止不回滚已收到的用量。M1 连接测试不写入此表 |
| `usage_records.usage` | [用量 JSON](../v2/core/home-protocol.ts) 含 input、output、cacheRead、cacheWrite、totalTokens，可选 reasoning、imageOutput、cacheWrite1h。`cost` 记录 input、output、cacheRead、cacheWrite、total 及可选 totalFromProvider。费用可能由 SDK 按目录估算，结算以供应商为准 |

M3 语音输入仍以最终转写作为 `source=text` 写入。语音原音不保存。新发文字与语音的截图按 `messages.id` 存在主进程内存中，编号由 `S` 加 `messages.seq` 得到，可跳号。最近 32 个截图名额按先入先出保留，等待中和采集失败也占位。主进程按消息条目添加编号标记，仅在本次执行的模型请求中附图。截图像素不进入 Home 进程、Pi JSONL、SQLite、日志或摘要。工具调用与纯文字结果只随 Pi 会话保存，可参与摘要。SQLite 保留用户消息、正式回答、执行状态和用量。内存容量与释放时机见[看屏说明](../v2/README.md#按消息查看屏幕)。

### 回答失败通知

签名开发包的[主进程](../v2/main/failure-notice.ts)在首次收到通知显示事件后，在 V2 资料目录创建空文件 `failure-notifications`（0600），随资料保留。该标记仅用于决定重开时是否尝试恢复通知点击，不能证明当前已授权。macOS 管理通知的保留和清除。通知标识为 `wick-v2-failure:<runId>`，标题和正文固定，不含提问、模型或原始报错。Wick 不另存通知列表。

### Pi 会话文件

仅 [Home 进程](../v2/pi/home.ts) 通过 Pi 1.12.0 写 `home/<时间>_<Home UUID>.jsonl`。文件头 `type=session`、`version=3`，`id` 和 `cwd` 必须分别匹配本库与所属目录。每行条目以 `id`、`parentId` 形成分支，保留时间戳。主进程在发布前只读核对磁盘上的末条有效回答。忽略不同 ID 的文件。同一 ID 有多个文件、身份错配、必要文件缺失或最新记录无法确认时保留原件，停止续聊。规则见[会话恢复](../v2/pi/transcript.ts)和[尾记录校验](../v2/pi/session-file.ts)。

- `message` 保存 Pi 消息，含用户输入、助手候选和用量。失败候选的 `errorMessage` 可包含 Wick 识别的错误分类，不写入服务商原始报错。模型、思考档位变更分别使用 `model_change`、`thinking_level_change`。Pi 可保留一次成功执行中的旧候选，界面和播报只认 SQLite 正式回答。
- 助手消息的 `api` 和 `model`（`providerId/modelId`）标识来源。回放结构化消息时保留这两个字段，来源缺失或不匹配时不复用签名。助手 `stopReason=toolUse` 时，`content` 可含 `text`、`thinking`、`toolCall` 及供应商签名。调用保留 `id`、`name=view_screen`、`arguments` 等字段。`role=toolResult` 通过 `toolCallId` 对应调用，含 `toolName`、纯文字 `content` 和 `isError`。工具编号与文字可随历史和摘要保留，不授予再次读取图片的权限。恢复时拒绝含图片块的记录。最终回答仍须为 `stopReason=stop`。
- `custom` 的 `customType=wick.delivery` 时，`data` 含 `runId` 和用户消息 `id`，在本分支按顺序关联实际用户条目。旧版 `wick.restore` 保存 `runId` 和 `before`（同执行前检查点）。同一执行最多一个回退标记，父条目须与检查点一致。确认旧回退时，已投递输入的 `entry_id` 仍指向原分支，未投递的输入可留空。这两种标记不进入模型正文。
- `custom_message` 的 `wick.outcome` 用 `details.runId` 关联执行，`content` 只陈述停止、失败或中断事实。Pi 将其加入模型上下文。界面从 SQLite 读取状态。对停止、失败或中断执行中的每条助手候选和工具结果，`context_edit` 用 `targetId` 指向原条目，`replacement=null` 将它从模型上下文移除。
- `compaction` 由 Pi 生成，包含摘要 `summary`、保留起点 `firstKeptEntryId` 和压缩前估算 `tokensBefore`。保留旧摘要、`usage` 及原始消息。正式记账只走主进程。

输入草稿、渲染确认、播放队列、字幕展示状态和音频只在内存中保存。重开时不重发历史，不续播。

## 数据库与迁移

[Store](../src/storage/store.ts) 管理 `tasks.sqlite`，以 `PRAGMA user_version` 记录版本。迁移不重建或清空 `usage_records`，不动 `data/pi/*`。

- 空库在一个事务内建立 v11 的全部表和索引。高于目标版本的库拒绝打开（`UserError 409`），原文件不变。
- v8 至 v10 从当前版本起按序升级，依次增补认知（v9，4 张表）、主动提醒（v10，3 张表）、外部账本（v11，2 张表）及其索引。内置步骤共用一个事务，失败全部回滚。
- 自定义迁移按连续相同的 `foreignKeysOff` 分组，只在事务外切换外键模式。每组提交前执行 `PRAGMA foreign_key_check` 并更新版本。失败只回滚当前组，下次从上次提交的版本继续。

## 外部会话与交办

[ExternalSessionRecords](../src/storage/external-session-store.ts) 由宿主独占写入。两表的 `id` 为 Wick UUID 主键，`created_at` / `updated_at` 记录 ISO 创建和更新时间。停止跟进、断开和删除内置任务均保留账本。仅删除登记行会通过外键级联删除对应交办，不触碰原生文件。两表不占内置任务配额，不保存原生对话全文、图片、凭据或工具日志。

Main 发起的初次交办和补充以主会话轮次 UUID 作为交办 ID。同一请求重放复用原轮次及其宿主状态事件中的回执，账本中的执行状态可继续推进。目录确认沿用现有用户输入事件，候选和手填目录均由宿主校验。

| 表 | 列与含义 |
| --- | --- |
| `external_sessions` | `provider` 固定为 codex，与原生线程 `external_thread_id` 联合唯一。`project_path` 为用户确认的项目目录或无目录线索时 Codex 返回的默认工作目录，不能据此推断用户已授权该目录，`title` 为标题。`follow_state` 为 following / stopped。`last_known_status` 为最后确认的 idle / running / waiting_external / completed / failed / interrupted / unreachable。`active_turn_id`、`last_verified_turn_id`、`last_notified_turn_id` 分别为活跃、最近核对和最近提醒的原生轮次，未知时为空。 |
| `external_dispatches` | `external_session_id` 指向登记表 id（ON DELETE CASCADE）。`home_run_id` 记录发起交办的主会话轮次。灵动岛直接补充时没有主会话轮次，普通消息使用该次投递 ID。旧 `verify_mobile:` 前缀记录仍可读，运行时标记 `retryUnavailable`，禁止重投。`kind` 为 initial / supplement / evidence_followup。`user_raw_text` 保存当轮原话与限制。`delivery_mode` 为 started / appended_current_turn / queued_next_turn，`receipt_state` 为 queued / accepted / running / completed / failed / unknown。写入协议前先记 unknown，未确认禁止自动重发。投递 ID 对应原生用户消息 clientId。手动重投另建记录，沿用原 home_run_id 和原话，不将截图及附件写入账本。拒绝某个审批不会改写排队中的补充。当前轮失败、中断或恢复后无法安全出队的补充转为 failed，保留原话供用户决定是否再发。canOpenNative、待决请求、可授予权限和问题草稿仅在运行时使用，不写入账本。withContext 为仅运行时的现场可用标记，现场自首次投递起最多保留 5 分钟，重投不续期，重启后不可恢复。`external_turn_id` 为已确认绑定轮次，未绑定为空。`verification_json` 由宿主在完成时写入该轮首条交办，未核对为空。无追问时快照与核对、提醒水位同事务提交。有追问时先同步写快照和追问占位，收尾时再同步更新快照、追问状态和两项水位。随交办删除。 |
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
| `usage_records` | `WorkspaceRecords` | 无外键快照表，按 `session_id + entry_id` 去重。写侧传入 `UsageOwnerSnapshot`，查询时左连接活跃任务标题。任务删除或库迁移时保留全部用量，包括旧版 `cognition:dreamer` 和 `proactivity:gate` 两类记录（`byTask.available = false`）。 |

### 主会话事件

| 表名 / 路径 | 所有者 | 含义与保留策略 |
| --- | --- | --- |
| `agent_events.data.taskDispatch` | `Workbench` 发起，`AgentRecords` 存储 | 主会话交办记录。`dispatchId` 标识一批，`kind` 区分新建、续接和改派，`taskIds` 记录目标。`sourceText/sourceImageIds/sourceFileContextIds` 用于显式改派。续接的 `targetTaskId/targetRunId` 标识原目标，改派保留原目标并用 `supersedesDispatchId` 关联原交办，`supersededByTaskId` 指向新目标。旧记录可缺轮次。 |
| `agent_events.data.dispatchReceipt` | 仅 `Workbench` 写入 | 每个目标一条，随主会话事件保留。以发起会话、发起轮次、`dispatchId` 和 `taskId` 关联，`sessionId/runId` 指向执行方。`accepted` 表示调度器接收，`failed` 表示未能启动，未创建执行时 `runId` 为空。缺失或损坏的回执显示未确认，不自动重发。后续执行失败、目标删除或改派都不改写原回执。 |

`taskDispatch` 与 `dispatchReceipt` 由宿主写入。接收、执行和验收分别判断。`unknown` 是缺少可靠回执时的展示结果。方案、提问和授权以事件中的 `plan`、`interaction`、`approval` 记录阶段。待办键由宿主投影，重启后由 [Workbench](../src/core/workbench.ts) 重新判断待办是否有效。

## 个人偏好与历史记录

[偏好表](../src/storage/cognition-store.ts)和[旧提醒表](../src/storage/proactivity-store.ts)沿用原结构。仅 `memory_items` 和 `retraction_tombstones` 参与个人偏好。其余表为兼容旧库保留，停止读写和调度。除 `cognition_meta` 外各表以 `id` 为主键。任务或会话标识不授予访问权限。

| 表名 / 路径 | 所有者 | 含义与保留策略 |
| --- | --- | --- |
| `memory_items` | CognitionRecords | 仅展示、注入和修改 `scope=global`、`origin=explicit`、`status=active` 且未过期的偏好。旧的 `scope_key/condition/expires_at` 保留。新记录仅写全局内容 `content` 和出处 `evidence_refs_json`，`version` 防止覆盖并发修改。撤回时同事务写入墓碑。 |
| `attention_items` | 历史 | `summary/due_at` 为关注事项和期限，`linked_task_ids_json/evidence_ref` 记录关联与出处，`version/status` 记录版本与状态。 |
| `retraction_tombstones` | CognitionRecords | `topic_fingerprint/summary` 标识撤回主题，`evidence_cutoff_id/session_id/retracted_at` 限定撤回的证据范围和时间，避免从旧依据重新学习。 |
| `cognition_meta` | 历史 | `key` 为主键，`value_json` 按键保存整理水位、最近报告或外部轮询哈希与时间，`updated_at` 记录更新时间。 |
| `commitments` | 历史 | `summary/condition/entity_refs_json/task_id` 记录一次性复查的内容和关联对象，`check_at/expires_at/status/result_summary` 记录时间和结果。待处理行不再触发复查。 |
| `proactive_offers` | 历史 | `category/task_id/source_kind` 为来源，`title/reason/preview/actions_json` 为建议和操作，`dedup_key/evidence_fingerprint/invalidation_json` 为去重和失效依据，`status/expires_at/surfaced_at/responded_at` 为状态及时间。 |
| `proactive_mutes` | 历史 | `scope_kind/scope_key/label` 为静音范围和名称，`expires_at/revoked_at` 为到期和撤销时间。 |

## 用户文件与配置

看屏、个人偏好、本地能力和语音偏好分别排队写入，通过[同目录临时文件](../src/storage/settings-file.ts)（`0o600`）和 `rename` 原子替换。缺文件时使用默认值。读取失败或内容无效时保留原文件，语音回退到默认值，其余三类报错（500）。

| 表名 / 路径 | 所有者 | 含义与保留策略 |
| --- | --- | --- |
| `data/pi/settings.json`、`auth.json`、`models*.json` | `PiHost` / `ModelRuntime` | 独立于任务库之外的用户模型与认证状态，严禁清理 |
| `data/external-agents.json` | 宿主 ExternalAgents | 原子替换，权限 `0600`。保存 `codex.enabled`、首次确认共享时间 `codex.consentAcceptedAt`（ISO 时间或 null）、`developerToolOrder`（首位优先，必须含 wick）和 `confirmedProjectPaths`（已确认绝对路径，仅宿主维护）。断开保留顺位和确认记录，不存凭据或探测结果。审批卡及可选授权范围仅在宿主内存中保留至请求失效或决断。Wick 不存持续授权白名单。会话授权和永久规则由 Codex 或对应 MCP 服务管理。 |
| `data/bridge.json` | 主进程 | `0o600` 每浏览器独立授权凭证 |
| `data/screen-settings.json` | `ScreenPreferences` | v2 默认开启自动看屏和桌面操控（`autoContextEnabled`、`desktopControlEnabled`），仍受系统权限和角色限制。手动图片默认保存（`ephemeral=false`）。读取 v1 时保留图片偏好，补齐开关并尝试升级 |
| `data/cognition-settings.json` | `CognitionPreferences` | v1 只使用 `enabled`。切换时保留旧文件中的其他字段，不将其传给页面或模型。 |
| `data/proactivity-settings.json` | 历史 | 旧提醒开关、来源、调用预算和 MCP 轮询配置仅留在磁盘，应用不再读取或写入。 |
| `data/local-capabilities.json` | `LocalCapabilitiesPreferences` | v1 保存长期授权 `folderGrants[{id,path,addedAt}]`、`commandsEnabled`（默认 `true`）、`externalSkillDirs[{id,path,addedAt}]` 和 `disabledSkillIds` |
| `data/mcp-servers.json` | `McpConfigStore` | `version: 1`：每个 Server 的传输定义（`stdio` / `Streamable HTTP`）、启停、单工具禁用集、已信任工具清单缓存与「配置 + 工具清单」SHA-256 指纹；原子 `0o600` 写入 |
| `data/pi/mcp-credentials.json` | `McpConfigStore` | 系统 `safeStorage` 不可用时的隔离凭据块（`version: 1`，`0o600`），只保存 MCP `env` / HTTP Headers 密文或受限于隔离文件的明文块；Renderer、模型与日志永不回传明文 |
| `data/artifacts/<taskId>/` | `LocalFileCapability` / `CommandCapability` | 每个 Task 独立可写受管产物目录（目录 `0o700`、文件 `0o600`）；命令完整日志 `command-<id>.log` 也落在此处；随任务删除，不删除授权目录内的用户文件 |
| `data/backups/<taskId>/` | `LocalFileCapability` | Folder Grant 既有文件首次覆写前的唯一原始副本（`.orig` + `.json`，上限 50 MiB）；对模型与 Seatbelt 子进程完全禁止读写，任务删除时随受管目录隔离清理 |
| `data/skills/<slug>/SKILL.md` | `SkillRegistry` | 内置资料研究、独立审阅优先，其次本机，再按配置顺序扫描外部目录。旧内置 ID `browser-use`、`planning` 的同名文件继续跳过并提示更换 ID，避免升级后静默启用。 |

### 桌面资料

[MaterialLibrary](../src/electron/material-library.ts) 按来源严格解析后的 JSON 计算 SHA-256，以 `data/materials/<摘要>.json` 保存本机变更。摘要只用来寻址，访问能力由原任务、事件或外部会话决定。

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

[VoicePreferences](../src/voice/voice-preferences.ts) 使用 `DEFAULT_VOICE_SETTINGS`，写入前按 [voiceSettingsSchema](../src/voice/voice-contract.ts) 校验。

| 字段 | 含义 |
| --- | --- |
| `voiceHotkey` | 默认 `RightOption`。可选左 Option、Fn、预设组合键、`disabled` 或 `Custom`。与唤出文字输入的 `window-state.json` 中的 `hotkey` 分开。 |
| `dictationHotkey`、`dictationMode` | 可选。独立听写键支持 `LeftOption`、`RightOption`、`Fn`、`disabled`，省略时禁用。不能与对话键冲突。文字处理默认 `smart`，可选 `raw`。 |
| `recordedVoiceHotkey` | 可选。自定义键的 `accelerator` 和显示名 `label`。单修饰键另存 `keyCode` 与 `modifier`，两者必须同时出现或同时省略。 |
| `sttEngine`、`ttsEngine`、`languageHint`、`downloadMirror` | 识别引擎、播报引擎、语言提示和下载镜像，默认均为 `auto`。 |
| `ttsEnabled`、`ttsSpeed`、`autoSendAfterTranscription` | 默认开启播报和转写后自动发送。默认语速为 1，可设范围为 0.8 至 1.4。 |

原始音频、瞬时字幕、系统权限和当前引导步骤不写入语音偏好。见[热键仲裁](../src/electron/hotkey-arbiter.ts)、[按键监听](../native/macos-helper/main.swift)及[权限检查](../src/electron/permission-readiness.ts)。

### `data/window-state.json`（v3）持久化与迁移约束

[DualWindowController](../src/electron/window-topology.ts) 按 `persistedStateSchema` 读取配置，在 `0o700` 目录内用 `0o600` 临时文件和 `rename` 原子替换。

- `theme` 保存 `dark` 或 `light`。新配置默认跟随系统（`followSystem=true`）。旧版 v2/v3 缺少该字段时保留原主题。`responseMode` 可选 `normal`（默认）、`focus`、`silent`，`reduceMotion` 控制减少动效。
- `hotkey` 和 `stealth` 保存快捷键和隐身状态。v1/v2 的 `x`、`y` 必须同时提供或同时省略，不再写回。v2 按 `stealth = !visible` 迁移。[灵动岛位置](../src/electron/island-machine.ts)由屏幕决定，刘海屏贴物理顶边，普通屏贴工作区顶边。
- `mainBounds` 保存主窗位置和大小。移动或缩放停止 300 毫秒后保存，启动时限制在可见工作区。`todoPanelOpen` 保存任务面板状态，`homeTaskId`、`suggestionDismissed` 用于兼容旧配置。
