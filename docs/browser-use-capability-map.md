# Capability Map: 本地 Browser Use 群聊工作区

状态：Approved，用户已审阅并批准；默认本地、可选容器及通用 worker 演进边界已确认。日期：2026-10-29。

## 产品方向

面向个人用户的本地 Browser Use 控制台。用户通过类似群聊的 IM 创建和继续任务，通过卡片查看每项工作的状态、浏览器截图、动作与结果。现有 Pi Agent 负责推理，Browser Use CLI 负责浏览器控制。模型生成的 Python 在首版本机执行。

首版以个人、公开互联网任务为边界，不做 Computer Use、多人权限、云端调度、Docker 适配或真实账号默认接管。Docker 是以后可选的隔离增强。MVP 只实现本地 browser-worker，但基础 worker 协议与生命周期不得永久绑定浏览器，未来可以扩展到通用 worker。

| Module id | Responsibility | Depends on |
| --- | --- | --- |
| `worker-runtime` | 提供可扩展到通用 worker 的统一执行协议与生命周期，首版只实现本地 browser-worker；运行 Browser Use CLI/Chromium 并执行受控协议传入的 Python；返回文本、截图和错误；提供后续任务、停止、独立工作目录、依赖检查与执行风险披露 | — |
| `pi-browser-runtime` | 向现有 Pi Agent 提供 `browser_exec` 工具；把结构化任务、工具调用和取消映射到 worker；把步骤、截图、完成和失败转成现有运行事件及严格 IPC DTO，不感知具体执行适配 | `worker-runtime` |
| `group-workspace` | 人与任务 Agent 的群聊式 IM、任务卡片、选中任务的工作展示、截图与结果查看；明确新任务和继续任务的消息目标 | `pi-browser-runtime` |

Build order: `worker-runtime`（仅 browser-worker）→ `pi-browser-runtime` → `group-workspace`

## 已确认的架构边界

- 允许模型生成并执行完整 Python。首版在宿主机本地执行，必须清楚披露其拥有当前 OS 用户权限。
- 首版先跑通一个本地 browser-worker；通用任务、会话、执行和停止协议不得绑定 Browser Use CLI 或阻碍以后增加其他 worker 类型，首版也不提前实现这些类型。
- 本地模式使用独立浏览器 Profile 和最小环境变量，但不宣称具有文件、网络或系统调用隔离。
- worker 生命周期只能由宿主机固定实现管理，模型不能改变进程参数。Docker 不在首版提供配置、适配或镜像。
- 首版允许公开互联网任务，默认不使用宿主机网络、真实账号或真实凭证；宿主机与内网访问规则在 `container-worker` 规格中明确。
- Browser Use CLI 是浏览器执行器，现有 Pi 仍是 Agent；不再引入第二套 Browser Use Python Agent。
- Agent 自报完成不等于独立验证完成；首版展示实际动作、截图和结果，不虚构验证状态。

## 模块验收顺序

1. `worker-runtime`：只用本地 browser-worker 验证首版协议，不依赖 Electron 和模型；向受控 CLI 提交合成 Python，在合成网页完成读取、点击、输入和截图；验证协议、停止、超时、错误分类、独立 Profile 与风险披露。
2. `pi-browser-runtime`：用受控模型或工具回放驱动现有 Pi，验证工具参数、worker 身份、后续任务、取消、截图事件和错误分类。
3. `group-workspace`：用受控运行事件验收群聊目标路由、卡片状态、截图和结果；在两种 Electron 尺寸检查真实完整界面。

## 不在本地图内

- Computer Use、手机或其他桌面应用控制；通用 worker 只保留演进空间，不在 MVP 实现。
- Docker 适配、镜像、容器配置与容器验收，后续版本单独审阅。
- 多人团队、远程 worker、云端任务队列和定时调度。
- 通用插件市场、GoalSpec/Candidate/Verifier 搜索运行时。
- 默认读取用户真实 Chrome、Cookie、凭证或文件。
- 把 Docker 描述为绝对安全边界，或把 Agent 自报成功描述为独立验证。

此前未提交的 `docs/verifier-contract-spec.md` 属于已暂停方向，不属于本能力地图，后续单独清理，不据此实施。
