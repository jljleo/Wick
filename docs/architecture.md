# CodeLead 当前架构

> 本页解释**现在的模块与安全边界**，并注明尚未实现的目标。产品目标 [PRODUCT](../PRODUCT.md)，具体协议 [任务工作区](group-workspace-spec.md)，未来迁移 [统一任务空间计划](unified-task-space-plan.md)，工作进度 [todo](../tasks/todo.md)，既有技术选型历史 [ADR-0005](adr/0005-renderer-stack-migration.md)。

## 应用与身份

```text
Electron Main（可信宿主）
  ├─ Preload：严格 typed IPC / 会话、权限与路径验证
  ├─ Workbench：Task 状态、执行资格、待办/计划/委派
  ├─ SQLite：Task、Agent Definition、Participant、事件与用量
  └─ Pi Session：推理、工具调用、持久化会话
       ├─ request_agent：受控任务内委派
       └─ browser_exec：Browser Worker → Browser Use CLI → Chromium/Profile

React Renderer（不可信呈现边界）
  ├─ AppRail：新建、搜索/筛选、当前/活跃/历史 Task 与次级入口
  ├─ TaskSpacePage：taskId 对应的多个参与 Agent 卡片与聚焦
  ├─ TaskSpaceConversation：任务级消息/待办/成果
  ├─ Agent 配置、用量与设置
  └─ 只通过 Preload/GoalLeadApi 访问宿主
```

- 应用默认直接显示当前有效 Task Space；`shell.ts` 只恢复导航选中状态，不恢复执行。独立「全部工作」页已由 [ADR-0007](adr/0007-task-space-first-navigation.md) 取消。
- Task 是长期工作对象；Agent Definition 是可复用模板；Task Participant 目前以 Pi sessionId 识别。Browser Agent 是带 Browser Tool 的 Pi Agent，不增加必须的第二套推理 Runtime。
- 目标 Agent Instance 与 Browser Session 将有独立身份和资源 owner，允许同一 Task 同一 Definition 多实例；**当前** `joinTask()` 对相同 Definition 仍会复用 Participant，尚未具备真正同模板多实例。
- 所见多个卡片 ≠ 多个 Agent 真正并发；`Workbench` 全局执行门禁仍在。多实例、配额、控制 Lease、浏览器实时流单独按 [REQ-027/028](requirements.md#req-027) 实施。

## 运行与存储

| 模块 | 现在负责什么 |
| --- | --- |
| `src/electron/main.ts` / `preload.ts` | 可信进程入口与受限 Bridge；不将文件系统、任意 CDP、Python 能力暴露给 Renderer |
| `src/workbench.ts` | Task/参与者生命周期、人工请求、计划、执行门禁、串行委派、暂停/取消 |
| `src/workspace-contract.ts` / `workspace-store.ts` / `workspace-view.ts` | 任务/实例视图及持久化；配置快照、恢复、真实事件/用量 |
| `src/pi-session.ts` / `pi-host.ts` / `pi-browser.ts` | Pi Agent 会话、显式工具装配、Browser Tool 映射 |
| `src/worker-local.ts` / `workers/browser/` | Browser Use CLI、独立 Chromium/Profile、执行/取消/截图与资源清理 |
| `src/renderer/` | React 19/TypeScript，Tailwind 与语义 CSS；shadcn/ui（Radix-compatible）增量迁移，Dockview 用于聚焦 |
| 日志与诊断 | Main/Pi Worker 的 Pino JSONL、Python Worker 结构化日志、IPC requestId 和有界 Renderer 错误事件 |

- 新 Task 与默认 Pi 会话在存储事务内创建；既有 v5→v6 迁移必须保留历史 sessionId、JSONL、浏览器 Profile 与截图引用并保证回滚/幂等，见 [数据字典](data-dictionary.md) 和 [旧迁移方案](workspace-refactor.md#存储与恢复)。
- Agent 的 toolIds/skillIds 基于加入时的 Definition 快照装配；停用配置不能抹去历史，不能绕过宿主身份检查。
- 用量由持久化 SDK entry 去重归因，不依赖 Renderer 猜测；任务删除保留历史用量且进程退出后才能提交。

## Browser Runtime 与安全

Browser Worker 以 WorkerId / ExecutionId 区分运行与取消，独立 Profile、不直接接管用户常用 Chrome；相互之间以当前任务/参与会话路径隔离。执行结果、截图和错误有界，宿主检查实际路径和已登记事件。Python 具当前 OS 用户权限，**不是沙箱**；Renderer 不得绕过受限 IPC 直接使用 Browser/CDP。

目前只有真实静态证据；多浏览器 CDP 实时预览、动作级 Trace、人工 Browser 接管和有界并发均属于后续 [REQ-028](requirements.md#req-028)，不得从 UI 或演示截图推断已实现。

## OAuth 回调页面

Pi 授权回调页的 UI 适配以 `scripts/oauth-page.mjs` 和 `scripts/install-oauth-page.mjs` 为真实入口：成功页浅色中文、无 Logo、显示「已收到授权」并提示回到应用；错误页相同视觉，技术信息折叠于「查看错误详情」。收到回调≠凭证交换或保存成功。

构建/安装器只覆盖已审阅上游 SHA-256 或与当前仓库完全一致的副本，不因注释标记覆盖未知版本；升级 Pi 时必须复核共享页面模块路径、接口及 SHA-256。设备码等独立授权页不在适配范围；授权校验、服务和凭证处理保持原协议。

## 验证与证据

真实 Electron 检查 1500×960 / 1024×720，覆盖 Task/Session、待办、错误、长文、聚焦、输入和浏览器证据；IPC、迁移、权限、实际 Chromium 另以单独测试验证。实际命令见 `package.json`，当前证据见 [validation](validation.md)，人工验收不由自动截图代替。
