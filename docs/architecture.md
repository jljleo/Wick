# CodeLead 当前架构

> 本页描述当前模块、数据流和安全边界。产品定位见 [PRODUCT](../PRODUCT.md)，稳定需求见 [requirements](requirements.md)，身份与行为协议见 [任务工作区规格](group-workspace-spec.md)，当前 schema 见 [数据字典](data-dictionary.md)。方向决定见 [ADR-0008](adr/0008-supervised-browser-workbench.md)。

## 应用结构

```text
Electron Main（可信宿主）
  ├─ Preload：严格 typed IPC
  ├─ Workbench：Task 生命周期、单一 Browser Agent 执行、待办、归档/删除
  ├─ SQLite schema v9：原 Task/Session/历史 + REQ-030 基础记录（F1 已通过基础验收）
  └─ Pi Session
       ├─ browser_exec ─────→ Browser Worker → Browser Use CLI → Chromium/Profile
       ├─ submit_plan
       ├─ request_user_input
       └─ load_skill

React Renderer（不可信呈现边界）
  ├─ AppRail：新建、搜索、状态筛选、当前/活跃/历史/已归档 Task
  ├─ TaskSpacePage：单张 Browser Agent 卡片与聚焦检查
  ├─ TaskSpaceConversation：任务消息、待办、成果和 Composer
  ├─ TaskDetailDialog：重命名、归档/取消归档、删除和完整记录
  └─ UsagePage / SettingsDialog
```

- 应用直接显示当前有效 Task Space；`shell.ts` 只恢复导航状态，不启动或恢复执行。
- 每个 Task 在创建事务中固定生成一个 Browser Agent 参与 Session。没有项目、目录、Agent Definition、角色选择或添加 Agent 路径。
- `Task → Session → Run` 继续分离：Task 是用户工作对象，Session 是 Pi 会话身份，Run 由 `agent_turns` 中的一次执行记录表达。
- Task Space 仍按参与者 Session 构建卡片和定向消息路径，但既有创建入口只写入一张 Browser Agent 卡片。未来扩展参与者不能把当前单卡 UI 当作已经支持多 Agent。

## 模块职责

| 模块 | 当前负责什么 |
| --- | --- |
| `src/electron/main.ts` / `preload.ts` / `ipc-actions.ts` | 可信进程入口、严格 IPC 与 Bridge；不向 Renderer 暴露文件系统、任意 CDP 或任意进程能力 |
| `src/workbench.ts` | Task 创建、发送、暂停/取消、介入、任务级停止、归档/取消归档、删除与全局忙状态 |
| `src/workspace-contract.ts` / `workspace-store.ts` / `workspace-view.ts` | Task 与 Participant 契约、事务创建、视图聚合、用量快照和任务生命周期存储 |
| `src/agent-contract.ts` / `agent-store.ts` | Browser Agent Session、Message、Turn、Event 的契约与持久化 |
| `src/browser-contract.ts` / `browser-execution-store.ts` | REQ-030 七类严格动作与宿主身份、控制/绑定/目标/动作记录、Task 预算/操作的单片有限许可基础，以及由 Store 统一执行的 v8→v9 增量迁移；F1 已通过基础验收，未装配进 Pi/worker 执行链 |
| `src/pi-session.ts` / `pi-host.ts` / `pi-browser.ts` | Pi Session、固定工具装配、Browser Tool、方案与人工请求 |
| `src/worker-local.ts` / `workers/browser/` | Browser Use CLI、独立 Chromium Profile、执行、取消、截图与资源清理 |
| `src/renderer/` | React 19 + TypeScript；shadcn/ui 源码组件、语义 CSS、TanStack Query、Zustand；Dockview 仅用于 Agent 聚焦 |
| 日志与诊断 | Main/Pi Worker Pino JSONL、Python Worker 结构化日志、IPC requestId、有界 Renderer 错误事件 |

## 身份与执行

- `workspace_tasks.id` 是导航身份；`task_participants.task_id + session_id` 证明 Session 属于 Task；Message、Turn、Event 和截图引用以 `agentId/sessionId` 与可选 `runId` 归属。
- 宿主在处理消息、人工回答、方案确认、截图读取和用量写入时都重新核对 Task 与 Session 关系，拒绝跨 Task 或过期身份。
- 普通发送与介入携带可选的稳定 `requestId`；同一 Session 中，相同标识与文本返回已有 Run，相同标识对应不同文本则拒绝。`requestId` 只提供操作幂等，Run 身份仍是 `agent_turns.id`。
- `Browser Agent` 是代码中的固定内置身份。`task_participants.data.agent` 保存创建时的名称、指令、模型、工具和 skill 快照，用于历史与用量解释。
- 工具集合在 Pi Session 打开时由宿主固定装配，不读取模型传入的路径、tool allowlist、Agent 模板或委派目标。
- 当前仍保持全局一个实际执行 Task 的门禁。发送、暂停、取消、归档和删除都在 Workbench 层串行协调，不依赖 Renderer 猜测状态。
- 归档和删除使用单个宿主业务操作。Render 提交一次请求；宿主取消待办与 live Run、退出进程并等待停止。停止获得确认后才归档或删除记录。

## Browser 工作区与安全

- Browser Use 工作区位于应用用户数据目录下的 `browser-tasks/<sessionId>`，由 `Workbench` 创建为 `0700`，并通过内部 `AgentOpen.cwd` 传给 Pi Session。该路径不是 Renderer 输入，也不是项目目录。
- Browser Worker 使用 Worker ID、Execution ID 和 session 名称区分执行与取消。同一 Session 的 Browser 状态可复用，不同执行与 Session 不以 model 提供的工作目录字段路由。
- Python `browser_exec` 拥有当前 OS 用户权限，**不是沙箱**。独立 Chromium Profile、固定 launcher 和最小环境不构成系统级文件或网络隔离。
- 已完成事件的截图只保存工作区相对引用。宿主读取时重新核对 Task、Session、Event、相对路径、真实目录包含、PNG 魔数与大小边界；Renderer 不接收任意文件路径能力。
- 当前只展示真实静态截图。没有 CDP 实时帧、人工 Control Lease 或 Browser 接管协议，界面不得用原型网页或占位图伪装直播。

## 状态与持久化

- 当前源码 SQLite `user_version=9`（F1 已通过基础验收）。Store 先只读预检、再在同步写事务内重查：空库创建原表并复用 v8→v9 新增路径，结构完整的 v8 增量升级，v9 校验后重开；旧项目库、非空 v0、未来版本或损坏结构拒绝，不静默修复或重建。迁移不授执行资格、不初始化预算/计时/密钥，不读取独立认证；本轮仅使用临时合成库，未迁移真实任务库。
- 首版开发阶段的假数据重建说明仅用于历史追溯，不构成 REQ-030 删除或重建任务库的授权。当前演进保留既有任务与证据；`data/pi/settings.json`、`data/pi/auth.json`、模型、Thinking、供应商和认证状态必须保留。
- 删除 Task 会级联删除该 Session 的 Message、Turn、Event 与 Participant；`usage_records` 是历史快照，任务删除后继续保留，并通过 `available=false` 标识任务已不可用。
- 用量来自已持久化 SDK entry，以 `session_id + entry_id` 去重。金额不冒充供应商账单；缺失数据不推算为零。

## REQ-030 目标职责与信任边界（尚未装配执行链）

以下是[正式目标](requirements.md#req-030)在现有层次上的职责分配。F1 上表所列基础契约/存储已通过本片验收；完整目标与新执行链未实现。当前生产工具仍为 `browser_exec`，不能据基础存储推定日常 Chrome 接入、有限预算强制执行或可靠停止已经可用。

| 所有者 | 目标职责 / 边界 |
| --- | --- |
| [Chrome 接入](chrome-access-spec.md) | 用户手动运行/授权的连接、目标身份与代次、后台建页及原请求核对；不启动/激活Chrome，不将标签清单当全正文权限。 |
| [宿主执行](task-execution-spec.md) | 受控动作与最终发送门，动作/控制账本，全部自动输入停止，Task累计预算/轮数/失败链；适配器只是受控消费者，不能自行授额度或恢复。 |
| Pi/resident/适配器 | 实际可等待的准入、同许可投影和独立自主到期；每次await后发送前复查。旧任意Python不能成为日常Chrome旁路，旧CLI退出不能证明停止。 |
| [任务监督](task-supervision-spec.md) | 瞬态只读帧和行动投影，关键图采集/文件登记/读取/清理协议；Renderer不获得CDP、任意文件或执行代理，帧不进入JSONL/任务库。 |
| [人工恢复](human-resume-spec.md) | 外部交接/明确继续及版本/请求去重；原Run在撤权/静默/停止确认后结束，新Run沿原Task/Session，待办/预算/事件原子关联。 |
| [持久化目标](data-dictionary.md#req-030-目标持久化契约尚未迁移) | additive记录、唯一约束/CAS与清理墓碑；展示事件和Pi JSONL不能作为安全门事实源。文件系统/SQLite无跨系统事务。 |
| [状态呈现](design/browser-supervision-states.md) | 展示宿主事实及资格，区分画面/执行/业务/停止、追加/继续和读取/写入；不创建第二状态机。 |

用户Chrome与页面始终在应用资源回收范围外；仅detach自有连接/订阅/辅助进程，无法证明停止则保留unconfirmed和未决。日常Chrome共享账户环境不提供跨Task Cookie隔离，授权依Task目标划界。技术路径及支持矩阵由[六关口证据](browser-supervision-validation-plan.md)确定，不预设CDP端口或已验证SDK钩子；当前未运行。

旧开发假数据重建授权只追溯首版；本轮目标为保留既有数据/证据和独立认证的迁移设计，未执行真实迁移或清理。

## 当前不存在的模块

以下能力仍未在当前产品/IPC 实现：

- 项目、项目选择器、项目筛选、项目表或兼容 `project_id`；
- Agent Definition、模板编辑、Agent 管理页、添加 Agent 或自动委派；
- Manager、Research、Review 等领域角色和 `request_agent`；
- 多 Task 并发、同 Task 多 Browser Session、实时只读预览、人工浏览器接管；
- Computer Use、Docker 隔离、通用 worker 市场、插件安装或在线 skill 安装。

历史 ADR、旧验证和 `workspace-refactor.md` 可说明这些结构的来由，但不能作为当前界面或运行时入口。

## OAuth 回调页面

Pi 授权回调页以 `scripts/oauth-page.mjs` 和 `scripts/install-oauth-page.mjs` 为真实入口。成功页显示「已收到授权」并提示回到应用；错误页使用相同视觉，技术信息折叠在「查看错误详情」。收到回调不等于凭证交换或保存成功。

构建/安装器只覆盖已审阅 SHA-256 或与当前仓库一致的副本，不覆盖未知上游修改。授权校验、服务和凭证处理保持 Pi 原协议。

## 验证边界

当前版本需要分别核对：

- 类型检查、构建、React UI、Node/Electron/Chromium 全量回归；
- 1500×960、1024×720、390×844、390×610 的真实 Electron fixture；
- 真实本地 Browser Use 受控回放、截图、取消与资源清理；
- 归档停止失败、未知结果、跨 Task 归属和删除后用量保留；
- 独立只读审阅、用户人工验收、VoiceOver、Windows、打包与真实账号执行。

实际结果只见 [validation](validation.md)，不能从本页模块列表推断某项运行已通过。
