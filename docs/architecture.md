# CodeLead Electron 架构

本文描述当前 Electron 应用的实现。产品工作流和未来动态计划方向见 [工作流方案](workflow-proposal.md)。

## 进程与模块责任

CodeLead 以本地桌面应用启动。用户通过系统目录选择器连接仓库，通过系统文件选择器导入 PRD。没有本地 HTTP 监听服务。Renderer 只渲染界面并调用窄范围 IPC，不直接读取仓库、启动进程或操作 SQLite。

`src/electron/main.ts` 创建唯一 Store、统一 Agent 运行时和 Workbench，启动时恢复中断任务，处理系统对话框并校验 IPC。SQLite 位于 `app.getPath('userData')/data`。Electron 单实例锁保证同一数据库只有一个应用写入者。

`src/electron/preload.ts` 通过 `contextBridge` 暴露固定命名方法，不暴露原始 IPC、Node、文件系统或 shell。Main 对每个调用验证发送窗口、主 frame、本地应用 URL 和严格 Schema。Renderer 的工作模型选择与供应商认证分别使用独立 API。

`src/workbench.ts` 是项目状态和任务生命周期的唯一所有者。它协调只读分析、批准与编码、只读审查、有限修复和记忆确认。`src/store.ts` 隐藏 SQLite 持久化格式。`src/repository.ts` 负责 Git 快照、diff、路径限制和证据读取。`src/documents.ts` 提取所选文档文字。

`src/pi-host.ts`、`src/pi-worker.ts` 和 `src/pi-agent.ts` 是运行时实现模块，分别负责进程生命周期、消息交互和 SDK 会话/工具调用。该 SDK 依赖被封装在这些模块内；Workbench 只使用通用 `Agent` 接口。分析、问答、编码和审查均由同一接口执行。运行时会话不取代 SQLite 的项目状态。

`web/` 保存桌面窗口内的 HTML/CSS/JavaScript renderer 资源；不会作为网站运行。`scripts/build.mjs` 用 esbuild 打包 Electron main、Agent worker 与 preload，并复制界面资源到 `dist/`。

## 安全与权限

BrowserWindow 使用 `nodeIntegration: false`、`contextIsolation: true`、`sandbox: true` 和 `webSecurity: true`。自定义 `codelead:` 安全协议只返回白名单静态资源。CSP 禁止页面网络连接；导航、新窗口和非主 frame IPC 被拒绝。

分析和审查只注册受控仓库读取工具。编码需先批准计划；文件工具验证真实仓库根目录，拒绝路径逃逸和符号链接。终端命令每次经主进程原生对话框询问后才会执行。获批命令以当前用户权限运行，所以可能访问仓库外的本机文件；应用不把工具约束宣称为操作系统沙箱。

供应商认证由主进程及运行时管理。Renderer 仅可填写当前认证流程要求的信息，不可读取认证文件或令牌。工作模型配置与供应商账号连接分离。账号连接成功不等于模型额度可用，真实访问由模型调用验证。

## 状态恢复与选择

项目、需求对话、计划、运行事件、验收与记忆由 SQLite 持有。各 Agent 运行的会话和回执保存在应用数据目录下。启动时先恢复项目记录并核实中断运行；不会自动重放 Agent 操作。窗口重载不会重复派发任务，事件可通过 SQLite 游标补读。

应用选择在 Electron 主进程持有 Store/Workbench，模型运行在独立 utility process。这样将 SDK 会话和推理生命周期隔离于主进程，同时避免为首版再增加本地 HTTP 服务或第二套应用状态恢复协议。

## 取舍

- 单用户、本地运行；按 Session ID 管理并行运行，同一任务禁止重复启动，不同任务可共享 Workspace 目录。取消和事件按所属 Run 路由。
- 直接在用户选择的 checkout 中执行，批准、编码和审查阶段检查仓库快照。
- 用户批准计划后才开放写入能力，终端操作仍逐条授权。
- 验收结论与实际运行证据分别展示，最终由用户确认。
- 项目记忆需要用户确认；来源变化后标记待核验。
- 旧原型 `.codelead/` 数据只在首次启动提示用户后迁移；不会静默覆盖或删除原目录。

## 官方接口

- [Electron Security](https://www.electronjs.org/docs/latest/tutorial/security)
- [Electron Context Isolation](https://www.electronjs.org/docs/latest/tutorial/context-isolation)
- [Electron protocol](https://www.electronjs.org/docs/latest/api/protocol)
- [Electron dialog](https://www.electronjs.org/docs/latest/api/dialog)
- [Electron IPC main](https://www.electronjs.org/docs/latest/api/ipc-main)
- [Node SQLite](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html)

共享工作区的默认目录不要求 Git；副本以 Git worktree 创建。RepositoryRecord.commonDir 可为空；本地只读分析与知识校验使用一致内容基线，编码与 diff 审查仍要求 Git。创建操作记录在应用数据目录 workspace-operations 中，先校验路径/分支，再创建并直接登记；数据库失败保留副本供相同操作重试，不依赖全局运行空闲。工作模型的配置锁与供应商认证的全局锁分别处理。详见 local-shared-workspace-spec.md。
