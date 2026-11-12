# Spec: Browser Agent 首版

状态：**已批准（2026-11-11）**。工作 ID：`CHG-20261111-browser-task-first`。用户以“继续”批准本文，技术决定见 [ADR-0008](adr/0008-supervised-browser-workbench.md)，实施计划见 [Browser Agent 首版实施计划](../tasks/plan.md)。本文维护产品行为与验收要求；实现状态只维护在 [todo](../tasks/todo.md)，运行证据只追加到 [validation](validation.md)。

本文描述一个内聚能力：**无项目、单一内置 Browser Agent、完整任务管理**。它替代当前需求与界面文档中关于项目选择、项目筛选、用户管理 Agent 模板以及“执行中不能归档”的旧约定；获批后，实现同一变更时同步更新那些正式文档。

## Objective

CodeLead 首版定位为**可监督的 Browser Agent 工作台**。用户给出一个网页任务，系统创建一个独立任务和 Browser Agent 会话；用户能够观察进度、回答问题、审批方案、暂停介入、取消执行，并查看结果与静态截图。

首版优先把一条主路线跑通：

`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档或删除`

成功标准不是做成通用 Agent 平台，而是让用户不配置项目、目录、Agent 角色或模板，也能安全地完成并管理网页任务。

## Product Decisions

### 单一内置 Agent

- 每个新任务原子创建一个内置 Browser Agent 会话。
- 宿主固定授予浏览器和人工交互能力，不装配 repository、shell 专用工具、直接文件 API 或自动委派工具。
- 唯一本地执行工具 `browser_exec` 运行完整 Python，拥有当前 OS 用户的文件、网络和进程权限，**不是沙箱**。工具集合固定不等于权限沙箱；首次执行必须明确披露，用户只应运行可信任务。
- 用户不能选择、创建、编辑、停用或向任务添加 Agent 模板。
- 删除 Agent 管理页面、模板编辑入口和对应 IPC。
- 保留 `Task → Session → Run` 身份结构以及现有 Task Space 多卡片、排序、调宽、聚焦和定向消息能力。首版通常只有一张 Browser Agent 卡片；未来增加参与 Agent 时扩展现有 Session，不重做任务模型。

### 删除项目概念

- 新任务创建请求只接收任务目标与可选模型；不接收项目、目录、模板或执行路径。
- 任务、会话、运行、消息、事件、截图和审批使用 `taskId`、`sessionId`、`runId` 等对象身份校验归属。
- 删除项目表、项目选择器、项目筛选、项目管理页面、项目 IPC 和“恢复上次项目”设置。
- 不使用 nullable `projectId`、固定默认项目 ID 或其他隐藏项目作为过渡。
- 浏览器工作目录由应用按任务或会话管理；它是应用资源边界，不是操作系统沙箱。
- 当前任务数据都是开发假数据。获批实现时可以直接重建无项目任务数据库，不做旧任务迁移；模型、Thinking、供应商配置和认证数据与任务数据库分离，必须保留。
- 未来若需要代码工作区或任务分组，可以给任务增加可选关联；该关联不参与现有任务、会话、截图或审批的身份基础，因此不需要现在预建项目表。

### 完整任务管理

保留任务搜索、状态筛选、当前任务和活跃/历史分组，并补齐：

- 重命名。
- 归档与取消归档。
- 带确认的永久删除。
- 继续对话、回答澄清、审批方案、暂停介入、取消和退出进程。
- 模型、Thinking、截图、证据、草稿保护和用量查询。

归档、取消归档和重命名都不自动启动或恢复执行。

### 归档流程

归档表示任务退出普通关注列表，不删除消息、截图、会话记录或已发生用量。

**任务没有活动执行或待办时**

直接归档，不额外确认。任务进入「已归档」，可通过取消归档恢复。

**任务正在执行、停止中或存在人工待办时**

显示「停止并归档此任务？」确认：

1. 用户取消时，任务状态和执行保持不变。
2. 用户确认后，取消当前执行和关联子会话，并取消未处理的人工请求；不替用户回答、审批或执行旧动作。
3. 等待执行停止得到确认。
4. 停止成功后写入 `archivedAt`，把任务移入「已归档」。
5. 停止失败时任务保持未归档，显示可操作错误；不能出现后台仍在执行、界面却显示已归档的状态。

归档请求的提交状态与执行停止分开记录。归档接口的返回丢失时，界面先重新读取任务确认 `archivedAt`，不能自动重复停止或归档。

**取消归档**

- 只恢复任务入口和记录，不自动恢复或重放之前的执行。
- 之前被取消的澄清和审批保持失效；用户检查上下文后明确发送新消息，Agent 如需信息必须创建新请求。
- 任务原本的暂停状态可以保留；若仍处于暂停，发送前继续使用「调整并继续」流程。

### 删除任务

- 永久删除必须明确确认，并说明会删除任务本地记录；已发生用量按现有快照策略保留。
- 活动任务或存在待办时，确认文案明确为「停止并删除此任务？」。确认后先取消执行、取消待办并等待关联进程退出，再删除记录。
- 停止或退出未确认时不得删除，保留任务与可诊断错误。
- 删除后清理该任务草稿和失效导航，不复活迟到响应。

## Commands

以下命令以当前 `package.json` 为准：

```text
Type check: npm run check
Build:      npm run build
UI tests:   npm run test:ui
All tests:  npm test
Browser acceptance: npm run accept:browser -- --auto
```

实现阶段先运行受影响的最小聚焦测试，再按风险执行类型检查、构建、UI 回归、Node/Electron/Chromium 回归和适用的真实 Electron 验证。没有配置的 lint、覆盖率或可访问性门禁不能写成已执行。

## Project Structure

```text
src/
  agent-contract.ts       Browser Agent 会话、运行和事件契约
  agent-store.ts          会话、消息、运行和事件持久化
  workspace-contract.ts   任务、参与者、归档和用量契约
  workspace-store.ts      任务生命周期与参与者存储
  workbench.ts            创建、执行、停止、归档和删除的业务门禁
  store.ts                SQLite schema、版本门禁和存储组合
  electron/               IPC、preload 与主进程装配
  renderer/
    app/                  全局 Shell、任务导航和顶栏
    features/tasks/       新建、详情、卡片、对话、待办和证据
    pages/                Task Space 与用量
test/                     Node、Electron、SQLite 和浏览器集成测试
test/ui/                  React Renderer 行为回归
docs/                     当前规格、需求、数据字典和验证证据
tasks/                    当前计划、状态和接手入口
```

实现时沿现有模块职责修改，不新增通用项目、模板或未来多 Agent 框架。

## Code Style

沿用 React 19、TypeScript strict、Electron、SQLite、Zod 和现有 shadcn/ui 组件。输入在拥有边界校验一次，内部传递已验证类型；业务状态由服务层决定，renderer 不复制权限判断。

```ts
type TaskRecord = {
  id: string;
  title: string;
  primarySessionId: string;
  paused: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

async function archiveTask(taskId: string) {
  await stopActiveWork(taskId);
  store.workspace.archiveTask(taskId, new Date().toISOString());
  return store.workspace.task(taskId);
}
```

代码示例表达职责方向，不规定最终函数签名。命名使用任务领域术语；注释只解释非显然约束和取舍。

## Testing Strategy

| 层级 | 必须覆盖 |
| --- | --- |
| 契约与存储 | 无项目 schema；任务 CRUD；归档状态持久化；停止失败不归档；重复打开幂等；设置文件不受任务库重建影响 |
| 服务与执行 | 创建取消无写入；首次发送未知结果不重发；活动/待办任务停止后归档；取消归档不执行；删除等待进程退出；Browser Agent 工具权限固定 |
| Renderer | 零任务直接创建；搜索/筛选；重命名；空闲直接归档；活动任务确认后归档；取消归档；删除确认；窄窗口、焦点、Escape、IME 和草稿 |
| 真实 Electron | 真实 IPC、SQLite、Chromium 和 preload；零任务创建；归档停止与失败；取消归档；截图归属；任务库重建后设置仍在 |
| Browser 验收 | 受控网页真实浏览器流程；会话继续、暂停/取消、截图和资源清理 |

安全与身份回归不能因为删除项目而减弱。未登记的截图、跨任务事件、迟到响应、路径逃逸、非 PNG、超限文件、重复归档和重复删除仍需有拒绝路径。旧的领域 Agent/委派测试如果只服务于被删除功能，可以随功能移除；仍保护浏览器任务、审批、取消、用量和文件边界的安全测试必须保留或改写。

真实模型完整业务链、独立审阅和用户人工验收分别记录，不能由类型检查、合成 fixture 或截图存在替代。

## Boundaries

### Always

- 修改前核对全部调用者、IPC/preload、持久化、fixture、测试和正式文档。
- 保持任务、会话、运行、事件、截图和审批的身份校验。
- 归档前确认活动执行已停止；删除前确认关联进程已退出。
- 保持草稿隔离、未知写入不自动重放和迟到响应不复活旧对象。
- 在真实目标环境验证关键 UI 状态，并分别报告自动检查、独立审阅和人工验收。
- 同步更新需求、数据字典、架构/工作区规格、todo、handoff 和 validation。

### Ask First

- 删除开发任务库以外的用户数据，或改变已确认的“无迁移、直接重建开发任务库”前提。
- 增加依赖、扩展 Browser Agent 工具权限或引入自动委派。
- 新增项目/工作区、多 Agent、Computer Use、实时预览或人工浏览器接管。
- 修改认证、供应商配置的存储位置或删除现有配置。

### Never

- 用隐藏默认项目、固定 `projectId` 或兼容层继续维持项目概念。
- 保留用户可管理的 Agent 模板作为首版捷径。
- 在 Browser Agent 上新增 repository、shell 专用工具、直接文件 API 或 delegate，或缩减对 `browser_exec` 完整 Python 权限的披露。
- 后台执行未停止却显示归档成功。
- 取消归档后自动重放消息、审批、停止前的动作或失败执行。
- 删除失败测试、安全断言或质量门禁来适配新结构。
- 删除任务数据库时一并删除模型设置、供应商配置或认证凭证。

## Success Criteria

1. 零任务用户不选择项目或 Agent，直接创建并发送一个网页任务；取消首次授权不产生任务或消息。
2. 新任务只包含一个内置 Browser Agent 会话，工具集合固定为宿主允许的浏览器和人工交互能力。
3. 界面、IPC、持久化契约和新建请求中不存在项目选择、项目归属或项目筛选；开发任务库可直接以无项目 schema 重建。
4. 用户能搜索、筛选、重命名、归档、取消归档和确认删除任务，状态在重启后保持。
5. 空闲任务可直接归档；执行中或有人工待办的任务经确认后停止，停止成功才归档。
6. 停止失败时任务保持未归档并显示错误；重复或未知归档结果不会造成双重执行。
7. 取消归档不自动恢复执行，旧待办不复活；用户可以明确发送新消息继续任务。
8. 删除活动任务会先停止并退出关联进程，停止未确认时不删除记录；用量快照保留。
9. 任务库重建后，已有模型、Thinking、供应商配置和认证状态仍可用。
10. 现有任务空间多卡片、排序、调宽、聚焦、对话、审批、暂停、截图、证据和用量能力不回归。
11. `npm run check`、`npm run build`、`npm run test:ui`、`npm test` 和适用的真实 Electron/Browser 验收通过；未执行项明确列出。

## Open Questions

当前无未决产品问题。以下内容明确不在首版：项目或任务分组、用户管理 Agent、多 Agent 自动委派、并发多实例、Computer Use、实时浏览器预览和人工接管。

批准记录：2026-11-11，用户明确继续推进本规格。实施顺序、依赖和验证以 [Browser Agent 首版实施计划](../tasks/plan.md) 为准。
