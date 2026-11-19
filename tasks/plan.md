# Browser Agent 首版实施计划

> 状态：**已批准；实现与自动/真实运行验证完成（2026-11-11），两轮独立审阅通过（无 P0～P2），人工验收待用户确认**。工作 ID：`CHG-20261111-browser-task-first`。产品行为以[首版规格](../docs/browser-task-first-spec.md)与[ADR-0008](../docs/adr/0008-supervised-browser-workbench.md)为准；当前交付状态和剩余验收只记录在 [todo](todo.md)，证据只追加到 [validation](../docs/validation.md)。

## Overview

把 CodeLead 首版收敛为一个**无项目、单一内置 Browser Agent、可完整管理任务**的网页任务工作台。实现顺序是：先清理身份与持久化中的项目概念，再打通单一 Browser Agent 的创建、执行与停止，随后实现可安全归档和删除的任务生命周期，最后收口 Renderer、用量、死代码、正式文档和验证。

首版主路线为：

`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档/取消归档或删除`

不在本轮实现项目分组、用户管理 Agent、领域 Agent、自动委派、多 Agent 并发、Computer Use、实时浏览器预览或人工接管。

## Current Baseline

- 代码基线为 `main@f477ccd`，相对 `origin/main` 已有 3 个本地提交；本轮未提交、未推送。
- 工作区从上一轮差异接管，没有执行 `git reset`、`git clean` 或回滚。项目、Agent Definition、Manager/Research/Review、添加 Agent、委派、旧 schema 和无调用者 fixture 已从当前运行时/测试主链删除。
- schema v8 已提供无项目 Task、固定 Browser Agent Participant、Session、Run、Event、Message 与 Usage；Browser Use 工作目录由 `AgentOpen.cwd` 指向 `browser-tasks/<sessionId>`。
- Task 创建、发送、暂停、取消、介入、人工问答、方案、重命名、活动任务停止后归档、取消归档、删除和静态截图已接通；活动归档和删除在停止成功后才提交。
- **首版原阶段历史授权：** 用户当时确认当前任务数据都是开发假数据，任务库可直接以 v8 新建；模型、Thinking、供应商配置、`data/pi/settings.json`、`data/pi/auth.json` 与认证状态必须保留。该说明不授权 REQ-030 或后续轮次删除、重建、迁移或清理当前任务库与证据。
- 当前工作区已通过类型检查、构建、React UI、Node/Electron/Chromium 全量、真实 Electron 四档 fixture 与 Browser 验收；两轮独立审阅已完成，最终结论见 validation。

## Architecture Decisions

### 身份与权限

- 用户工作对象只有 `Task`。每个新 Task 原子创建唯一主 Session、一个内置 Browser Agent 参与关系和首个 Run 身份。
- 保留 `Task → Session → Run`；Run 继续复用现有 Agent Turn 持久化身份，不新增另一套通用执行聚合。
- Browser Agent 是代码中的固定内置身份，不再由 `agent_definitions` 表或用户编辑的模板定义。参与者保存创建时的名称、指令、模型和工具快照，用于历史和用量解释。
- 宿主只装配 Browser Agent 的浏览器与人工交互工具；不授予 repository、shell 专用工具、直接文件 API 或 delegate。`browser_exec` 本身运行完整 Python，拥有当前 OS 用户权限。保留 skills 作为内部指令资源，但不暴露 Agent 模板管理。
- `taskId`、`sessionId`、`runId` 是消息、事件、截图、审批和用量的归属依据。`AgentRecords` 按 session ID 读写，任务归属由 `task_participants` 校验。

### 删除项目概念

- 从领域类型、IPC、持久化、Renderer 状态、本地设置、用量筛选和测试 fixture 中彻底删除 `ProjectId`、`projectId`、项目表、项目选择器和项目操作。
- 不使用 nullable 项目、默认项目、隐藏项目或兼容列。未来若需要任务分组或代码工作区，增加不参与身份校验的可选关联；当前不预建项目表。
- 浏览器工作目录由应用在用户数据目录内按 Task 或 Session 创建，权限为 `0700`。它只是资源边界，不宣称是操作系统沙箱。

### 任务数据库

- 新任务库只保留 Task、Participant、Agent Session、Message、Turn、Event、Screenshot 引用和 Usage 所需表；删除 `projects`、`manager_messages`、`runs`、旧 `events`、`task_groups`、`agent_tasks`、`agent_definitions` 及所有 `project_id` 列。
- 不实现旧任务迁移和兼容读取。**首版原阶段**实施时只删除当时的开发任务库 `data/tasks.sqlite` 后重建；生产代码不得在启动时自动删除用户数据库。此历史做法不适用于 REQ-030，后续迁移必须保留当前任务、证据和独立配置。
- 任务删除继续保留已发生用量快照。任务数据库重建会清空开发任务与用量，但配置和认证文件在任务库之外，必须继续可用。

### 任务生命周期

- 重命名只更新标题与 `updatedAt`，标题沿用 `1–160` 字符校验。
- 取消归档只清除 `archivedAt`，保留暂停状态，不启动执行、不重放旧消息或审批。
- 归档和删除都由宿主作为单个异步业务操作完成，避免 Renderer 先停止、再提交产生竞态。
- 归档活动任务时，宿主取消 live Run 与持久化待办、退出关联进程并等待停止；成功后才写 `archivedAt`。失败时不得归档。
- 删除任务时，宿主执行同样的停止与清理，并确认关联进程已退出后才删除记录。失败时保留任务和可诊断错误。
- 重复归档幂等；重复删除继续返回明确错误。归档请求结果未知时，Renderer 先重新读取任务，已归档则视为成功，否则显示错误且不自动重试。

### Renderer

- 新建任务只保留模型、Thinking、自然语言输入和“创建并发送”；首次执行授权、取消无写入和未知创建结果不自动重发继续有效。
- 左侧导航保留任务搜索、状态筛选、当前/活跃/历史任务和已归档入口；删除项目筛选和 Agent 管理入口。
- Task Detail 提供重命名、归档、取消归档和永久删除。空闲任务直接归档；活动任务显示“停止并归档此任务？”，活动任务删除显示“停止并删除此任务？”。
- 单 Agent 下继续保留 Task Space 多卡片容器、排序、调宽、聚焦和按 `sessionId` 定向消息的数据路径，以便未来增加参与 Session；首版实际只显示一张 Browser Agent 卡片。
- 归档任务禁止发送、审批和介入；取消归档后由用户明确发送新消息。

## Dependency Graph

```mermaid
flowchart TD
  A[无项目契约与单一 Browser Agent 身份] --> B[新任务库与 sessionId 归属]
  B --> C[创建、发送、停止与 IPC]
  C --> D[归档、取消归档、删除]
  D --> E[Renderer 任务入口与详情]
  E --> F[用量、死代码与 fixture 收口]
  F --> G[正式文档与验证]
```

契约和存储是顺序依赖；Renderer 在宿主任务生命周期稳定后再改。独立审阅和文档核对可在实现片完成后进行，但不能与共享契约写入并行。

## Execution Tasks

### Phase A：身份、存储与宿主生命周期

#### A1：移除项目与 Agent 模板契约

**结果：** 运行时和 IPC 契约只表达无项目 Task、固定 Browser Agent Session 与 Run。

**验收标准：**

- `ProjectId`、`projectId`、项目摘要、Agent Definition 输入、角色编辑和模板管理类型从当前运行时代码消失。
- `TaskRecord` 只含 `id`、`title`、`primarySessionId`、`paused`、`archivedAt`、时间字段。
- 内置 Browser Agent 使用固定身份和创建时快照；公开 API 不允许新增 Agent、编辑模板或委派。
- Browser Agent 的工具白名单固定为浏览器与人工交互，测试拒绝 repository、delegate 和直接文件 API；不把完整 Python 权限误写成沙箱。

**验证：**

- 为无项目 Task 与固定工具集合先写聚焦失败断言，再修契约。
- 运行 `npm run check` 和相关 schema/IPC 聚焦测试；此时允许仍有未迁移调用者，但必须在 A3 后收口。

**依赖：** 无。

**预计文件：**

- `src/domain.ts`
- `src/agent-contract.ts`
- `src/workspace-contract.ts`
- `src/electron/contract.ts`
- `test/electron-ipc-channels.test.ts`

#### A2：重建无项目任务存储

**结果：** SQLite 只保留任务工作台需要的表，Session 归属不再依赖项目或模板外键。

**验收标准：**

- 新库不存在 `projects`、`manager_messages`、`runs`、`task_groups`、`agent_tasks`、`agent_definitions`，也不存在任何 `project_id` 列。
- `workspace_tasks`、`task_participants`、`agents`、消息、Turn、Event 和 Usage 使用 `taskId`/`sessionId`/`runId` 身份。
- `AgentRecords` 按 session ID 读写；跨 Task 读取、消息、事件、截图和用量被拒绝。
- 新库可原子创建 Task、唯一 Session 和 Participant；失败不留下孤立行。
- 任务删除保留用量快照；设置和认证文件不在删除路径内。

**验证：**

- 聚焦真实 SQLite 测试：建库、事务失败回滚、跨任务拒绝、删除后用量保留、重开一致。
- 临时 Profile 中写入 `pi/settings.json` 与 `pi/auth.json`，删除并重建任务库后重新打开，确认文件与配置仍可用。

**依赖：** A1。

**预计文件：**

- `src/store.ts`
- `src/agent-store.ts`
- `src/workspace-store.ts`
- `test/workspace-store.test.ts`
- `test/store-upgrade.test.ts`

#### A3：打通单一 Browser Agent 创建与发送

**结果：** 用户无需项目即可创建并发送一个网页任务；宿主原子创建 Task、Session、Participant，并只启动内置 Browser Agent。

**验收标准：**

- `createTask({ title, model? })` 不接收项目、目录、模板或执行路径。
- 首个授权取消不产生 Task、Session、Message 或文件副作用；创建/发送结果未知时不自动重发。
- `sendTaskMessage` 只允许当前 Task 的参与 Session；跨 Task 的 `sessionId` 被拒绝。
- 删除项目、添加 Agent、保存/停用模板的 Workbench、IPC、preload 和 Renderer API 不存在。
- 现有全局单执行限制、暂停、取消、审批、截图和崩溃恢复语义保留。

**验证：**

- 真实 SQLite + FakeRuntime 聚焦创建/发送/取消测试。
- IPC 严格 schema 测试拒绝额外 `projectId`、`definitionId`、`toolIds` 和路径字段。
- `npm run check` 在当前调用者迁移完成后恢复通过。

**依赖：** A1、A2。

**预计文件：**

- `src/workbench.ts`
- `src/workspace-view.ts`
- `src/electron/ipc-actions.ts`
- `src/electron/preload.ts`
- `test/workspace.test.ts`

#### A4：实现重命名与取消归档

**结果：** 用户可以修改标题和恢复归档入口，两个动作都不会启动或恢复执行。

**验收标准：**

- 重命名前后 Task、Session、Run 身份不变，空白或超长标题被拒绝。
- 归档任务只读；取消归档清除 `archivedAt`，保留原 `paused` 状态和全部历史。
- 取消归档不自动调用 create/send/pause/intervene，不复活旧审批或旧请求。

**验证：**

- Workbench/SQLite 聚焦测试覆盖标题校验、归档后发送拒绝、取消归档后仍暂停。
- Renderer mock 断言取消归档不触发执行接口。

**依赖：** A3。

**预计文件：**

- `src/workbench.ts`
- `src/workspace-store.ts`
- `src/electron/ipc-actions.ts`
- `test/workspace.test.ts`
- `test/electron-ipc.test.ts`

#### A5：实现“停止成功后才归档”

**结果：** 执行中或有人工待办的任务可以确认停止并归档，归档不会与后台执行产生竞态。

**验收标准：**

- 宿主归档操作取消所有关联 live Run 与持久化待办，退出关联进程并等待停止。
- 只有停止确认后才写 `archivedAt`；停止失败时任务保持未归档并返回可操作错误。
- 空闲任务归档不额外确认；重复归档返回同一结果。
- 归档事件不会自动回答、批准或执行旧动作；归档后发送、审批、介入均被拒绝。

**验证：**

- 先写 RED 测试：活动 Run、持久化但无 live execution 的待办、退出失败和重复归档。
- 真实 SQLite/FakeRuntime 验证归档前后 `archivedAt`、Run、待办和进程状态。
- Electron IPC 验证返回丢失后的重读路径，不在宿主层自动重试。

**依赖：** A3、A4。

**预计文件：**

- `src/workbench.ts`
- `src/agent-store.ts`
- `src/workspace-store.ts`
- `test/workspace.test.ts`
- `test/electron-ipc.test.ts`

#### A6：实现“停止并删除任务”

**结果：** 永久删除活动任务时先停止、取消待办、退出进程并确认，再删除目标记录。

**验收标准：**

- 删除活动 Task 使用单一宿主操作，不要求 Renderer 分两步完成。
- 停止或退出未确认时不得删除，Task、Session、消息、待办和诊断错误保留。
- 删除成功后清理目标 Task、Participant、Session、消息、Turn、事件、截图引用和草稿导航；已发生用量保留。
- 其他 Task、模型设置、供应商配置和认证状态不受影响；迟到响应不能复活已删除 Task。

**验证：**

- 真实 SQLite/FakeRuntime 测试活动 Run、待办、进程退出失败、重复删除和迟到事件。
- 用量快照在删除前后条数与 token 总计一致。

**依赖：** A5。

**预计文件：**

- `src/workbench.ts`
- `src/workspace-store.ts`
- `src/agent-store.ts`
- `test/workspace.test.ts`
- `test/electron-ipc.test.ts`

#### Checkpoint A：宿主主链

- [x] 无项目创建、发送、暂停/取消、重命名、归档、取消归档和删除的聚焦测试通过。
- [x] `npm run check` 与受影响 Node/Electron 测试通过。
- [x] 不执行旧任务迁移；开发任务库重建后设置和认证仍可用。

### Phase B：Renderer 任务入口与详情

#### B1：新建任务和导航去掉项目/Agent 管理

**结果：** 零任务用户直接看到新建入口，只选择模型与 Thinking 即可创建网页任务。

**验收标准：**

- `NewTaskDialog` 不显示或发送项目、目录、Agent、模板字段。
- 左侧导航删除项目筛选、项目选择、项目操作和 Agent 管理入口；保留搜索、状态筛选、当前/活跃/历史 Task 与已归档入口。
- 新建成功进入对应 Task Space；取消首次授权无写入；无任务空态可新建。
- 启动恢复只恢复有效导航，不启动 Agent；归档 Task 不自动成为恢复目标。

**验证：**

- React UI 测试覆盖零任务、取消授权、创建成功、项目字段不存在、归档不自动恢复。
- `npm run test:ui` 聚焦 app shell、新建任务和导航交互。

**依赖：** A3、A4。

**预计文件：**

- `src/renderer/stores/shell.ts`
- `src/renderer/features/tasks/NewTaskDialog.tsx`
- `src/renderer/app/App.tsx`
- `src/renderer/app/AppRail.tsx`
- `test/ui/app-shell.test.tsx`

#### B2：任务搜索、筛选和归档入口

**结果：** 用户能从现有任务中找到活动、历史和已归档任务，筛选与切换不执行 Agent。

**验收标准：**

- 搜索按标题工作；状态筛选覆盖当前、活跃、历史、已归档，空结果有明确空态。
- 归档任务只在显式历史/归档入口中出现，打开后显示只读状态和取消归档操作。
- 筛选、切换、恢复和打开详情均不调用 create/send/pause/intervene。
- 窄窗口使用可关闭的覆盖式导航，Escape、Tab 限定、入口焦点恢复和草稿隔离不回归。

**验证：**

- React UI 聚焦搜索、筛选、归档可见性、焦点、Escape、IME 和窄宽布局。
- 真实 Electron 四档窗口至少检查空态、归档态、长标题和导航抽屉。

**依赖：** B1、A4。

**预计文件：**

- `src/renderer/app/AppRail.tsx`
- `src/renderer/pages/TaskSpacePage.tsx`
- `src/renderer/stores/shell.ts`
- `test/ui/interactions.test.tsx`
- `test/ui/app-shell.test.tsx`

#### B3：任务详情生命周期操作

**结果：** Task Detail 成为重命名、归档、取消归档和删除的统一入口。

**验收标准：**

- 空闲任务归档直接执行；执行中、停止中或存在人工待办时显示“停止并归档此任务？”。
- 删除始终确认；活动任务使用“停止并删除此任务？”，删除成功后清理当前导航和草稿。
- 归档/删除失败显示错误并保留任务；归档响应未知时先重新读取，已归档才视为成功，不自动重复请求。
- 归档任务禁止发送、审批和介入；取消归档后不自动执行，保留原暂停状态。
- 详情打开/关闭保持标题焦点、Escape、取消路径和窄窗口可用。

**验证：**

- React UI 测试覆盖四种确认路径、错误保留、未知响应重读、重复点击和焦点恢复。
- 真实 Electron 使用合成 IPC 和真实 SQLite 覆盖活动归档、取消归档、活动删除。

**依赖：** A5、A6、B2。

**预计文件：**

- `src/renderer/features/tasks/TaskDetailDialog.tsx`
- `src/renderer/pages/TaskSpacePage.tsx`
- `src/renderer/features/tasks/task-message-gate.ts`
- `test/ui/interactions.test.tsx`
- `test/ui/app-shell.test.tsx`

#### Checkpoint B：Renderer 主路线

- [x] 零任务创建、活动任务归档、取消归档、删除和错误路径通过 React 回归。
- [x] 1500×960、1024×720、390×844、390×610 的关键状态无整页横向溢出。
- [x] `npm run test:ui` 通过；VoiceOver 与人工验收仍单独保持未执行。

### Phase C：用量、清理与文档

#### C1：用量只按任务、Browser Agent 和模型归因

**结果：** 用量页与查询契约不再包含项目维度，同时保留真实 SDK 用量和删除后快照。

**验收标准：**

- 用量筛选只接受任务、模型、供应商和时间；返回的 `byTask` 不含 `projectId`。
- `byAgent` 能标识内置 Browser Agent；不显示 Manager/Research/Review 等被删除角色。
- 任务删除后用量仍可查询，缺失任务显示不可用标记；金额仍不冒充供应商账单。

**验证：**

- 真实 SQLite 用量测试覆盖去重、任务删除后保留、固定 Agent 归因和非法筛选拒绝。
- React 用量页覆盖筛选、空态、错误和慢请求，不新增项目请求。

**依赖：** A2、A6。

**预计文件：**

- `src/workspace-contract.ts`
- `src/workspace-store.ts`
- `src/renderer/pages/UsagePage.tsx`
- `test/workspace-store.test.ts`
- `test/ui/app-shell.test.tsx`

#### C2：删除无调用者项目和模板代码

**结果：** 仓库中不再保留项目/Agent 管理入口或只为被删功能服务的 fixture。

**验收标准：**

- 删除 `ProjectPicker`、`AgentsPage`、项目/模板 IPC、无调用者的旧页面、样式、mock 与测试 fixture。
- 运行时源码和测试中不存在 `projectId`、`getProjects`、`addTaskAgent`、`saveAgentDefinition`、Manager/Research/Review 模板引用；历史 ADR/验证记录中的旧术语保留。
- 保留的截图归属、审批、取消、用量、路径逃逸、PNG、迟到响应和跨 Task 安全测试继续通过。
- 删除前用调用者搜索证明无活入口；不能仅用 CSS 隐藏或空实现替代迁移。

**验证：**

- `rg` 调用者检查、`npm run check`、聚焦 UI/Node 测试和 `git diff --check`。
- 检查 `dist/`、preload、IPC channel、mock API 和 fixture 没有孤立导出。

**依赖：** B1、B2、B3、C1。

**预计文件：**

- `src/renderer/features/projects/ProjectPicker.tsx`
- `src/renderer/pages/AgentsPage.tsx`
- `src/renderer/pages/HomePage.tsx`
- `src/renderer/pages/TasksPage.tsx`
- `test/ui/mock-api.ts`

#### C3：同步正式文档与当前边界

**结果：** 冷启动接手者从 README、PRODUCT、requirements、DESIGN、architecture、GLOSSARY、数据字典和 todo 能理解当前首版，不再被项目或多 Agent 旧方向误导。

**验收标准：**

- 新增稳定需求 `REQ-029`，记录无项目、单一 Browser Agent、完整任务管理和安全归档/删除；REQ-026 保留 Task Space 导航但删除项目/Agent 管理条款。
- REQ-027/028 明确标为未来多 Agent/并发方向，不是首版通过条件；不删除历史记录。
- 同步 `docs/group-workspace-spec.md`、`docs/unified-task-space-plan.md`、`PRODUCT.md`、`DESIGN.md`、`docs/architecture.md`、`docs/data-dictionary.md`、`README.md`、`tasks/handoff.md`、`docs/human-acceptance.md` 和 `docs/validation.md`，并新增 ADR-0008。
- 数据字典只描述新库实际表、列、所有权、删除/保留和设置/认证分离；旧 schema 作为历史不冒充当前状态。
- 所有相对链接、锚点、需求 ID 和代码路径可达；不把计划写成已实现证据。

**验证：**

- 文档链接/锚点检查、`git diff --check`、逐项比对实际 schema 与 IPC。
- 检查 `README` 首用流程不再要求添加项目或选择 Agent。

**依赖：** A1–A6、B1–B3、C1、C2。

**预计文件：**

- `docs/requirements.md`
- `docs/group-workspace-spec.md`
- `docs/data-dictionary.md`
- `docs/architecture.md`
- `PRODUCT.md`

#### Checkpoint C：清理与文档

- [x] 运行时无项目/模板活入口，安全回归未减弱。
- [x] 用量、数据字典和正式需求与无项目 schema 一致。
- [x] 最终文档链接、机器设计 JSON 与当前源码路径在 Phase D 统一复核。

### Phase D：集成验证与交付

#### D1：执行自动、真实运行时和独立审阅

**结果：** 以同一工作区快照验证完整主路线，并把自动检查、真实 Electron、Browser 验收、独立审阅和人工验收分开记录。

**验证顺序：**

1. 受影响聚焦 Node/SQLite/IPC/UI 测试。
2. `npm run check`。
3. `npm run build`。
4. `npm run test:ui`。
5. `npm test`。
6. `git diff --check`。
7. 真实 Electron：零任务创建；执行中归档；停止失败不归档；取消归档不执行；活动删除等待退出；任务库重建后设置保留。
8. `npm run accept:browser -- --auto`，记录是否使用真实模型、真实 Browser Use 与受控网页。
9. 从干净上下文做只读独立审阅，覆盖身份、事务、取消、删除、IPC、路径和 UI 错误路径；主代理处理并复核实际问题。
10. 准备人工验收步骤，等待用户明确反馈；自动检查和 Agent 审阅不替代用户认可。

**通过条件：**

- [x] 规格 11 条 Success Criteria 全部有当前版本证据或明确未覆盖项。
- [x] 没有后台执行却显示已归档、停止失败却删除、跨 Task 读写或配置被任务库重建删除。
- [x] 未执行的检查、真实模型、辅助技术、Windows、打包和人工验收分别列出。

**依赖：** 全部实现与文档切片。

**预计文件：**

- `docs/validation.md`
- `tasks/handoff.md`
- `tasks/todo.md`

## Acceptance Trace

| 规格通过条件 | 实现切片 | 主要证据 |
| --- | --- | --- |
| 零任务、无项目创建；取消授权无写入 | A3、B1 | SQLite/FakeRuntime、React UI、真实 Electron |
| 新任务只有一个内置 Browser Agent，工具权限固定 | A1、A2、A3 | 契约测试、IPC 严格 schema、参与者和工具断言 |
| IPC/存储/新建请求无项目归属 | A1、A2、A3、B1、C2 | 类型检查、真实 schema、`rg` 活引用检查 |
| 搜索、筛选、重命名、归档、取消归档、删除 | A4–A6、B2、B3 | Workbench/SQLite、React UI、真实 Electron |
| 空闲直接归档；活动确认后停止成功才归档 | A5、B3 | 失败注入、SQLite 状态、Electron 主路线 |
| 停止失败不归档；未知响应不双写 | A5、B3 | 进程失败测试、Renderer 重读测试 |
| 取消归档不自动执行，旧待办不复活 | A4、B3 | Workbench 调用断言、旧请求失效测试 |
| 活动删除先停止并确认退出；用量保留 | A6、C1 | 进程/迟到事件测试、用量前后断言 |
| 任务库重建后设置与认证保留 | A2、D1 | 临时 Profile 文件与重启测试 |
| Task Space、对话、审批、暂停、截图、用量不回归 | A3、B2、B3、C1、D1 | UI、Electron、Browser 验收和安全回归 |
| 类型、构建、UI、全量、真实 Electron/Browser 验收 | D1 | 当前版本命令输出与验证记录 |

## Risks And Mitigations

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 当前未提交半成品与新契约混在一起 | 高 | 先从实际 diff 接管，不 reset；每片核对调用者和测试，不以旧结果代替当前证据 |
| `projectId` 深入 Agent、事件、用量、IPC 和 fixture | 高 | 类型错误作为第一道门禁；A1/A2 完成后做运行时 `rg` 与真实 schema 双重检查 |
| 停止和归档是两个异步步骤 | 高 | 只暴露一个宿主归档操作；停止、取消待办和等待退出完成后才写 `archivedAt` |
| 持久化待办没有 live Promise | 中 | 统一按 task participants 扫描持久化请求并写取消/拒绝事件，再等待 live 执行 |
| 任务库删除误伤配置或认证 | 高 | 只重建 `data/tasks.sqlite`；临时 Profile 回归证明 settings/auth 仍在，代码禁止自动删库 |
| 删除死代码时漏掉 preload/mock/fixture | 中 | 逐层搜索 IPC channel、preload、API、Renderer 调用和测试，类型检查兜底 |
| 单 Agent 被误写成不能扩展 | 中 | 保留 Task、Participant、Session、Run 身份和定向 session 路由；只去掉用户管理模板与额外参与者的入口 |
| UI 归档确认与焦点状态回归 | 中 | 用现有 ConfirmActionProvider/AlertDialog；覆盖取消、失败、未知响应、Escape、焦点和窄宽 |
| 文档仍把 REQ-027/028 当首版 | 中 | C3 明确标为未来方向；需求、PRODUCT、DESIGN、README、数据字典同时收口 |

## Deferred Scope

- 项目、任务分组或代码工作区关联；未来增加时作为 Task 的可选元数据，不改 Task/Session/Run 身份基础。
- 同任务多 Agent、Agent Definition 模板、自动委派、Manager/Research/Review 角色。
- 多任务并发、多 Browser Session、资源调度、实时 CDP 预览、人工 Control Lease。
- Computer Use、任意 shell/repository 工具、在线安装 skills。
- 旧开发任务迁移；首版原阶段按当时授权直接重建假任务库。该历史授权不构成 REQ-030 或当前工作区的删库、清证据或重建许可。

## Open Questions

当前无需要用户补充的产品问题。计划已批准并执行 A1–D1；未来若需新增项目、工作区、Agent 模板、执行权限、依赖或旧数据迁移，先更新规格并请求用户决定。

---

# REQ-030 实施拆解（2026-11-17，仅计划）

> 状态：**实施拆解已完成，尚未批准或开始实施**。本段追加到已完成的首版计划之后，不替代其历史结论，也不自动执行 todo 中其他旧未勾项。稳定行为以 [REQ-030](../docs/requirements.md#req-030)、[Chrome 接入](../docs/chrome-access-spec.md)、[任务执行](../docs/task-execution-spec.md)、[任务监督](../docs/task-supervision-spec.md)、[人工恢复](../docs/human-resume-spec.md)为准；目标字段以[数据字典](../docs/data-dictionary.md#req-030-目标持久化契约尚未迁移)为准，验证方法以[六关口](../docs/browser-supervision-validation-plan.md)为准。

## 范围、顺序与实施前提

- 保持单 Task、单 Browser Agent、既有全局执行互斥。交付顺序固定为：**接入与安全停止 → 从零任务闭环 → 已有页交付 → 完整人工恢复**。
- 第一片是 `R30-F1～F9`，真实出口为 **V01-01～08 与 V03-01～10 共 18 组及其全部必测变体**。任一项 failed、blocked 或 inconclusive 都阻止进入下一片；不得以正常路径、旧 headless 验收或进程退出替代。
- V01-07/V03-10 已引用继续、追加及 Run/待办/预算原子性，因此第一片包含最小宿主事务能力 R30-F8；它只供确定性门禁验证，不开放完整人工交接界面、不自动继续，也不改变后续才交付完整人工恢复的顺序。
- 当前源码仍是 `browser_exec → 任意 Python/CLI/daemon → CDP`。`abort`、`worker.cancel`、resident 退出、launcher kill 和 daemon `--reload` 都不是目标 `StopReceipt.confirmed`。新路径不得回退到自建 launcher、系统输入或关闭用户 Chrome/标签来制造通过。
- 新模式与旧执行路径分开装配；同一 Task/Session 不得同时存在两套自动输入所有者。旧路径只保留必要回归，不作为日常 Chrome 的静默降级。新模式未完成前不宣称 REQ-030 可用。
- 数据库采用逐片 additive migration，不一次建完全部目标表。每次只在合成临时库及其副本验证升级、幂等、失败回滚和旧行保留；不读取、重建或清理真实任务库，不修改 `data/pi/settings.json`、`data/pi/auth.json`。
- 默认自动测试不连接日常 Chrome、真实账号或供应商。真实 Chrome、真实模型、真实 Electron 人工操作分别需要明确运行范围；只使用用户手动准备的独立测试配置、本地合成页和虚构数据。
- 若实现中发现任务将超过约 5 个文件或跨越另一个独立子系统，先继续拆分并更新依赖，不在执行中静默扩大任务。新增依赖、操作系统权限或 Chrome 配置变更须单独提出，不能由本计划推定批准。

## 依赖图

```text
R30-F1 目标契约、增量迁移与身份基础
  └─ R30-F2 已运行 Chrome 的接入、目标与非激活机制
      └─ R30-F3 受控动作、账本与去重
          └─ R30-F4 converge/detach 与停止证据判定
              └─ R30-F5 取消/暂停/归档/删除/退出统一接入停止所有者
                  └─ R30-F6 持久化累计账户、租约和恢复计数
                      └─ R30-F7 真实 Pi SDK 可等待准入与最终发送复查
                          └─ R30-F8 最小继续/追加 Run、待办、预算原子事务
                              └─ R30-F9 V01 + V03 真实关口
                              ├─ R30-Z1 受控模型工具与新观察循环
                              │   └─ R30-Z2 从零执行、有限纠错与可诊断事件
                              │       ├─ R30-Z3 只读实时画面
                              │       ├─ R30-Z4 关键截图与证据归属
                              │       └─ R30-Z5 从零入口与该片组合验收
                              │           └─ R30-E1 已有标签页明确交付
                              │               └─ R30-E2 断连/撤权/重启恢复与该片验收
                              │                   └─ R30-H1 人工交接 Run 映射与继续事务
                              │                       └─ R30-H2 继续/追加宿主 IPC 与通道目录
                              │                           └─ R30-H3 Renderer 窄 API 与 preload 桥接
                              │                               └─ R30-H4 完整人工状态与交互
                              │                                   └─ R30-H5 证据保留、删除与清理竞争
                              │                                       └─ R30-H6 全量验证、独立审阅与人工验收准备
```

`R30-Z3` 与 `R30-Z4` 可在 `R30-Z2` 后由不同写入负责人并行，但都必须在 `R30-Z5` 前完成并集成。共享契约或 store 不并行写入；真实 Chrome 场景始终串行。

## 通用验证规则

- 非平凡行为先写失败测试，再实现至通过；测试真实宿主、真实临时 SQLite 和生产严格协议，只在外部 Chrome/模型边界使用替身。替身不拥有或重写停止、预算算法。
- 每个代码任务运行其聚焦测试及 `npm run check`；界面任务另运行 `npm run verify:ui` 并实际查看受影响状态。阶段检查点运行完整 `npm test`、`npm run build`、`git diff --check`，并同步实际 schema/数据字典、架构、受影响 DESIGN/状态方案、validation、todo 和 handoff，记录当前快照而不是沿用首版数字。
- 生命周期与故障测试使用 B1～B9 握手屏障，不用固定 sleep 证明竞态。真实 SDK await、真实租约到期、真实休眠和真实 Chrome 分别取得对应证据。
- 真实关口逐 variant 记录 `not_run / passed / failed / blocked / inconclusive`。原始日志和批量截图只进已忽略的 `work/`；正式文档只保存脱敏结论、复现入口和证据引用。
- 规划阶段仅写计划/状态文档；上述命令在对应任务获授权后执行。R30-F1 的实际结果见 [validation](../docs/validation.md#2026-11-17-r30-f1-基础切片已完成)；其余任务不因计划文本自动获得运行授权。

## Phase F：Chrome 接入与安全停止（第一片）

### R30-F1：建立目标契约、身份与增量迁移基础

**Description:** 新增纯数据契约和首批控制/连接/绑定/目标/动作存储，建立可重复的非破坏性迁移入口；目标 schema 与逐片 migration 集中由 `browser-execution-store` 注册，`store.ts` 只装配一次。首批包含真实 SQLite 的最小执行许可/租约占用，供 F3 正向派发使用；完整累计账户由 F6 扩展，不提前创建截图或交接全部实体。

**Acceptance criteria:**
- [x] 严格 schema 拒绝宿主身份、原始 CDP/Profile 地址和未注册动作从模型输入进入；所有记录校验 Task/Session/Run/Execution 与连接/绑定代次。
- [x] 对含旧截图、JSONL、`browserOutcomeReviewedRunId`、独立配置和用量的 v8 合成副本，升级、重复升级和注入失败均保留数据库原行、外部文件及核对标记；无删库、清证据或自动修复未知历史。
- [x] 最小执行许可/租约占用来自真实临时 SQLite，可供 F3 合法正向 dispatch 使用；迁移本身不连接浏览器/模型、不启动活动计时、不创建或解锁去重密钥，旧路径不产生第二执行所有者。

**Verification:**
- [x] `node --test --test-concurrency=1 test/store-upgrade.test.ts test/browser-execution-store.test.ts`，随后 `npm run check`。
- [x] 检查迁移 diff、回滚副本、旧外部文件哈希和实际 schema；以副作用探针证明迁移没有浏览器/模型连接、计时或密钥初始化，不打开真实任务库。

**Dependencies:** REQ-030、数据字典目标契约；无前置实施任务。

**实施子步骤（2026-11-17 按实际依赖细拆，保留 F1 总体验收）：**
- **F1a 严格契约**：纯模型动作与宿主持久身份分别定义；在 `browser-contract.ts` 和 `browser-execution-store.test.ts` 先证明七类动作、未知字段/身份注入、大小与数值边界，无浏览器/SDK/密钥初始化。
- **F1b 迁移与归属**：`browser-execution-store.ts` 集中新增控制、绑定、目标/动作请求结构，`store.ts` 统一事务升级；两个聚焦测试文件覆盖真实 v8 合成库、重复打开、失败回滚、旧行/外部文件保留与跨 Task/Session/Run/Execution 拒绝。连接描述沿绑定/目标请求保存，不额外创建独立连接所有者。
- **F1c 最小有限占用**：复用目标预算账户/操作实体的首批字段，显式初始化与首片预占同一事务所有者；覆盖同键不续期、异参、旧实例、过期/撤权、未结片保守结算和旧历史拒绝。不实现 F6 的滚动续租、完整计量/退款、轮数、恢复链或追加。
- 三步已分别完成 RED→GREEN；最终聚焦 29/29、类型检查、旧兼容 12/12 及关键门禁变异证据见 [validation](../docs/validation.md#2026-11-17-r30-f1-基础切片已完成)。三轮独立审阅发现均已回归修复；第三轮补齐事务启动失败的跨所有者隔离，并为三个撤权测试固定时钟。第四轮 ponytail 复审未确认生产缺陷，首次预占版本测试缺口已补齐，并分别移除两项版本门禁验证失败、恢复后通过；未做第五轮复审，F2 仍未开始。

**Files likely touched:**
- `src/browser-contract.ts`（新）
- `src/browser-execution-store.ts`（新）
- `src/store.ts`
- `test/browser-execution-store.test.ts`（新）
- `test/store-upgrade.test.ts`

**Estimated scope:** Medium（5 个文件）。

### R30-F2：实现只接已运行 Chrome 的连接、目标与非激活探针

**Description:** 以现有运行时能力和已核对的 Chrome 接口实现显式配置握手、标签清单与目标绑定、后台建页请求及代次失效；同时实现本地合成 A/B 页和只读系统/浏览器观察探针，不用旧 launcher。

**Acceptance criteria:**
- [ ] Chrome 未运行、拒绝/撤销授权、身份或能力不符时只保存等待/拒绝事实，不启动、不扫描其他配置、不自动执行。
- [ ] 标签清单与正文/截图/控制权限分离；同 URL 不推断身份，建页回执未知不补建，取消后的迟到目标不导航。
- [ ] 观察器具有阳性、阴性和缺证据校准入口，能记录前台/窗口/活动标签变化及自身盲区；探针不激活 Chrome 或成为动作来源。

**Verification:**
- [x] `node --test --test-concurrency=1 test/chrome-access.test.ts` 与 `npm run check`；外部 Chrome 先用协议替身证明宿主拒绝。
- [ ] 获单独运行授权后执行一次机制探针，只接手动打开的独立测试 Chrome，记录版本、权限和未覆盖项；该探针不等于 V01 全量通过。

**Dependencies:** R30-F1；真实探针另需独立测试 Chrome 运行授权。

**Files likely touched:**
- `src/chrome-access.ts`（新）
- `src/chrome-cdp-adapter.ts`（新）
- `scripts/browser-supervision-observer.ts`（新）
- `test/chrome-access.test.ts`（新）
- `test/fixtures/browser-supervision-pages.ts`（新）

**Estimated scope:** Medium（5 个文件）。

当前实施状态见 [todo](todo.md#chg-20261114-browser-supervision-plan日常浏览器中的监督与介入方案)。测试快照、独立审阅与真实校准的证据见 [validation](../docs/validation.md#2026-11-18-r30-f2-接入目标与观察探针有限机制探针完成真实关口未通过)。完整 Run/Execution 门、既有页交付来源、事实持久化和多访问实例共享失效门仍分别属于 F3/F5、E1 和宿主装配。

#### Checkpoint F-A：先证明接入可行

- [x] F1～F2 聚焦测试、类型检查和迁移保留证据通过。
- [x] 独立只读审阅身份归属、连接配置、模型边界和探针非干扰性。
- [ ] 若无法在不启动/不激活的前提下取得可信目标或观察证据，停在这里调整技术路径，不继续堆执行功能。

Checkpoint 中两个已勾选项仅表示对应测试/审阅证据完成；三个 F2 验收项仍未勾选，且观察证据未取得，不表示 F2、Checkpoint F-A 或 V01 已验收通过。

### R30-F3：实现受控动作、原子账本与去重

**Description:** 实现 observe/navigate/click/fill/select/scroll/wait 的宿主命令、最终派发门、适配器 report 和新模式工具入口；用安装实例密钥生成脱敏 HMAC 指纹，移除新模式对任意代码和宿主身份的依赖。

**Acceptance criteria:**
- [ ] 未授权目标、旧连接/绑定/控制代次、未登记请求和未获预算的动作在实际传输前拒绝；每次 dispatch 有唯一持久占用，真实工具入口不接受任意代码/CDP/宿主身份。
- [ ] report 持久化并被 await 后仍重查发送门；同代次重复/乱序/冲突/跳号/错归属按契约处理，不重复应用或解门禁。
- [ ] 新动作密钥不可用返回 `dedupe_unavailable + not_dispatched`；旧请求不可比较时要求恢复，账本不保存 fill 原值或完整 URL。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/browser-action-service.test.ts`，覆盖 B1/B2、密钥失败及全部 report 负例，再运行 `npm run check`。
- [ ] 静态检索新模式工具与传输调用者，确认没有原始 CDP、任意 Python、shell 或自造 selector 旁路。

**Dependencies:** R30-F2。

**Files likely touched:**
- `src/pi-browser.ts`
- `src/browser-action-service.ts`（新）
- `src/browser-dedupe-key.ts`（新）
- `src/browser-execution-store.ts`
- `test/browser-action-service.test.ts`（新）

**Estimated scope:** Medium（5 个文件）。

### R30-F4：实现 converge/detach 和独立停止证据判定

**Description:** 实现适配器 `dispatch/converge/detach`、单调回执及 `StopReceipt`，按实际发送来源和逐命令证据判断 confirmed/unconfirmed；释放资源与停止判定分开。

**Acceptance criteria:**
- [ ] 先撤销新派发权，再收敛队列、固定步骤、传输、worker/daemon 与回调；重复 stop 复用同一范围，未决集合完整可查。
- [ ] CLI 退出、断连、队列空、计数静止、detach 成功、文档/JS 上下文销毁均不能独立确认停止；严格目标销毁只解决符合契约的命令。
- [ ] 停止不依赖模型、预算或去重密钥；converge 不支持/超时保持 unconfirmed，不 kill 或关闭用户 Chrome/页面。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/browser-stop.test.ts`，用 B2～B5 覆盖迟到回执、资源销毁和观察器反例，再运行 `npm run check`。
- [ ] 外部替身故意保留晚发来源时，真实判定器必须输出 unconfirmed，且观察器不吞命令。

**Dependencies:** R30-F3。

**Files likely touched:**
- `src/browser-stop-service.ts`（新）
- `src/chrome-cdp-adapter.ts`
- `src/browser-execution-store.ts`
- `test/browser-stop.test.ts`（新）
- `test/fixtures/browser-stop-harness.ts`（新）

**Estimated scope:** Medium（5 个文件）。

### R30-F5：把停止所有者接入全部生命周期入口

**Description:** 将暂停、取消、人工交接前置停止、归档、删除、应用退出、resident cancel/close 和进程恢复统一接入同一停止服务，并在 `pi-session` 装配 F3 的新模式工具；旧 browser_exec 只留在隔离旧路径，进程身份核对不当浏览器收敛证据。

**Acceptance criteria:**
- [ ] 所有生命周期入口先撤权并等待 StopReceipt；停止未确认时阻止归档、删除和可执行新 Run，不创建第二 resident/适配器覆盖旧未知。
- [ ] abort/IPC 失联/进程退出只更新对应维度；迟到浏览器回执仍归原请求，不能复活 Run 或清除新停止。
- [ ] detach 只释放本应用资源；失败保留任务、锁和清理事实，用户 Chrome 与页面保持原状。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/workspace.test.ts test/pi-host.test.ts test/browser-stop.test.ts`，再运行 `npm run check`。
- [ ] 覆盖停止与完成/归档/删除/退出竞争、1500ms 强制 kill 和 15/20 秒 resident 期限不再被误作 confirmed。

**Dependencies:** R30-F4。

**Files likely touched:**
- `src/workbench.ts`
- `src/resident-process.ts`
- `src/pi-session.ts`
- `src/agent-protocol.ts`
- `test/workspace.test.ts`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint F-B：停止主链静态与替身审阅

- [ ] F3～F5 聚焦测试、类型检查及完整 `npm test` 通过，旧路径回归没有替代新停止判据。
- [ ] 独立审阅逐来源覆盖清单、停止顺序、事务失败和资源所有权；仍有可达旁路或错误 confirmed 则不进入真实 Chrome 关口。

### R30-F6：实现 Task 累计账户、滚动租约与恢复计数

**Description:** 增加预算账户/操作/恢复步骤持久化和统一宿主计量，替换 resident/workbench 的等待后补满行为；首片采用 `min(5000ms, 可用量)` 候选预扣并记录校准结果。

**Acceptance criteria:**
- [ ] 首次自动工作前持久化设置快照；模型和浏览器活动按区间并集计量，确认消耗、uncertainChargedMs、预占和轮数投影一致；完整账户接入后重跑 F3 的正常 dispatch/report 对照，无真实有效许可不得发送。
- [ ] 一个 Task 同时只有一个活动区间和未结预占；续租只扣新增覆盖，同序号重传保留原期限，崩溃/失联按契约保守结算且不补满。
- [ ] 两次自动恢复按 stepRef 跨 Run/继续/重启占用；普通等待、换 Run 或追加不清链，legacy_unknown 不当零。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/task-budget.test.ts test/browser-action-service.test.ts`，覆盖正常许可、3×0.4ms、共享租约、到期、崩溃和追加竞态，再运行 `npm run check`。
- [ ] 用真实单调时钟做一次到期/休眠探针；假时钟结果只证明算法，不证明真实到期。

**Dependencies:** R30-F5。

**Files likely touched:**
- `src/browser-execution-store.ts`
- `src/task-budget.ts`（新）
- `src/workbench.ts`
- `src/resident-worker.ts`
- `test/task-budget.test.ts`（新）

**Estimated scope:** Medium（5 个文件）。

### R30-F7：接通真实 Pi SDK 的可等待预算准入

**Description:** 使用已安装 Pi SDK 1.3.0 的可等待边界实现模型轮准入、最终发送前复查和最后获准轮语义；不把 `Session.subscribe` 的同步返回当成已持久化。

**Acceptance criteria:**
- [ ] 每个新模型轮在供应商发送前完成持久占用和有效租约检查；超时、到期、撤权和存储失败能阻止实际发送。
- [ ] 最后获准轮内工具可按剩余预算完成，下一模型轮必须重新准入；无时间或无轮数时只有契约允许的受限核对，不免费续跑。
- [ ] SDK 问答/方案等待共享账户；只有真正静默且模型挂起、业务门全关、无续跑回调时才暂停活动预算。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/pi-session.test.ts test/task-budget.test.ts`，用真实已安装 SDK 与可控供应商边界证明 await 和发送前拒绝，再运行 `npm run check`。
- [ ] 记录真实 SDK 测试与 FakeRuntime 测试各自证明范围；本轮不调用真实供应商。

**Dependencies:** R30-F6。

**Files likely touched:**
- `src/pi-session.ts`
- `src/pi-contract.ts`
- `src/task-budget.ts`
- `src/agent-contract.ts`
- `test/pi-session.test.ts`

**Estimated scope:** Medium（5 个文件）。

### R30-F8：实现关口所需的最小继续/追加原子事务

**Description:** 在宿主内部实现稳定继续/追加请求、Run/待办/预算/消息事件原子提交和崩溃恢复，仅满足 V01-07、V03-10 的确定性竞态验证；本任务不开放完整人工交接 UI，也不自动执行保存的意图。

**Acceptance criteria:**
- [ ] 停止未确认、业务未知未核对、目标/代次或预算资格不足时，不建可执行新 Run、不消费待办、不先预扣暗跑；saved/rejected 只保存明确意图。
- [ ] 合格继续的应用、待办消费、originRunRef/continueRequestRef 关联、适用预算占用及消息/事件在同一同步 SQLite 事务中提交或全部回滚。
- [ ] 同键同参只返回原结果，同键异参拒绝；追加不自动继续、不清停止/未知/恢复链、不延旧调用，重启和旧回调不双耗待办或补满预算。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/browser-continue.test.ts test/workspace-store.test.ts test/workspace.test.ts`，覆盖 B7/B8、响应丢失、取消竞争和重启，再运行 `npm run check`。
- [ ] 将 V04-08、V05-12 的事务判据拆成聚焦单元测试，不提前登记 V04/V05 正式场景已运行或通过；通过宿主测试控制面验证 V03-10 所需竞态，完整人工交接资格和交互仍在 H1/H4 验收。

**Dependencies:** R30-F7。

**Files likely touched:**
- `src/browser-execution-store.ts`
- `src/workbench.ts`
- `src/agent-store.ts`
- `test/browser-continue.test.ts`（新）
- `test/workspace-store.test.ts`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint F-C：预算与恢复事务就绪

- [ ] F6～F8 的真实 SDK await、真实到期、崩溃结算和继续/追加事务证据通过，完整 `npm test` 无回归。
- [ ] V03-09/10 所需的预算耗尽、最后获准轮、Run/待办/预算原子性均有可调用实现，不再隐式依赖 H 阶段。

### R30-F9：执行 V01 + V03 的 18 组真实关口

**Description:** 完成确定性测试控制面、B1～B5 屏障、三组本地合成页、观察器校准和脱敏证据包，在同一候选快照上逐项运行 V01 八组与 V03 十组；无须真实模型。

**Acceptance criteria:**
- [ ] 18 组及每个必测变体均有独立 caseId/variantId、资源 manifest、注入回执、时间线、停止/业务/预算/页面保留结论，无静默跳过。
- [ ] 所有实际发送来源进入覆盖清单；任一意外启动/激活、越权读取、重复发送、错误 confirmed 或无法收敛都停止扩大测试并保留事实。
- [ ] 汇总明确区分宿主替身、真实 Chrome、真实 SDK 和独立审阅证据；只有适用变体全部满足判据才允许进入从零闭环。

**Verification:**
- [ ] 先运行 `npm run check`、`npm test`、`npm run build` 和 `git diff --check`，再按已授权脚本串行执行真实 V01/V03；不得把测试脚本尚未存在写成可执行命令。
- [ ] 一名干净上下文审阅者核对原始证据与逐 variant 判定；失败、受阻和不确定项保留，不靠重跑正常路径变绿。

**Dependencies:** R30-F8；另需用户明确授权独立测试 Chrome、观察权限和本地合成服务运行范围。

**Files likely touched:**
- `scripts/browser-supervision-gate.ts`（新）
- `test/browser-supervision-gate.test.ts`（新）
- `test/fixtures/browser-supervision-pages.ts`
- `docs/browser-supervision-validation-plan.md`
- `docs/validation.md`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint F-D：第一片真实放行门

- [ ] V01 8/8、V03 10/10 及全部必测变体在明确支持的单一 macOS/Chrome/授权配置上有完整证据；否则保持不通过。
- [ ] 没有应用启动/激活 Chrome、关闭用户页面、任意 Python 旁路或由旧进程退出推导的停止通过。
- [ ] 用户审阅关口结果并明确批准下一片；本计划本身不授权自动进入 Z 阶段。

## Phase Z：从零任务闭环

### R30-Z1：完善受控模型工具与新观察循环

**Description:** 在 F3/F5 已收权的实际装配之上完善 Agent 观察—行动协议；新模式只向 Agent 暴露受控浏览器动作与既有结构化交互工具，宿主生成全部身份并把观察、行动依据、工具结果和核验分别投影到事件，旧 browser_exec 不作为回退。

**Acceptance criteria:**
- [ ] 实际工具装配不含任意 Python/CDP/宿主路径，Agent 的规划和观察来自最新绑定页面事实。
- [ ] 每个工具调用关联 Task/Session/Run/Execution/actionRef，dispatch、tool、verification 和业务结果分别展示。
- [ ] 查询/观察不获得后续派发权；旧观察、旧目标或旧 Run 结果不能解除当前门禁。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/pi-browser-runtime.test.ts test/pi-session.test.ts`，再运行 `npm run check`。
- [ ] 在真实 SDK、假供应商边界验证工具列表、参数拒绝和事件归属，不调用真实模型。

**Dependencies:** R30-F9 通过。

**Files likely touched:**
- `src/pi-browser.ts`
- `src/pi-session.ts`
- `src/worker-runtime.ts`
- `test/pi-browser-runtime.test.ts`
- `test/pi-session.test.ts`

**Estimated scope:** Medium（5 个文件）。

### R30-Z2：实现从零执行、有限纠错与可诊断失败

**Description:** 接通目标输入、后台建页、观察—规划—动作—核验循环和同一步最多两次恢复；把连接、目标、权限、预算、工具和业务失败转成用户可理解且保留技术引用的事件。

**Acceptance criteria:**
- [ ] 从零目标只创建一个后台任务页，完成前有独立核验；失败后恢复先重新观察，不重放未知或有后果动作。
- [ ] 同一步第三次失败、停止未确认、预算耗尽或目标失效时转入真实阻塞状态，不无限重试或自动重绑。
- [ ] 工作记录保留有界错误摘要、动作阶段和证据引用，原始 CDP/Profile/表单值不进入普通事件。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/browser-execution-loop.test.ts test/workspace.test.ts`，再运行 `npm run check`。
- [ ] 用确定性动作与本地提交页证明一次业务生效、响应丢失后仍只执行一次。

**Dependencies:** R30-Z1。

**Files likely touched:**
- `src/workbench.ts`
- `src/browser-action-service.ts`
- `src/browser-execution-store.ts`
- `test/browser-execution-loop.test.ts`（新）
- `test/workspace.test.ts`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint Z-A：无界面前先审执行真实性

- [ ] Z1～Z2 的宿主、SDK、存储和完整回归通过；Agent 不再只是转发 browser_exec。
- [ ] 独立审阅行动/核验/未知结果、恢复链和错误投影，无“工具 completed 即业务完成”的结论。

### R30-Z3：实现应用内只读实时画面

**Description:** 建立有界帧订阅、来源/采集序列/新鲜度和 Renderer 只读预览；不保存连续帧，不转发鼠标键盘，不抢焦点或清空草稿。

**Acceptance criteria:**
- [ ] 帧按 Task/目标/订阅代次在接收和显示两处校验，旧帧、重复/乱序/错归属帧不会闪入新任务。
- [ ] 静态页与心跳不伪报新图，慢消费者有界丢弃并明确旧现场/断连/无权限状态。
- [ ] 预览没有输入转发，宽窄窗口、任务切换和模态打开均保持草稿、焦点与滚动契约。

**Verification:**
- [ ] `npm run verify:ui`，另运行聚焦 `node --test --test-concurrency=1 test/browser-preview.test.ts`。
- [ ] 在真实 Electron 五档尺寸实际查看最新、旧现场、断连、无权限和任务切换；连续帧/桌面录像不落盘。

**Dependencies:** R30-Z2。

**Files likely touched:**
- `src/browser-preview-service.ts`（新）
- `src/electron/contract.ts`
- `src/electron/preload.ts`
- `src/renderer/features/tasks/AgentEvidencePreview.tsx`
- `test/browser-preview.test.ts`（新）

**Estimated scope:** Medium（5 个文件）。

### R30-Z4：实现四类关键截图及分阶段证据归属

**Description:** 实现完成核验、人工阻塞、继续后新基线、重要提交核对的采集意图、敏感抑制、临时写入、原子提交和数据库登记；实时预览帧不自动成为持久截图。

**Acceptance criteria:**
- [ ] 采集/写入前持久化 captureRequest 和唯一归属；敏感输入在采集前抑制，缺失/失败有明确说明。
- [ ] 未登记文件不可读，已登记但文件缺失与采集失败分别表达；旧 evidenceProductionEpoch 回调跨重启拒绝。
- [ ] 文件大小、引用和队列有界；归档保留证据。在后续清理片完成前，新模式永久删除由 Workbench 明确拒绝并保留任务、登记行和文件，不能经旧删除入口绕过或在途采集后失去归属。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/browser-evidence.test.ts`，用 B6/B9 覆盖采集、写入、提交和登记各崩溃点，再运行 `npm run check`。
- [ ] 检查临时文件、数据库行和实际图片归属；只使用合成敏感字段，不读取真实表单，并验证清理片就绪前的新模式删除拒绝及证据保留。

**Dependencies:** R30-Z2；删除清理属于后续 Phase H，不在本任务范围。

**Files likely touched:**
- `src/browser-evidence-service.ts`（新）
- `src/browser-evidence-files.ts`（新）
- `src/browser-execution-store.ts`
- `src/workbench.ts`
- `test/browser-evidence.test.ts`（新）

**Estimated scope:** Medium（5 个文件）。

### R30-Z5：完成从零入口及本片组合验收

**Description:** 将目标输入、后台连接等待、只读现场、行动/决策/结果、预算摘要和关键截图接入现有 Task Space，运行适用的 V02、V04、V05 与从零合成路径。

**Acceptance criteria:**
- [ ] 用户只输入目标即可创建后台任务；Chrome 不就绪时目标保存且等待，不出现浏览器弹窗或自动执行。
- [ ] 页面按固定问题区、阻塞、连接目标、现场、行动/核验、预算顺序呈现，错误和未知结果有下一步而非只显示失败。
- [ ] 本片适用的 V02/V04/V05 变体及从零路径有证据；未覆盖的人工恢复和已有页项目保持未勾。

**Verification:**
- [ ] `npm run verify:ui`、完整 `npm test`、`npm run build` 和 `git diff --check`；真实 Chrome 场景沿 R30-F9 同一授权/证据规则单独运行。
- [ ] 实际查看五档 Electron 状态及键盘/IME/草稿/焦点；独立审阅从零主链，不记作用户人工验收。

**Dependencies:** R30-Z2、R30-Z3、R30-Z4；真实运行另需对应授权。

**Files likely touched:**
- `src/workbench.ts`
- `src/renderer/features/tasks/NewTaskDialog.tsx`
- `src/renderer/pages/TaskSpacePage.tsx`
- `test/electron-real-screenshot.test.js`
- `scripts/browser-supervision-gate.ts`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint Z-B：从零任务闭环

- [ ] 从零目标可在授权测试 Chrome 后台完成，画面、行动、核验、错误、预算和关键截图来自同一真实归属。
- [ ] V02/V04/V05 本片适用项通过，其他项明确 pending；没有连续帧落盘、真实账号或公网业务测试。
- [ ] 用户确认从零片结果后再进入已有页交付。

## Phase E：已有标签页交付

### R30-E1：实现已有标签页的明确授权与交付入口

**Description:** 在真实宿主和现有新建/任务入口中展示已连接 Chrome 的允许清单，让用户明确交付单个已有页；交付只授该目标及声明范围，不扩展到同配置全部页面。

**Acceptance criteria:**
- [ ] A/B 同 URL 页只能按可信目标身份交付 A；B 的正文、截图和动作在宿主边界拒绝，不能只靠 UI 隐藏。
- [ ] 交付、取消交付和重复请求有稳定请求身份；页面变化、关页或重连使旧绑定失效，不自动猜替代页。
- [ ] UI 清楚区分“可列出”与“已授权读取/控制”，保留草稿、焦点和连接等待状态。

**Verification:**
- [ ] `npm run verify:ui` 与聚焦 `node --test --test-concurrency=1 test/chrome-access.test.ts test/workspace.test.ts`。
- [ ] 在独立测试 Chrome 对 A/B 页重跑 V01-03/06 和适用的越权负例，检查 B 标记未进入模型边界。

**Dependencies:** R30-Z5。

**Files likely touched:**
- `src/chrome-access.ts`
- `src/workbench.ts`
- `src/electron/contract.ts`
- `src/renderer/features/tasks/NewTaskDialog.tsx`
- `test/chrome-access.test.ts`

**Estimated scope:** Medium（5 个文件）。

### R30-E2：完成已有页断连、撤权、重启恢复与该片验收

**Description:** 补齐用户手动重连、重新授权、候选替代页登记和明确继续前的新观察，确保停止/未知/预算跨重启保留，旧回调只补原历史。

**Acceptance criteria:**
- [ ] 断连或重启不启动/激活 Chrome、不自动继续、不创建第二执行器；原目标和未决动作可查。
- [ ] 替代页只是候选，只有用户明确交付且原停止/未知门禁满足后才形成新绑定。
- [ ] 明确继续后先取得新观察，预算和恢复链不补满；首次新观察失败不重放旧动作。

**Verification:**
- [ ] 完整 `npm test`、`npm run check`，并串行重跑 V01/V03 受影响项及 V04 恢复变体。
- [ ] 真实 Electron 检查等待、重连、候选页、旧回执和草稿/焦点；证据记录实际 Chrome 版本和配置。

**Dependencies:** R30-E1；真实运行另需授权。

**Files likely touched:**
- `src/chrome-access.ts`
- `src/workbench.ts`
- `src/browser-execution-store.ts`
- `test/workspace.test.ts`
- `scripts/browser-supervision-gate.ts`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint E-A：已有页交付闭环

- [ ] 已有页授权、执行、停止、断连和明确恢复均有真实证据，清单权没有变成正文/控制权。
- [ ] V01/V03 回归和 V04 本片适用项通过；从零入口无回归。
- [ ] 用户确认后再进入完整人工恢复，不把普通继续当作人工交接已完成。

## Phase H：完整人工恢复、资源收口与交付

### R30-H1：实现人工交接 Run 映射与继续原子事务

**Description:** 在 F8 基础继续事务之上实现完整人工交接资格：撤权、模型静默和自动输入停止确认后结束原自动 Run，持久化 handoff 原因及原目标/绑定/连接代次；明确继续携带 handoffRef/revision 进入新关联 Run。

**Acceptance criteria:**
- [ ] 原 Run 使用现有 interrupted 终态并保留 handoff 原因；已有终态不改写，原 bindingRef/targetRef/connectionEpoch/bindingEpoch 不可变，停止未确认不建可执行新 Run。
- [ ] 明确继续复用 F8 的同步 SQLite 原子事务，并额外绑定 handoffRef/handoffRevision、originRunRef 与首次新观察；旧交接版本不能解新门禁。
- [ ] SDK 问答/方案等待升级为浏览器人工交接后旧回调失效、同一待办不双耗；applied 后取消或新交接不重复消费，普通继续不替代人工资格。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/browser-handoff.test.ts test/workspace-store.test.ts test/workspace.test.ts`，再运行 `npm run check`。
- [ ] 用 B7/B8 和重启故障注入验证 V04-06～09、V05-12 的原子性与旧回调归属。

**Dependencies:** R30-E2。

**Files likely touched:**
- `src/browser-execution-store.ts`
- `src/workbench.ts`
- `src/agent-store.ts`
- `test/browser-handoff.test.ts`（新）
- `test/workspace-store.test.ts`

**Estimated scope:** Medium（5 个文件）。

### R30-H2：实现继续/追加的严格宿主 IPC 与通道目录

**Description:** 为 H1 的宿主事务增加窄 IPC channel、严格输入 schema 和 handler，传递稳定 continueRequestRef、handoffRef/revision、草稿/版本校验和明确追加输入；本任务只完成主进程边界，不向 Renderer 暴露宿主内部身份。

**Acceptance criteria:**
- [ ] channel catalog、严格输入 schema 与 handler 同步支持继续和追加；未知字段、错 Task/Session、旧交接版本和同键异参在真实宿主边界拒绝。
- [ ] IPC 只返回脱敏资格、Run/请求状态和结构化错误；重复同键请求返回原结果，网络/进程响应丢失后由宿主读取核对，不自动重发。
- [ ] 新通道不接受宿主 target、连接、控制或预算代次、原始 CDP/Profile 或任意动作；既有消息/待办通道不绕过新门禁。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/electron-ipc.test.ts test/electron-ipc-channels.test.ts test/browser-handoff.test.ts`，再运行 `npm run check`。
- [ ] 用真实 IPC schema/handler 和合成宿主验证成功、重复、异参、旧版本、响应丢失与越权输入；本任务不连接 Chrome。

**Dependencies:** R30-H1。

**Files likely touched:**
- `src/electron/ipc-channels.ts`
- `src/electron/ipc-actions.ts`
- `test/electron-ipc.test.ts`
- `test/electron-ipc-channels.test.ts`
- `test/browser-handoff.test.ts`

**Estimated scope:** Medium（5 个文件）。

### R30-H3：向 Renderer 暴露继续/追加窄 API

**Description:** 在 H2 已验证的宿主通道上同步 GoalLeadApi 与 preload 显式桥接，只暴露继续/追加所需的白名单输入和脱敏结果，不增加通用 IPC 转发或第二条业务路径。

**Acceptance criteria:**
- [ ] GoalLeadApi、preload 与 H2 channel 名称/参数/返回类型一致，Renderer 只能通过显式方法调用对应通道。
- [ ] 类型与真实桥接测试覆盖成功和结构化失败；未知方法、额外字段及宿主内部身份不能经 Renderer 桥接注入。
- [ ] 不修改 H1/H2 事务语义，不因响应丢失在 preload 或 Renderer 自动重发。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/electron-ipc.test.ts test/electron-ipc-channels.test.ts test/browser-handoff.test.ts`，再运行 `npm run check`。
- [ ] 以合成宿主核对 Renderer API → preload → channel → handler 全链；本任务不连接 Chrome，也不实现完整人工界面。

**Dependencies:** R30-H2。

**Files likely touched:**
- `src/electron/contract.ts`
- `src/electron/preload.ts`
- `test/electron-ipc.test.ts`

**Estimated scope:** Medium（3 个文件）。

#### Checkpoint H-A：宿主与 IPC 边界可审阅

- [ ] H1～H3 的 Run/待办/预算事务、channel catalog、严格 handler 和 preload 桥接均有当前聚焦回归。
- [ ] Renderer 未获得宿主内部身份或通用转发能力，响应丢失和重复请求没有自动重发。
- [ ] 完整人工状态与交互仍由 H4 拥有，不把 IPC 就绪记为人工恢复已完成。

### R30-H4：实现完整人工状态、恢复和未知结果交互

**Description:** 按 SP-01～16 接入人工处理、真实外部 Chrome 操作、明确继续、追加预算、结果核对和 SDK 问答升级；长人工等待不保留可隐式续跑的 SDK turn。

**Acceptance criteria:**
- [ ] 人工阻塞、停止未确认、业务未知、连接丢失和预算耗尽分别呈现，主次操作不会互相替代或清草稿。
- [ ] 继续/追加只有在对应资格满足时才执行；追加成功但旧轮仍有效时保持真实执行状态，不提前显示“已停止，可继续”。
- [ ] SDK 合法等待沿原 Run，升级为浏览器人工交接后旧回调失效且同一待办不双耗；opener 失效回到同任务同层稳定入口。

**Verification:**
- [ ] `npm run verify:ui`、完整 `npm test` 和 `npm run build`；实际查看五档窗口、键盘、IME、Escape、焦点和草稿。
- [ ] 运行 V04/V05 人工交接变体及四条合成路径，区分自动检查、真实 Electron、真实 Chrome 与用户验收。

**Dependencies:** R30-H3；真实运行另需授权。

**Files likely touched:**
- `src/renderer/pages/TaskSpacePage.tsx`
- `src/renderer/features/tasks/TaskSpaceConversation.tsx`
- `src/renderer/features/tasks/task-message-gate.ts`
- `test/ui/task-lifecycle.test.tsx`
- `test/electron-real-screenshot.test.js`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint H-B：人工恢复可审阅

- [ ] 原 Run interrupted、新 Run 来源、待办/预算事务和首次新观察均有真实证据。
- [ ] SP-01～16 的适用状态及四条路径完成实际视觉检查，未知和未停止状态没有被成功文案掩盖。
- [ ] 独立 UI/交互审阅完成；用户人工验收仍单独记录。

### R30-H5：实现证据保留、任务删除与在途采集清理

**Description:** 实现删除前停止和证据生产撤代、持久 cleanup manifest、逐项安全清理、墓碑与显式重试；只清所属任务文件，不扫根、不动共享配置或用户 Chrome/页面。

**Acceptance criteria:**
- [ ] 删除与排队、采集后登记前、临时写、原子提交前后及登记回执丢失的竞争均可追踪；迟到采集被隔离或阻止删除。
- [ ] 符号链接、父链接、TOCTOU、跨 Task、不明归属和路径逃逸全部拒绝；清理失败保留 manifest/墓碑，不先删归属证据。
- [ ] 归档和删除后保留契约规定的用量/历史；显式幂等重试只处理原 manifest 仍可证明所属的项。只有停止、撤代、manifest、隔离和失败墓碑全部就绪后才解除 Z4 的新模式删除保护。

**Verification:**
- [ ] `node --test --test-concurrency=1 test/browser-evidence-cleanup.test.ts test/workspace.test.ts`，再运行 `npm run check`。
- [ ] 仅对专门创建的可丢弃 T1、保留对照 T2 和测试根哨兵执行 V06-01～10；真实历史、认证和日常 Profile 不作为故障对象。

**Dependencies:** R30-H4；真实删除测试需单独明确授权。

**Files likely touched:**
- `src/browser-evidence-cleanup.ts`（新）
- `src/browser-execution-store.ts`
- `src/workbench.ts`
- `test/browser-evidence-cleanup.test.ts`（新）
- `scripts/browser-supervision-gate.ts`

**Estimated scope:** Medium（5 个文件）。

### R30-H6：执行全量关口、独立审阅与交付收口

**Description:** 在同一最终源码快照运行六关口及完整工程门禁，回填实际支持矩阵和实现差距，完成安全/执行、存储/恢复、UI/交互独立审阅并准备用户人工验收。

**Acceptance criteria:**
- [ ] V01～V06 共 62 组及所有必测变体均有当前快照状态，所有实际能力/发送来源和适用平台组合无静默缺口。
- [ ] `npm run check`、`npm run build`、`npm test`、`npm run verify:ui` 和 `git diff --check` 通过；真实 SDK、真实 Chrome、真实休眠、Electron 和文件系统证据分别标明。
- [ ] 独立审阅的具体发现已修复并复验；正式文档只声明实际实现与支持范围，人工验收、Windows/Linux、打包签名和公网/真实账号未执行项明确保留。

**Verification:**
- [ ] 先完成工程门禁，再按授权串行执行六关口和四条合成路径；真实模型只操作本地合成页且需单独授权。
- [ ] 至少三路干净上下文只读审阅并对具体发现定点复核；最终由用户按人工验收文档明确通过或提出差异。

**Dependencies:** R30-H5；所有真实运行和删除范围须已有明确授权。

**Files likely touched:**
- `scripts/browser-supervision-gate.ts`
- `docs/browser-supervision-validation-plan.md`
- `docs/validation.md`
- `tasks/todo.md`
- `tasks/handoff.md`

**Estimated scope:** Medium（5 个文件）。

#### Checkpoint H-C：REQ-030 交付门

- [ ] 62 组结果和支持矩阵可审阅，没有把 blocked/inconclusive、文档审阅或旧首版证据算作通过。
- [ ] 当前实现、数据字典、架构、验证与任务状态一致；所有失败和限制有后续动作。
- [ ] 用户完成人工验收前，REQ-030 不标记为已验收；不自动提交、推送或扩大支持范围。

## 风险与停止条件

| 风险 | 停止条件与处理 |
| --- | --- |
| Chrome 后台建页、导航或弹窗路径激活窗口 | 任一真实激活即 V01/V03 failed；阻断该能力并回到接入方案，不降级系统输入 |
| 任意 Python、隐藏固定步骤或旧 daemon 仍可发送 | 发送来源覆盖不完整即停止关口；先收权和收敛，不进入模型任务 |
| 停止证据不足却显示 confirmed | 立即保持/恢复 unconfirmed，保留未决动作；不关闭 Chrome/页面制造证据 |
| v8 历史被当作零预算/零恢复或迁移失败 | 阻止自动执行；保留 legacy_unknown/recoveryRequired，只在合成副本修迁移 |
| 预扣、SDK 准入或三层计时器重复授予 | 阻止供应商/动作发送；修同一账户与准入所有者后重验真实 await/到期 |
| 文件与 SQLite 无跨系统事务 | 任阶段失败保留 capture/cleanup 收据；不可证明所属就不删除 |
| 任务膨胀超过约 5 个文件 | 执行前继续拆分并更新依赖，不靠扩大“预计文件”掩盖多子系统变更 |

## 当前授权边界与下一入口

- 本轮只追加计划、未勾任务和接手状态；没有修改源码、测试、配置、依赖或生成物，没有运行测试、构建、应用、模型或 Chrome。
- 下一入口是用户审阅本拆解并明确授权实际实施范围。即使批准 F1～F9 源码实施，也仍需在 F2 真实探针、F9 真实 V01/V03、后续真实模型和 H5 删除测试前确认各自运行资源与边界。
- 首版和其他历史条目的未勾人工验收、Windows/Linux、真实模型专项继续由原条目拥有，不因本计划自动执行。
