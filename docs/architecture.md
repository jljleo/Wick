# GoalLead架构

2026-11-02，首页A与任务工作区重构执行中。产品方向由[PRODUCT](../PRODUCT.md)定义，具体迁移与运行设计由[整体方案](workspace-refactor.md)定义；本页描述模块边界，不维护任务勾选或另一份验收状态。

## 当前基线与目标

基线`73d18829ccdb28e8898950448f30af0f8a5d9f48`已有Pi、SQLite、受信Electron IPC、本地browser-worker、群聊/待办、动态问答和持续澄清。旧界面仍把任务映射到Agent记录；新Task/AgentDefinition/TaskParticipant、协作、skills与用量工作区按R1–R8实施，不能当作全部已接入。

```text
首页A / 独立任务页与任务群聊 / Agent配置 / 用量
  → 受信preload与严格Electron IPC
    → Workbench：任务、参与会话、请求/方案、全局执行资格与协作生命周期
      → SQLite：配置、任务、参与关系、消息/轮次/事件、按entry去重的用量
      → 驻留参与会话：Pi推理、显式工具装配、按ID加载skills
        → request_agent：宿主绑定当前任务，串行委派及父子等待/恢复
        → browser_exec：宿主WorkerId/ExecutionId → 本地browser-worker → 独立Chromium
```

| 模块 | 责任 | 状态边界 |
| --- | --- | --- |
| worker-runtime / worker-local | 执行、取消、超时、关闭、有界结果、最小环境与Profile/进程隔离 | 既有能力保留；不是Python沙箱。 |
| pi-browser-runtime | browser_exec、AbortSignal、结构化browser事件与截图引用 | 既有能力保留，归属改为当前参与会话。 |
| workspace契约/存储 | Task、可复用配置、参与关系、迁移与用量查询 | R1/R3；新表与v6事务升级见整体方案。 |
| Workbench / 驻留协议 | 路由、真实等待、方案、暂停、串行协作与全局名额 | R2/R4扩展，复用请求/方案/执行身份。 |
| 前端工作区 | 跨项目首页、独立任务群聊、真实截图、配置和用量 | R5/R6；设置/认证模块保留。 |
| 只读实时预览 | 同一Chromium帧、单订阅与生命周期 | 已批准但未实现，后续Task12–15，本轮不接入。 |

## 身份与迁移

任务身份、配置身份和参与会话身份分离。配置跨任务复用，参与者保存加入时快照；新任务和首个通用会话事务创建。每个旧Agent原位建立同ID的任务与参与关系，旧会话ID与`agents/<旧ID>/browser`等路径保持不变；新任务与会话分别生成ID。

v5→v6显式事务升级、重复打开幂等、失败回滚；不移动JSONL或修改header/marker，不复制消息、turn、事件、RequestId、PlanId/revision、ExecutionId，不启动模型或自动回答。更早manager/taskGroups历史保留且不猜测为可执行任务。升级后不支持只改user_version降级，回退使用升级前备份。

## 执行与协作

全局最多一个实际执行任务，同任务内串行委派。父会话waiting_child停止推理计时；全部参与者等待人工时让出资格，人工回答和子完成恢复父循环都须重新取得资格。宿主绑定task/project/caller与允许配置，限制循环/深度/次数；不广播、不创建模型指定的任意配置。

暂停、取消和退出覆盖活动委派链并等待实际停止；父取消不能当普通子错误后继续执行，进程崩溃恢复不自动重试。未决请求分别绑定发起会话和RequestId或方案版本，不挤进单一pending字段。

## 工具、skills与用量

工具权限从配置快照显式装配，Manager默认不装配browser_exec。SDK保持noTools=builtin和空扩展/自动发现策略；skills只读有限宿主管理目录的已绑定ID，不接受模型路径或在线安装。

用量从SDK已持久化entry提取，在turn_end/prompt finally补送；sessionId+entryId唯一去重，失败取消也结算，恢复可补齐。累计sessionStats不重复当增量；文本事件截断不截断usage。宿主附加任务/项目/配置/模型归因。任务删除后保留消耗统计，缺失显示未采集，金额不等于账单。

## 浏览器与安全

每个参与会话的browser-worker独立目录/Profile，一个worker串行执行；取消当前ExecutionId与关闭worker分别处理。进程参数、环境与路径由宿主固定，Python经stdin传递，输出与截图有界，清理只针对自己启动的资源。

完整Python有当前OS用户权限；Profile和最小环境不是文件/网络隔离，不连接真实Chrome或转发模型凭证。renderer不获得任意文件/CDP/浏览器输入能力。截图仅可读取当前项目、任务、参与会话及登记事件对应PNG，realpath、目录包含关系与10MiB上限保留。

后续实时帧瞬态、不写SQLite，严格绑定任务/会话/订阅；单预览、切换/隐藏/关闭停流，无Input.dispatch或DOM执行。Docker、任务间并行、其他worker、真实账号和远程执行单独设计，本轮不预留无效选项。

## 验证

迁移/存储、驻留生命周期、严格IPC与实际renderer分层验证，再以受控Pi驱动真实合成网页贯通。实际Electron检查1500×960和1024×720，自动检查、独立Agent审阅和用户验收分别记录。历史与当前证据见[validation](validation.md)，当前任务状态只见[todo](../tasks/todo.md)。
