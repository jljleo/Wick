# CodeLead Electron 架构

本文描述当前实现；总管已能通过正式工具持久化任务组与待执行任务，worker 并行、文件写入、命令执行与方块内授权仍是 [后续产品切片](product.md)，不属于现有执行能力。

## 进程与模块

```text
web/ renderer
  → preload 固定桥接方法
  → Electron main：输入与来源校验、目录选择、服务生命周期
    → Workbench → Store（SQLite）
    → PiHost → utility process（pi-worker → pi-agent → SDK）
```

| 模块 | 当前责任 |
| --- | --- |
| `src/electron/main.ts` | 单实例、窗口、资源协议、目录选择令牌、IPC、启动恢复和退出收尾 |
| `src/electron/preload.ts` / `contract.ts` | 固定的 renderer 桥接方法与返回类型，不暴露原始 IPC |
| `src/workbench.ts` | 项目管理、总管提示词、按项目运行门禁、消息/事件/任务变更归属、取消与恢复 |
| `src/store.ts` | SQLite 项目、消息、运行、事件、任务组和任务持久化，任务依赖校验、项目删除事务及数据库升级 |
| `src/repository.ts` | 本地目录规范化、安全路径与文件枚举等底层仓库工具；保留的 Git/快照辅助函数不代表当前有编码流程 |
| `src/pi-host.ts` | 模型配置与认证生命周期、运行配置复制、子进程管理 |
| `src/pi-worker.ts` / `pi-contract.ts` | 子进程请求、结果、认证、事件及任务工具请求/结果协议与校验 |
| `src/pi-agent.ts` | SDK 会话、供应商目录、仓库只读工具与任务规划工具；详见 [运行时](agent-runtime.md) |
| `web/` | 原生 HTML/CSS/JavaScript 界面、项目选择、两层任务面板、聊天栏和全局设置 |
| `scripts/build.mjs` | esbuild 打包 main、worker、preload，并复制 renderer 资源至 `dist/` |

不启动本地 HTTP 应用服务。`codelead://app/` 只提供白名单静态资源，renderer 的业务请求经 IPC。主进程只允许自身窗口主 frame 和本地应用 URL 调用，参数使用严格 Schema 校验。添加项目必须使用系统目录选择器产生的短期、一次性令牌，不能由 renderer 任意指定路径。

## 数据与归属

数据库位于 `app.getPath('userData')/data/codelead.sqlite`，WAL 模式、外键开启，当前 `user_version=4`：

| 表 | 内容 |
| --- | --- |
| `projects` | 项目 ID、唯一规范目录、名称和创建时间 |
| `manager_messages` | 按项目保存的用户、回复和系统消息 |
| `runs` | 运行所属项目、类型、状态、PID、起止时间和错误 |
| `events` | 带项目/运行归属及递增游标的事件 |
| `task_groups` | 按项目保存任务组标题及创建/更新时间 |
| `agent_tasks` | 按项目与任务组保存待执行任务、说明、依赖及创建/更新时间 |

当前没有 workspace 或旧 session 领域表。`task_groups` 与 `agent_tasks` 是切片 b 的现行 Schema；任务只持久化 `pending` 状态，`depends_on` 只允许引用同项目、同任务组的既有任务，自依赖、跨项目/跨组引用和循环依赖均在写入事务内拒绝。

删除项目在一个事务内移除其消息、运行、事件、任务与任务组，不删除源码目录；所属项目忙或旧进程未确认停止时拒绝删除。SDK 会话及结果位于 `data/runs/<run-id>/`，项目删除当前不负责清理这些磁盘产物。

模型/思考配置、认证为应用全局数据，保存于 `data/pi/`；每次运行复制当时配置，不沿用旧版会话私有模型设计。界面偏好与最近项目位于 renderer localStorage，草稿仅按项目保留于内存。

## 兼容策略：v3 原位升级；更旧产品库不迁移

切片 b 将现行 v3 项目/对话库**原位升级到 v4**：只新增任务表并更新 `user_version`，保留 `projects`、`manager_messages`、`runs` 与 `events`，不会因任务结构升级整体重建 v3 数据。高于当前版本的数据库拒绝覆盖。

2026-10-22 产品转向前的 v0-v2 库仍不迁移旧会话、工作区、计划或知识数据。重建前先检查旧 projects/sessions 中的运行记录：running/interrupted 的 PID 仍存活或无法确认、记录无法校验时保留旧库并阻止启动，须先在旧版本确认停止；不自动终止旧进程。确认无未停止进程后关闭外键约束，删除已知旧表并创建当前 v4 表，再恢复外键（BUG-0040）。不会自动备份、弹出迁移确认或从旧 `.codelead/` 目录导入。

这是对旧产品状态的明确舍弃，不影响 v3→v4 的无损结构升级。源码目录和独立供应商配置不因数据库重建而被删除。更早版本的缺陷记录已退出当前台账，不再作为现行兼容策略依据。

## 运行与恢复

- 当前运行仍只有总管对话；总管可在这次运行中调用任务工具持久化规划。同一项目一次只能处理一条消息，不同项目可以分别运行；这不等于已经实现并行 worker。
- 发送后先持久化用户消息与运行，完成后保存回复；失败或取消保存系统消息和终态。流式增量以事件记录，renderer 按游标读取。
- 每次对话新建 SDK 会话，以当前项目的持久任务规划 JSON 及最近 16 条持久消息组成提示上下文；任务 ID 不依赖聊天历史保留，数据库保存的对话不等于全量历史都会发给模型。
- 启动将遗留运行标为 interrupted，不自动重放。仅处理可验证身份的旧进程；停止状态未确认时禁止新运行及项目删除，不杀无关进程。
- 正常退出停止当前运行并等待收尾、关闭服务和数据库。未发送草稿不参加退出保存。

## 安全与取舍

BrowserWindow 启用 `contextIsolation`、`sandbox`、`webSecurity`，关闭 `nodeIntegration`；禁止新窗口和外部导航。CSP 禁止 renderer 网络连接，模型及认证网络访问由运行时处理。

采用内置 SDK 而不是外部编码 CLI，以统一模型目录、认证和运行生命周期。SDK 置于 utility process，主进程保有应用状态；这隔离了生命周期，不提供操作系统级文件权限沙箱。

当前工具包括受控仓库读取与只写应用任务数据的规划工具；不注册 shell、edit、项目文件 write，也没有命令授权请求协议。任务工具参数不接受项目身份，主进程以当前 manager run 的可信项目上下文绑定归属并校验依赖。后续 worker 写入与命令执行必须新增明确的权限边界，不能从旧工作台批准流程推断其已存在。

## 官方接口参考

- [Electron Security](https://www.electronjs.org/docs/latest/tutorial/security)
- [Context Isolation](https://www.electronjs.org/docs/latest/tutorial/context-isolation)
- [protocol](https://www.electronjs.org/docs/latest/api/protocol)、[dialog](https://www.electronjs.org/docs/latest/api/dialog)、[IPC main](https://www.electronjs.org/docs/latest/api/ipc-main)
- [Node SQLite](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html)
