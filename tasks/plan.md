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
- 用户已确认当前任务数据都是开发假数据。任务库可直接以 v8 新建；模型、Thinking、供应商配置、`data/pi/settings.json`、`data/pi/auth.json` 与认证状态必须保留。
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
- 不实现旧任务迁移和兼容读取。实施时只删除开发任务库 `data/tasks.sqlite` 后重建；生产代码不得在启动时自动删除用户数据库。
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
- 旧开发任务迁移；本轮直接重建假任务库。

## Open Questions

当前无需要用户补充的产品问题。计划已批准并执行 A1–D1；未来若需新增项目、工作区、Agent 模板、执行权限、依赖或旧数据迁移，先更新规格并请求用户决定。
