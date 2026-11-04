# GoalLead架构

本页描述模块边界，不维护任务状态。方向见[PRODUCT](../PRODUCT.md)，需求见[requirements](requirements.md)，具体技术取舍见[整体方案](workspace-refactor.md)，当前指纹与授权见[handoff](../tasks/handoff.md)。

主流 Renderer、构建、测试与交付工具链的迁移记录见[技术栈迁移方案](technology-stack-migration.md)，决策与备选见 [ADR-0005](adr/0005-renderer-stack-migration.md)。React/electron-vite 已接管生产入口，旧 `web/` 与 `scripts/build.mjs` 已删除；Main/Pi Worker 使用 Pino JSONL，Python browser worker 使用同一日志文件输出结构化事件，IPC requestId 与 Renderer 窄错误事件已接通。当前已通过类型检查、生产构建、Vitest 21/21（4 个文件）、Node/Electron 253/253 和两档真实 Electron 94 个场景；最新未签名 `.app`/DMG 打包链与 `package:smoke` 已通过。三份独立审阅已完成并处置 P0/P1；真实模型/账号、Windows、VoiceOver、签名/公证/自动更新、发布 CI 和用户人工验收仍未完成。

## 源码结构与目标执行链

2026-11-03核对当前源码入口：workspace-contract/store/view与Workbench已承载独立任务/配置/参与关系；生产构建只使用 `src/renderer` 的 React 入口，旧 `web/task-workspace.js`、`web/task-detail.js`、旧样式和旧 fixture 已删除。下图同时表达现行设计契约，不能由模块存在推定所有异常路径已验证；逐项缺口只见[todo](../tasks/todo.md)。

```text
首页B运行监视台 / 独立任务页与任务群聊 / Agent配置 / 用量
  → 受信preload与严格Electron IPC
    → Workbench：任务、参与会话、请求/方案、全局执行资格与协作生命周期
      → SQLite：配置、任务、参与关系、消息/轮次/事件、按entry去重的用量
      → 驻留参与会话：Pi推理、显式工具装配、按ID加载skills
        → request_agent：宿主绑定当前任务，串行委派及父子等待/恢复
        → browser_exec：宿主WorkerId/ExecutionId → 本地browser-worker → 独立Chromium
```

| 模块 | 责任 | 边界 |
| --- | --- | --- |
| worker-runtime / worker-local | 执行、取消、超时、关闭、有界结果、最小环境与Profile/进程隔离 | 既有能力保留；不是Python沙箱。 |
| pi-browser-runtime | browser_exec、AbortSignal、结构化browser事件与截图引用 | 既有能力保留，归属改为当前参与会话。 |
| workspace契约/存储 | Task、可复用配置、参与关系、迁移与用量查询 | workspace-contract/store/view；v6事务升级见整体方案。 |
| Workbench / 驻留协议 | 路由、真实等待、方案、暂停、串行协作与全局名额 | 复用请求/方案/执行身份，业务编排与权限归宿主。 |
| 前端工作区 | 跨项目首页、独立任务群聊、真实截图、配置和用量 | React 19 + TypeScript `src/renderer`；electron-vite 构建；旧 DOM 入口已退场。 |
| 诊断日志 | Main/Pi Worker/Python Worker 结构化事件、Renderer 错误事件、IPC requestId、耗时与错误码 | Main/Pi Worker 使用 Pino JSONL，Python 使用 JSONL；Renderer 只上报 event/errorName；敏感字段统一脱敏；Python 事件带 session/executionId。 |
| 只读实时预览 | 同一Chromium帧、单订阅与生命周期 | 已批准但未实现，后续Task12–15，本轮不接入。 |

## 身份与迁移

任务身份、配置身份和参与会话身份分离。配置跨任务复用，参与者保存加入时快照；新任务和首个通用会话事务创建。每个旧Agent原位建立同ID的任务与参与关系，旧会话ID与`agents/<旧ID>/browser`等路径保持不变；新任务与会话分别生成ID。

v5→v6显式事务升级、重复打开幂等、失败回滚；不移动JSONL或修改header/marker，不复制消息、turn、事件、RequestId、PlanId/revision、ExecutionId，不启动模型或自动回答。更早manager/taskGroups历史保留且不猜测为可执行任务。升级后不支持只改user_version降级，回退使用升级前备份。

## 执行与协作

全局最多一个实际执行任务，同任务内串行委派。父会话waiting_child停止推理计时；全部参与者等待人工时让出资格，人工回答和子完成恢复父循环都须重新取得资格。宿主绑定task/project/caller与允许配置，限制循环/深度/次数；不广播、不创建模型指定的任意配置。

暂停、取消和退出覆盖活动委派链并等待实际停止；父取消不能当普通子错误后继续执行，进程崩溃恢复不自动重试。未决请求分别绑定发起会话和RequestId或方案版本，不挤进单一pending字段。

## 依赖与纯模块

`src/electron/main.ts`与preload分别拥有宿主入口/窄接口，renderer不直接加载执行侧SDK。`agent-skill-catalog.ts`和`saved-session-usage.ts`提供目录/持久化entry解析，`agent-skills.ts`与`pi-session.ts`负责SDK工具/会话装配；保持纯解析和运行依赖分离，避免主进程因便利import加载执行侧SDK。资源和正式构建加载仍需对应测试，不能以类型检查替代。

## 工具、skills与用量

工具权限从配置快照显式装配，Manager默认不装配browser_exec。SDK保持noTools=builtin和空扩展/自动发现策略；skills只读有限宿主管理目录的已绑定ID，不接受模型路径或在线安装。

用量从SDK已持久化entry提取，在turn_end/prompt finally补送；sessionId+entryId唯一去重，失败取消也结算，恢复可补齐。累计sessionStats不重复当增量；文本事件截断不截断usage。宿主附加任务/项目/配置/模型归因。任务删除后保留消耗统计，缺失显示未采集，金额不等于账单。

## 浏览器与安全

每个参与会话的browser-worker独立目录/Profile，一个worker串行执行；取消当前ExecutionId与关闭worker分别处理。进程参数、环境与路径由宿主固定，Python经stdin传递，输出与截图有界，清理只针对自己启动的资源。

完整Python有当前OS用户权限；Profile和最小环境不是文件/网络隔离，不连接真实Chrome或转发模型凭证。renderer不获得任意文件/CDP/浏览器输入能力。截图仅可读取当前项目、任务、参与会话及登记事件对应PNG，realpath、目录包含关系与10MiB上限保留。

后续实时帧瞬态、不写SQLite，严格绑定任务/会话/订阅；单预览、切换/隐藏/关闭停流，无Input.dispatch或DOM执行。Docker、任务间并行、其他worker、真实账号和远程执行单独设计，本轮不预留无效选项。

## 验证

迁移/存储、驻留生命周期、严格IPC与实际renderer分层验证，再以受控Pi驱动真实合成网页贯通。实际Electron检查1500×960和1024×720；当前 React 双窗口矩阵94个场景通过。自动检查、独立Agent审阅和用户验收分别记录，不能用自动矩阵代替人工验收。历史与当前证据见[validation](validation.md)，当前任务状态只见[todo](../tasks/todo.md)。
