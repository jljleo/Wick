# CodeLead 当前架构

> 本页描述当前模块、数据流和安全边界。产品定位见 [PRODUCT](../PRODUCT.md)，稳定需求见 [requirements](requirements.md)，身份与行为协议见 [任务工作区规格](group-workspace-spec.md)，当前 schema 见 [数据字典](data-dictionary.md)。方向决定见 [ADR-0008](adr/0008-supervised-browser-workbench.md)。

## 应用结构

```text
Electron Main（可信宿主）
  ├─ Preload：严格 typed IPC
  ├─ Workbench：Task 生命周期、单一 Browser Agent 执行、待办、归档/删除
  ├─ SQLite schema v8：Task、Participant、Session、Message、Turn、Event、Usage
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
- Task Space 仍按参与者 Session 构建卡片和定向消息路径，但 schema v8 的创建入口只写入一张 Browser Agent 卡片。未来扩展参与者不能把当前单卡 UI 当作已经支持多 Agent。

## 模块职责

| 模块 | 当前负责什么 |
| --- | --- |
| `src/electron/main.ts` / `preload.ts` / `ipc-actions.ts` | 可信进程入口、严格 IPC 与 Bridge；不向 Renderer 暴露文件系统、任意 CDP 或任意进程能力 |
| `src/workbench.ts` | Task 创建、发送、暂停/取消、介入、任务级停止、归档/取消归档、删除与全局忙状态 |
| `src/workspace-contract.ts` / `workspace-store.ts` / `workspace-view.ts` | Task 与 Participant 契约、事务创建、视图聚合、用量快照和任务生命周期存储 |
| `src/agent-contract.ts` / `agent-store.ts` | Browser Agent Session、Message、Turn、Event 的契约与持久化 |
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

- SQLite `user_version=8`。全新库直接创建 Task/Session/Event/Usage schema；非空旧结构与未来版本都会被拒绝，当前不会自动改写、迁移或覆盖。
- 用户已确认当前任务都是开发假数据，可以删除任务数据库后重建。`data/pi/settings.json`、`data/pi/auth.json`、模型、Thinking、供应商和认证状态不在任务库删除路径内，必须保留。
- 删除 Task 会级联删除该 Session 的 Message、Turn、Event 与 Participant；`usage_records` 是历史快照，任务删除后继续保留，并通过 `available=false` 标识任务已不可用。
- 用量来自已持久化 SDK entry，以 `session_id + entry_id` 去重。金额不冒充供应商账单；缺失数据不推算为零。

## 当前不存在的模块

以下能力不属于 schema v8 或当前 IPC：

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
