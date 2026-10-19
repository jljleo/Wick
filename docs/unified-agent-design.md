# 统一 Agent 与供应商连接

用户决定：移除外部编码 CLI，所有 Agent 任务统一由 Pi SDK 承载；界面不呈现 SDK 名称；供应商连接管理与任务中的模型使用分开。

## 调用方视角

- 在“供应商连接”页，对 OpenAI、Anthropic 等供应商独立完成认证；连接后显示该账号可用且当前 SDK 支持的模型。
- 在需求工作台选择当前 Agent 使用的模型。需求分析、编码、审查和修复经同一个运行入口派发。
- 批准计划时明确告知本次执行可修改当前仓库，并且命令执行需要逐项批准。

## 结构

```ts
type ProviderConnection = {
  id: string;
  name: string;
  authTypes: ('api_key' | 'oauth')[];
  connected: boolean;
  models: { id: string; name: string }[];
};

type AgentPreferences = {
  provider: string;
  model: string;
  timeoutMinutes: number;
  maxTurns: number;
};

interface AgentEngine {
  providers(): ProviderConnection[];
  connect(provider: string, method: 'api_key' | 'oauth'): Promise<void>;
  selectModel(input: { provider: string; model: string }): Promise<void>;
  run(request: AgentRequest): Promise<AgentResult | null>;
}
```

SDK 运行器是唯一 Agent 引擎。只读阶段使用 CodeLead 自己的受限来源工具和结构化提交；获准编码时，Pi SDK 使用项目读写工具，shell 命令每次经过主进程的用户确认。主进程继续拥有项目状态、执行生命周期与权限弹窗。供应商连接保存在 SDK 认证存储，当前模型偏好单独保存在应用配置。

## 方案取舍

方案 A 使用 Pi SDK 官方编码工具并隔离会话；以仓库范围的文件操作约束读写，以逐命令用户确认控制 shell。它能统一模型、认证和任务生命周期，同时把危险副作用明确交给应用权限边界。

方案 B 将每个 SDK 工具完全重写成 CodeLead 私有实现。它能自定义每个文件操作，但需重新维护编辑补丁、终端转发、工具协议和模型工具说明；调用方仍需理解更多内部接口，因此首版不采用。

接受的限制：进程内工具限制不构成 macOS 文件系统沙箱；读取工具继续屏蔽凭证和仓库外符号链接，shell 命令必须显示并由用户逐次批准。取消任务时等待当前工具与子进程退出，保留已发生改动并重新审查。

## 实施顺序

1. 让 SDK Agent 接受 coding 请求，加入仓库范围的 SDK 读写工具与逐命令确认。
2. 删除 CLI 管理器、协议适配器、命令探测、登录 UI 与对应 IPC；生命周期恢复改为识别 SDK worker。
3. 将供应商认证从模型选择中拆出；任务工作台只选择已连接账号中的可用模型。
4. 更新产品文档，移除“Pi 设置”和外部 CLI 描述。SDK 仅在架构说明中作为实现依赖出现。

## 目标边界

权限、配置和持久状态由 Electron 主进程与 Workbench 所有。Renderer 只调用固定 IPC。SDK Worker 不加载用户扩展、全局技能或项目 MCP。认证由 SDK 管理，Renderer 和项目记录不接触访问令牌。
