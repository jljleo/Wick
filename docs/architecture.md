# GoalLead 目标架构

本文描述个人 Browser Use 控制台的模块方向。当前完成状态见 [README](../README.md) 与 [worker-runtime 规格](worker-runtime-spec.md)。更新于 2026-10-29。

## 总体结构

```text
群聊 IM + 任务卡片（后续）
  → 固定 Electron IPC（后续）
    → Pi Agent 与 browser_exec 工具（已实现）
      → worker-runtime（已实现）
        → 本地受控进程与隔离 Chromium launcher
          → Browser Use CLI / browser-harness
            → 独立 Chromium
```

Pi 负责理解任务和决定下一步，worker-runtime 只负责执行与生命周期，界面只消费明确的状态和结果。Browser Use CLI 不再引入第二套 Agent。

## 模块职责

| 模块 | 责任 | 当前状态 |
| --- | --- | --- |
| `worker-runtime` | WorkerId、ExecutionId、串行执行、取消、关闭和统一结果 | 已实现 |
| `worker-local` | 最小环境、stdin 代码、进程组、输出上限、截图与工作目录 | 已实现 |
| Chromium launcher | 启动独立 Profile 的 Chromium并提供 CDP | 已实现 |
| `pi-browser-runtime` | 向 Pi 提供 `browser_exec`，映射工具调用、取消和截图事件 | 已实现 |
| `group-workspace` | 群聊 IM、任务卡片、截图和结果展示 | 后续 |

## worker 边界

通用部分只包含身份和生命周期。Python、浏览器 session 和截图属于 browser-worker，不提前抽象成通用插件协议。

- 一个 worker 同时最多一个活动执行，busy 时不隐式排队。
- 每次执行有独立 ExecutionId；取消针对执行，关闭针对 worker。
- 结果区分 `completed / failed / timed_out / cancelled / unavailable`。
- 同一 session 保留浏览器状态，Python 变量不跨调用保留。
- 工作目录、Profile、harness runtime 和截图按 worker/session 隔离。
- 应用恢复、远程 worker 和其他 worker 类型不在 MVP。

## 本地执行安全

本地模式允许完整 Python，权限与当前 OS 用户相同。隔离浏览器 Profile 不等于隔离 Python。

宿主固定进程命令和环境，代码只通过 stdin 传递。模型不能选择可执行文件、宿主机路径、环境变量或进程参数。输出和截图数量有上限，取消与超时清理整个进程组，关闭时清理 daemon 和 launcher。

不读取真实 Chrome Profile，不转发 Pi 供应商凭证，关闭可关闭的遥测。网络出口和完整本机权限仍是明确风险，未来 Docker 需要独立规格，不在当前接口保留无效配置。

## Pi 工具与事件

每个驻留 Agent 使用 AgentId 作为 WorkerId，工具只能传 session、Python code 和 timeout。宿主生成 ExecutionId，Pi 的取消信号只取消对应执行。完整有界结果返回当前工具调用；started/finished 事件只保存有界摘要、身份、outcome 和截图相对引用。

浏览器元数据扩展现有 `AgentEvent`，经 resident 协议、SQLite 和 `events:get` 传递，不使用另一套 IPC。截图内容读取和展示留给群聊工作区。

## 群聊与卡片

群聊是用户和各任务 Agent 的统一沟通视图。直接发送创建新任务，回复或定向引用只继续对应任务，不默认广播。

一项任务保留一张卡片，重试和继续任务不复制卡片。详细点击、输入和滚动记录留在工作区，不把 IM 刷成动作日志。截图、状态和结果必须来自真实 worker 事件。

## 现有资产

继续复用 Electron、固定 preload/IPC、PiHost、模型认证、SQLite 事务、运行身份和进程恢复经验。Pi 浏览器工具已接入这些资产；群聊工作区仍未完成。

## 后续边界

- 并行通过多个独立 worker，不共享标签页或结果。
- Docker 只作为可选隔离增强，需验证权限、挂载、资源和网络。
- 真实账号、私有网络、敏感操作和远程执行分别设计授权边界。
