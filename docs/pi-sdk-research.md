# Pi SDK 接入能力核对

核对日期：2026-10-19。本文供接入方式选型参考，没有修改正式方案、安装依赖、读取凭证或调用模型。

## 官方入口与分层

当前 [Pi 官网](https://pi.dev/) 指向 `earendil-works/pi`，安装命令使用 `@earendil-works/pi-coding-agent`。接入时应以当前官方入口为准，避免照搬旧 `badlogic/pi-mono` 和旧 npm scope 的示例。

三个包的职责不同：

- [`pi-ai`](https://github.com/earendil-works/pi/blob/main/packages/ai/README.md) 统一模型请求、流式响应、provider 和认证。
- [`pi-agent-core`](https://github.com/earendil-works/pi/blob/main/packages/agent/README.md) 提供 Agent 循环、工具执行、事件和中途追加消息。
- [`pi-coding-agent`](https://pi.dev/docs/latest/sdk) 提供可嵌入 Node.js/Bun 的会话、工具、资源加载、历史持久化和压缩。

## 已核实的能力与边界

### 多模型不依赖各家 CLI

Pi 直接通过 provider 调用模型，支持内置 provider，也支持通过 `models.json` 配置兼容接口。特殊协议或 OAuth 可通过扩展适配。官方列出 Kimi For Coding 与 Moonshot AI；两者是不同的 provider 配置。[模型配置](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md)、[provider 说明](https://pi.dev/docs/latest/providers)

因此，“Pi 调用 Kimi 模型”不能理解成“驱动 Kimi CLI”。同理，Pi 的 OpenAI/Codex 模型入口不会自动继承 Codex CLI 的工具、审批、沙箱、提示词或会话行为。这是根据各层职责作出的架构判断。

### 可以统一工具权限，但没有默认 OS 沙箱

SDK 可显式指定工具。官方只读示例仅开放 `read`、`grep`、`find`、`ls`，没有 `bash`、`edit`、`write`。[只读工具示例](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/sdk/05-tools.ts)

这适合为需求分析、检索和审查建立受控工具集。不过，Pi 本身、扩展与子进程默认继承启动者权限，`cwd` 不限制访问其他路径；官方明确区分工具约束与操作系统隔离。[安全说明](https://pi.dev/docs/latest/security)

官方有通过 `@anthropic-ai/sandbox-runtime` 隔离 `bash` 的扩展示例。该示例只处理对应工具，不能视为整个 SDK 自动受到隔离。[沙箱扩展源码](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/extensions/sandbox/index.ts)

### 工具参数 Schema 不等于最终结果 Schema

`pi-ai` 支持 TypeBox 工具参数校验，以及依 provider/model 能力决定的 constrained sampling。`strict: "prefer"` 允许回退，`strict: "require"` 在不支持时拒绝请求。[工具约束文档](https://github.com/earendil-works/pi/blob/main/packages/ai/README.md#constrained-sampling-for-tools)

本次核对没有发现 `createAgentSession()` 自动接受最终答案 `outputSchema` 并保证交付结果的通用选项。[SDK 选项源码](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/sdk.ts)

对 CodeLead 的建议是定义 `submit_plan`、`submit_review` 等提交工具，在服务端校验参数和业务规则，校验成功后才落库并推进流程。还需处理模型没有调用提交工具、结果缺失以及重试耗尽。Schema 合法也不能证明计划合理或证据真实。这些属于应用设计建议。

### 认证需要独立设计

Pi 支持 API key 和部分 provider 的 OAuth，默认保存到自己的 `auth.json`。SDK 可用 `ModelRuntime` 指定独立认证文件路径，也能设置运行时 API key。[认证说明](https://pi.dev/docs/latest/providers)、[SDK 认证示例](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/sdk/09-api-keys-and-oauth.ts)

不能把本机 Codex/Kimi CLI 已登录视为 Pi 必然已认证。当前查阅的文档没有承诺自动导入这两种 CLI 的本地凭证。订阅可用范围、各 provider 的 OAuth 支持和真实余额仍需针对目标账号验证；本轮没有进行验证。

## 对 CodeLead 的建议

建议用 Pi SDK 统一内置 Agent 的运行方式，由 CodeLead 控制上下文、工具、事件、结构化提交和记忆。各阶段可以选择不同模型。需要保留用户现成 coding agent 的原生能力时，再通过可选 CLI 执行器调用它。

Electron 中可把 SDK 放在独立的 Node 子进程，由主进程管理生命周期，渲染进程只通过有限 IPC 展示结果和提交用户操作。这是进程组织建议，不是 Pi 强制的运行方式，也不构成 OS 沙箱。SDK 官方支持嵌入 Node.js/Bun，并把隔离子进程列为另一种集成需求。[SDK 文档](https://pi.dev/docs/latest/sdk)

下一步若确认采用此方向，先做一个有界验证：只读工具集、一个模型、一个 `submit_plan` 工具、结果校验、取消和会话恢复。Kimi 无额度时只验证配置与本地协议，不以假响应宣称真实推理通过。正式迁移前还需锁定依赖版本并核对该版本导出类型；本文链接的 `latest` 与 `main` 会变化。
