# Spec: pi-browser-runtime

状态：Approved，用户已审阅并批准。日期：2026-10-29。模块：`pi-browser-runtime`，依据已批准的 [Browser Use 能力地图](browser-use-capability-map.md) 和 [worker-runtime 规格](worker-runtime-spec.md)。

本文下文的 `events:get` 是首片时的历史读取通道名，不是要求恢复旧接口。新任务详情读取通过现行 Electron contract/preload 与 Workbench 的任务详情查询（`getTask`）归属校验后返回；事件持久化、安全身份与有界输出契约继续有效，具体接口以当前源码为准。

## Objective

> **阶段范围说明（2026-11-02）**：本文是 2026-10-29 `pi-browser-runtime` 首片批准规格。“本片不实现群聊/卡片/截图”和“不新增数据库/IPC”等是原交付范围，不是今天的功能状态。后续 v6 Task/AgentDefinition/TaskParticipant、任务内群聊和静态截图已单独实施；最新契约见 [任务工作区规格](group-workspace-spec.md)、[架构](architecture.md) 与 [R1–R8 状态](../tasks/todo.md)。实时 CDP 预览仍为后续 Task 12–15，不得混同静态截图。

把现有 Pi Agent 与本地 browser-worker 连成一条可取消、可观察的执行链：Pi 通过唯一的 `browser_exec` 工具提交 Python，宿主生成执行身份并调用 worker，再把结构化结果交还 Pi，同时通过现有运行事件和 IPC 暴露开始、结束、截图引用与失败分类。

本片不实现群聊、卡片或截图查看界面，不引入第二套 Agent，也不改变 Browser Use CLI 作为浏览器执行器的定位。

## Assumptions and Scope

- 沿用现有驻留 Pi session、`fauxProvider` 工具回放、SQLite 事件记录、`residentOutputSchema` 和 `events:get`，不增加另一套事件总线或 IPC 通道。
- 运行身份仍使用驻留会话的 AgentId（在 v6 中对应 TaskParticipant 的 sessionId），而不是可复用 AgentDefinition ID。只有获授 `browser` 工具的参与会话才创建 browser-worker，WorkerId 取该会话 AgentId；同 worker 串行，不同参与会话隔离工作目录和浏览器 Profile。
- worker 在 Agent 的 utility process 内创建，首次执行时才启动本地资源；Agent session 关闭时关闭 worker。模型不能直接创建、选择或关闭 worker。
- 本地执行仍允许完整 Python，拥有当前 OS 用户文件、网络和进程权限；本片不增加沙箱、Docker、远程执行或真实账号接管。
- 工具结果供当前 Pi 使用；运行事件供现有持久化与后续工作区使用。事件不复制完整 stdout/stderr，避免把大段浏览器输出写入消息历史。
- 不新增通用 worker 类型、并行调度、任务队列、数据库表、截图文件 IPC 或 UI。

## Contract and Behavior

### `browser_exec` 工具

1. 工具参数只允许：
   - `session`：浏览器会话名称，复用 worker 的严格格式与长度限制；相同值保留浏览器状态，不同值相互隔离。
   - `code`：完整 Python 源码，遵循 worker 的 50,000 字符上限。
   - `timeoutMs`：可选，本次准备与执行共用的期限；缺省和上下界沿用 worker 契约。
2. 参数对象拒绝额外字段。模型不能传 WorkerId、ExecutionId、宿主机路径、工作目录、Profile、环境变量、可执行文件或进程参数。
3. 宿主为每次调用生成 ExecutionId，并绑定当前 Agent 的 WorkerId。模型提供的同名字段不参与路由。
4. 工具描述明确：每次是新的 Python 解释器；相同 session 只保留浏览器状态，不保留 Python 变量；`completed` 仅表示进程成功，不是网页目标的独立验证。
5. 工具把 worker 的完整有界结果以 JSON 文本交还当前 Pi，包括 ExecutionId、outcome、exitCode、stdout、stderr、截图相对引用、truncated 和 message。正常返回的失败、超时、不可用也是结构化工具结果，不伪装成进程成功；取消仍由当前 turn 的取消语义终止。
6. 工具执行期间响应 Pi 的 AbortSignal，只取消本次 ExecutionId。结束后移除监听器；迟到结果不得进入后续 turn。
7. 同一 worker 忙碌时沿用 `unavailable`，不隐式排队。后续消息通过再次调用工具并复用 session 继续浏览器工作，本片不另建“任务续接”协议。

### Agent 与 worker 生命周期

1. `AgentOpen` 的内部宿主配置增加 browser-worker 所需的工作目录和固定 Browser Use 安装位置；这些字段由应用组合根提供，不来自 renderer、模型或项目文本。
2. 工作目录位于应用已有的 Agent 专属数据目录下。Browser Use 命令和 launcher 参数仍由固定实现构造，沿用锁定的 `workers/browser` 环境。
3. `openPiSession` 依据参与会话的 `toolIds` 快照显式装配：授权 `repository` 才有仓库只读工具，授权 `browser` 才有 `browser_exec`，授权 `delegate` 才有受控 `list_agents`/`request_agent`；未绑定工具不加载。系统提示、技能内容均不得扩大宿主工具或凭证权限。
4. session 正常关闭、打开失败后的清理和应用退出都必须关闭已创建的 worker；关闭等待活动执行清理，不终止其他 Agent 的资源。
5. 测试可通过宿主依赖注入提供受控 worker/executor；该注入口不进入 IPC、AgentOpen 的模型可见数据或生产配置界面。

### 运行事件与严格 DTO

1. 向后兼容地扩展现有 `AgentEvent`：保留 `kind/text/exitCode`，增加可选、严格的 `browser` 元数据。非浏览器工具和旧事件记录不需要迁移。
2. `browser` 至少包含：
   - `executionId`、`workerId`、`session`；
   - `phase: started | finished`；
   - `outcome`：开始为 null，结束为 worker 的五种 outcome；
   - `screenshots`：最多 4 个工作区相对引用；
   - `truncated`：是否发生输出或截图截断。
3. 每次调用产生一个有相同 ExecutionId 的 `started` 和一个 `finished` 事件：
   - 开始：`kind=status`，文本只说明浏览器执行已开始。
   - 完成：`completed` 使用 `change`；`failed/timed_out/unavailable` 使用 `error`；`cancelled` 使用 `status`。
   - 外层 `exitCode` 与 worker 结果一致。结束文本是有界摘要，不包含完整 stdout/stderr，不宣称目标已验证。
4. `browser_exec` 使用上述结构化事件，避免再发重复的通用“Agent 工具”开始事件；其他工具事件保持原样。
5. 浏览器元数据随现有 `agent_event` 进入 `residentOutputSchema`，由 `AgentRecords` 持久化，再通过 `AgentStoredEvent` 和 `events:get` 返回。每个边界都校验，不允许 renderer 注入 browser 字段或执行身份。
6. 本片只传截图相对引用，不向 renderer 暴露绝对路径，不读取截图内容，也不新增文件下载或自定义资源协议；查看能力留给 `group-workspace`。

### 错误与完成语义

- 参数错误、worker busy/closed、依赖不可用、代码失败、超时和取消保持可区分，不统一改写为“浏览器失败”。
- Pi 可依据工具 JSON 继续推理或说明失败；运行事件只记录实际执行事实。
- 工具或事件序列化异常不得留下未结算执行；当前 turn 失败时仍执行 worker 取消/关闭清理。
- 本地 Python 输出和网页内容都可能包含敏感信息，不声称自动脱敏。完整输出只进入当前 Pi 工具结果及 SDK 已有会话记录，不复制到浏览器事件文本。

## Tech Stack

- TypeScript 严格模式、Zod 4、TypeBox、Node.js 24 内置测试运行器。
- 现有 `@earendil-works/pi-coding-agent` 自定义工具、驻留 session、Electron utility process 和严格消息协议。
- 已完成的 `worker-runtime` / `worker-local`；不新增 npm 或 Python 依赖。

## Commands

```sh
node --test test/pi-browser-runtime.test.ts
node --test test/pi-session.test.ts
node --test test/electron-ipc.test.ts
node --test test/pi-browser-runtime-integration.test.ts
npm run check
npm test
npm run build
git diff --check
```

以上聚焦与集成测试现已存在。使用 `fauxProvider`、受控 executor 和合成网页，不要求真实模型供应商、账号或外部网站；当前执行结果另见 [验证记录](validation.md)。

## Project Structure

- `src/pi-browser.ts`：`browser_exec` 参数、工具结果、执行身份、取消和浏览器事件适配。
- `src/pi-session.ts`：注册工具、绑定当前 turn 的事件观察者和关闭 worker。
- `src/agent-contract.ts`、`src/pi-host.ts`、`src/workbench.ts`、`src/electron/main.ts`：传递宿主控制的 worker 配置，不增加 renderer 权限。
- `src/domain.ts`：现有运行事件的可选浏览器元数据。
- `src/agent-protocol.ts`、`src/agent-store.ts`、`src/electron/contract.ts`：沿用并验证现有事件传输，不另建平行 DTO。
- `test/pi-browser-runtime.test.ts`：工具、身份、取消、事件和序列化回归。
- `test/pi-browser-runtime-integration.test.ts`：受控 Pi 工具回放驱动真实本地 worker 与合成网页。
- `docs/validation.md`：记录实际验证和未覆盖范围。
- `tasks/plan.md`、`tasks/todo.md`：当前 R1–R8 依赖安排与唯一逐项完成状态；此文件保留首片历史范围。

不修改群聊界面，不创建 Docker、通用 worker 注册表或新的数据库结构。

## Code Style

沿用现有具名结果、Zod/TypeBox 边界校验和显式生命周期。浏览器适配依赖最小的 worker 执行/取消/关闭接口，不复制进程管理逻辑。

工具结果保持平台已有的 `AgentToolResult` 形式；运行事件复用 `request.onEvent`。事件桥只绑定当前 turn，异步回调不得捕获并写入已经结束的另一轮请求。

## Testing Strategy

按 RED → GREEN → 复核实施，先用受控 executor 证明行为，再做一次真实本地集成。

- 工具契约：参数上限、额外字段、默认/自定义 timeout；模型不能注入 WorkerId、ExecutionId、路径或命令。
- 结果回传：`fauxProvider` 发出 `browser_exec` 工具调用，下一轮上下文包含真实 JSON 结果；五类 outcome、退出码、截断和截图引用不丢失。
- 身份与后续执行：WorkerId 固定为 AgentId，每次 ExecutionId 不同；相同 session 复用，旧 turn 的迟到事件被丢弃。
- 取消与关闭：取消当前 Pi turn 只取消对应 ExecutionId；session 可继续使用，close 等待清理；一个 Agent 的取消/关闭不影响另一个。
- 事件与 DTO：同一 ExecutionId 的 started/finished、kind/outcome/exitCode 映射、无重复通用开始事件；经 resident 协议、SQLite 和 `events:get` 后元数据完整，非法数据被拒绝。
- 有界性：事件摘要有上限且不复制完整 stdout/stderr；截图仅含工作区相对引用。
- 真实集成：受控 Pi 工具回放驱动本地 Browser Use CLI，在合成网页完成一次读取或点击并返回截图；关闭后清理测试进程。无真实账号、真实 Chrome Profile 或外部网络目标。
- 至少对“取消只作用于当前 ExecutionId”或“旧 turn 不得发事件”做一次变异，证明回归能失败。

## Boundaries

以下 Always/Never 中仍有效的权限、数据与生命周期规则继续适用；Ask first 和 Success Criteria 的“不接入UI/IPC/数据库”等是2026-10-29首片边界。后续已有授权以[现行需求](requirements.md)和[工作区规格](group-workspace-spec.md)为准，不重复申请已批准的集成。真正新增的关键架构/权限或依赖取舍按根AGENTS与人工参与规范处理。

- Always：复用现有 Pi 和 worker；宿主生成路由身份；保持有界输出；先写失败测试；取消、关闭和迟到结果分别验证；只使用隔离测试 Profile。
- Ask first：新增依赖或 IPC 通道；改变数据库结构；接入真实模型/账号；增加截图文件传输或 UI；允许多 worker 并行；引入 Docker 或远程执行。
- Never：让模型控制进程配置；把完整浏览器输出刷入 IM；把本地 Python 称为沙箱；把 `completed` 称为独立验证；连接真实账号或外部网站做自动测试。

## Success Criteria

1. 现有 Pi 能通过 `browser_exec` 调用本地 worker，工具结果包含完整的有界执行事实，模型无法覆盖宿主身份和进程配置。
2. 相同 Agent/session 支持后续浏览器调用；取消、超时、失败、忙碌和关闭语义与 worker 一致，不污染其他 turn 或 Agent。
3. 开始/结束、截图相对引用和结果分类经现有事件、持久化与严格 IPC 可读取，无平行事件协议。
4. 受控模型回放和真实本地合成网页集成通过；完整测试、类型检查、构建和差异检查通过。
5. 未实现群聊、卡片、截图查看、Docker、通用 worker 或并行调度，文档不提前宣称这些能力完成。

## Open Questions

首片设计不再有待审阅问题。原截图读取、任务卡片和任务消息归属已由后续 [任务工作区规格](group-workspace-spec.md) 定义并阶段性实施；真实合成网页截图到新任务 UI 的受控轨迹及其限制见[验证记录](validation.md#2026-11-05-正式-electron-真实截图链进行中)，R5/R8 的剩余验收见[任务状态](../tasks/todo.md)。同一 Chromium 实时只读预览单列 Task 12–15，未实施。
