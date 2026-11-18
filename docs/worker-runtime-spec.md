# Spec: worker-runtime 与首个 browser-worker

状态：Approved，用户已审阅并批准；Docker 调整为后续版本。日期：2026-10-29。模块：`worker-runtime`，执行协议由本规格维护，当前模块边界见[架构](architecture.md)。实际函数、参数上限和安装依赖以 `src/worker-runtime.ts`、`src/worker-local.ts`、`workers/browser/` 与对应测试为准；当前实施计划见 [Browser Agent 首版实施计划](../tasks/plan.md)。

## REQ-030 演进适用范围（目标，未实现）

下文完整Python、自建Chromium/Profile和daemon/launcher回收描述既有worker。[REQ-030](requirements.md#req-030)日常Chrome模式按[接入](chrome-access-spec.md)与[执行](task-execution-spec.md)另分连接/输入/资源所有者；用户手动运行授权的Chrome和页面不能进入kill/close路径，不得用自有launcher回退或自动激活窗口。

目标适配器只消费宿主绑定的受控动作与同一Task许可；所有自动输入来源须可撤权并取停止证据，CLI退出、abort、队列空、租约过期或detach都不能独立证明停止。各消费者须独立于业务Promise自主到期撤权；重连/ready不重授预算，停止不依赖模型额度。converge与detach分开，失败保留实际资源引用及unconfirmed。任意Python不能成为新模式旁路；此目标不表示OS沙箱已实现。

关键截图与残留清理由[监督规格](task-supervision-spec.md)拥有文件操作协议，表/manifest/墓碑由[数据字典](data-dictionary.md#req-030-目标持久化契约尚未迁移)拥有；应用退出仅收敛/释放自有资源并保留用户Chrome/页面。具体支持能力、时限与安全文件API尚待实现和[六关口](browser-supervision-validation-plan.md)验证；本轮只同步文档，不运行worker或新增依赖。

## Objective

> **阶段范围说明（2026-11-02）**：本文保存 2026-10-29 首片 worker 的批准边界。文中“本片不接入 Pi / IPC / UI / 数据库”和“不提前建立”等描述只限制该首片当时的交付，并非今天整个产品仍未接入。后续 Pi/IPC 与任务工作区已有独立实现，现行身份、权限与交付状态以 [任务工作区规格](group-workspace-spec.md)、[架构](architecture.md) 和 [唯一任务状态](../tasks/todo.md) 为准。worker 仍属于本地完整 Python 执行器，**不构成 OS 沙箱**。

建立一个可停止、可取消、结果明确的本地 worker 执行模块，首版用它运行 Browser Use CLI 和 Chromium，使后续 Pi Agent 能委托浏览器工作，而不直接拼接进程命令或管理浏览器生命周期。

MVP 只实现本地 browser-worker。通用部分只抽象身份、生命周期、单次执行、取消和结果语义；浏览器会话、Python 代码和截图仍属于 browser-worker，不提前设计通用插件系统、任务队列、Docker 适配或其他 worker 类型。

## Assumptions and Scope

- 个人本地使用，现有 TypeScript/Electron 项目，Node.js 24 以上；不新增 npm 运行时依赖。
- 使用本机 `uv` 管理的 Python 3.12、固定版本 Browser Use CLI/browser-harness 和 Chromium。完整 Python 拥有当前 OS 用户权限，应用必须清楚披露，不能把本地模式描述为沙箱。
- Docker 是以后可选的隔离增强，本版不实现 Docker 适配、镜像、执行方式配置或相关测试，也不预留无效选项。
- 首版一个活动 browser-worker 即可，但接口按 WorkerId 路由。未来并行通过多个 worker 实现，不在单个 worker 内建立队列或并发执行。
- 每个 worker 有独立工作目录和浏览器 Profile。后续任务复用同一 worker 与浏览器状态，Python 解释器和变量不跨调用保留。
- 首片当时未接入 Electron IPC、Pi、群聊或卡片，也不处理应用重启后的 worker 恢复；后续 Task 与 Browser Agent 已集成。应用关闭时仍必须停止自己启动的执行与浏览器资源。
- 用户已批准清理此前暂停的产品方向。实施完成后删除不再使用的契约、测试、草案与旧规划文档，并重写产品、架构、词汇、设计和验证入口；保留仍被现有应用使用的 Pi、SQLite、认证和进程管理能力。

## Contract and Behavior

### 通用 worker 边界

1. 创建 worker 需要 WorkerId 和 worker 类型；首版类型只有 `browser`。WorkerId 用于全部执行、取消和关闭操作。
2. 通用句柄只提供当前执行、取消指定执行和关闭 worker 所需能力。创建、执行和关闭是显式操作，不使用模块级隐式单例。
3. 一个 worker 同时最多一个活动执行；并发调用返回明确的 `unavailable` 和 busy 说明，不隐式排队。不同 worker 的结果不得互相覆盖。
4. 每次执行有独立 ExecutionId。迟到输出必须携带原 ExecutionId，执行结束、取消或关闭后不得写入后续执行结果。
5. 取消只终止指定执行，尽量保留 worker 供后续任务使用；关闭终止活动执行并回收该 worker 拥有的浏览器和 daemon。两者不能混为一个操作。
6. 执行结果统一区分：
   - `completed`：进程退出码为 0；不代表网页任务已被独立验证。
   - `failed`：用户代码或 CLI 返回非零结果，保留有界 stdout/stderr。
   - `timed_out`：超过本次执行期限，已触发清理。
   - `cancelled`：由调用方明确取消，不描述为代码失败。
   - `unavailable`：依赖、worker 状态或生命周期不允许执行，与代码失败分开。
7. stdout、stderr、截图数量和结果大小必须有上限，超出时明确标记截断。
8. worker 关闭后拒绝新执行。重复取消或重复关闭应保持安全，不终止其他 worker 或无关进程。

### browser-worker 执行

1. 输入包含 ExecutionId、有界 Python 代码、浏览器 session 名称和本次超时；代码按用户已授权的完整 Python 能力执行，不用正则白名单冒充安全沙箱。
2. 调用方只传代码和受控参数，不能传宿主机路径、环境变量、可执行文件路径或进程启动参数。
3. Browser Use CLI 在独立进程组中运行，超时时清理整个进程组。代码通过 stdin 传递，不拼接 shell 命令。
4. 每次调用使用新的 Python 解释器；相同 session 复用浏览器 daemon、Cookie 和标签页。session 名称严格限制字符与长度。
5. 工作目录按 WorkerId 隔离。截图等产物必须复制或写入该目录，返回值只包含受控引用，不允许 CLI 输出任意宿主机路径供上层直接读取。
6. 返回退出码、有界输出、截图引用、工作区产物引用和截断标记。当前也不要求流式 Python stdout。
7. 禁用 Browser Use 可关闭的匿名遥测，不读取或转发现有 Pi 供应商凭证。browser-worker 本身不发起模型请求。
8. 启动前检查 `uv`、锁定 Python 环境和 Chromium 是否可用，错误指出缺失依赖，不自动执行安装器或下载脚本。
9. 只清理本模块启动并记录身份的进程，不能按通用进程名批量结束其他 Chrome、Python 或 Docker 进程。

## Tech Stack

- TypeScript 严格模式、Zod 4、Node.js 24 标准库和内置测试运行器。
- `uv`、Python 3.12、固定版本 Browser Use CLI/browser-harness、Chromium。
- 沿用 ESM 与 `.ts` 导入约定，不新增 npm 依赖，不调用 Pi 或真实模型。

Browser Use 官方接口依据：

- CLI：https://docs.browser-use.com/open-source/browser-use-cli
- 本地与 CDP 浏览器：https://docs.browser-use.com/open-source/customize/browser/basics

实施时须核对所锁定版本的官方文档与依赖清单，不能把示例中的浮动版本或未经检查的遥测设置直接带入产品。

## Commands

在仓库根目录执行：

```sh
node --test test/worker-runtime.test.ts
node --test test/worker-runtime-integration.test.ts
npm run check
npm test
npm run build
git diff --check
```

上述聚焦与集成测试现已存在；使用合成网页与合成 Python，不访问真实账号或外部任务网站。测试的最新执行结果见 [验证记录](validation.md)，不能用历史通过代替当前工作区验证。

## Project Structure

- `src/worker-runtime.ts`：WorkerId/ExecutionId、通用生命周期、结果 schema 和 browser-worker 创建入口。
- `src/worker-local.ts`：本地依赖检查、受控进程执行、浏览器 launcher、超时与清理。
- `workers/browser/pyproject.toml`、`workers/browser/uv.lock`：固定 Python 与 Browser Use 依赖。
- `workers/browser/launcher.py`：只启动隔离 Chromium 并提供 CDP，不创建 Browser Use Agent。
- `test/worker-runtime.test.ts`：协议、生命周期、并发、取消、错误和输出上限的受控测试。
- `test/worker-runtime-integration.test.ts`：真实本地执行、合成网页、截图和隔离检查。
- `docs/worker-runtime-spec.md`：本规格。
- `docs/validation.md`：实施后记录实际验证与未覆盖范围。
- `tasks/plan.md`、`tasks/todo.md`：当前实施计划与任务状态；`docs/unified-task-space-plan.md` 仅保留历史视觉与导航迁移资料。

首片当时不提前建立 IPC、UI、通用 worker 注册表、数据库表、Docker 文件、远程协议或其他 worker 类型；当前已集成的 IPC、UI 和 Task schema 以[架构](architecture.md)、[任务工作区规格](group-workspace-spec.md)与[数据字典](data-dictionary.md)为准。

## Code Style

沿用现有具名结果、Zod 边界校验和早返回。示例表达风格，不规定最终函数签名：

```ts
const request = browserExecutionSchema.parse(input);
const worker = workers.get(request.workerId);
if (!worker || worker.status !== 'ready') {
  return { kind: 'unavailable', message: 'Worker 不可执行。' };
}
return worker.execute(request);
```

进程命令由适配器根据固定参数构造，代码只通过 stdin 传递。所有执行都返回明确结果，未知异常不得伪装成用户代码失败。

## Testing Strategy

按 RED → GREEN → 复核实施。标准测试使用受控 fake CLI 覆盖大多数分支；真实本地集成测试使用合成网页，不访问外部服务。

- 契约：非法 WorkerId/ExecutionId、空代码、超长代码、非法 session 和超界超时被拒绝；模型字段不能注入命令、路径或环境变量。
- 生命周期：busy、重复取消、重复关闭、关闭后执行和迟到结果均有明确行为。
- 执行：合成 Python 完成页面读取、点击、输入和截图；退出码、非零失败、输出截断和截图引用符合结果契约。
- 会话：相同 worker/session 保留浏览器状态，Python 变量不保留；不同 worker 不共享标签页、工作目录或结果。
- 取消与超时：返回不同状态，清理进程组，后续执行不被旧输出污染。
- 本地环境：检查依赖诊断、独立 Profile、最小环境和进程组清理；风险披露有记录，不把本地模式称为隔离。
- 副作用：不读取真实凭证、不连接真实浏览器 Profile、不调用模型或真实外部网站，不清理非测试进程。

至少对一个取消或身份隔离分支做变异，证明回归能够失败。

## Boundaries

以下 Always/Never 中仍有效的权限、数据与生命周期规则继续适用；Ask first 和 Success Criteria 的“不接入UI/IPC/数据库”等是2026-10-29首片边界。后续已有授权以[现行需求](requirements.md)和[工作区规格](group-workspace-spec.md)为准，不重复申请已批准的集成。真正新增的关键架构/权限或依赖取舍按根AGENTS与人工参与规范处理。

- Always：披露完整 Python 权限；固定进程参数；限制输入输出；先写失败测试；取消与关闭分别验证；只清理自己启动的资源；锁定第三方依赖并核对官方文档。
- Ask first：新增 npm/Python 系统依赖或更改锁定版本；接 Pi、IPC、UI 或数据库；增加 Docker 或其他 worker 类型；允许真实账号/Profile、宿主机路径或内网访问；开放远程执行。
- Never：拼接 shell 命令；向任务环境转发无关凭证；把本地执行或输出脱敏宣称为安全隔离；执行未授权安装器；连接真实账号或外部网站做自动测试；把 CLI 退出成功描述为网页任务已独立验证。

## Success Criteria

1. 调用方能通过 browser-worker 接口执行完整 Python，模型不能改变进程环境。
2. 真实本地模式能在合成网页完成读取、点击、输入和截图，并返回有界、可区分的结果。
3. 单 worker 串行、不同 worker 隔离、后续浏览器会话、取消、超时、关闭和迟到结果行为明确且通过回归。
4. 本地依赖、独立 Profile、最小环境和进程组清理经过真实检查，完整权限风险被明确记录。
5. 聚焦测试、真实本地集成、完整测试、类型检查、构建和差异检查通过。
6. 不改变 Pi、IPC、数据库或界面行为，不提前实现 Docker 或通用 worker 类型，也不声称已经完成整个 Browser Use 产品闭环。
7. 旧方向实现及过期文档不再留作活跃项目入口；README、产品、架构、词汇、设计与验证记录只描述新的 Browser Use 方向及真实完成状态。

## Open Questions

首片无尚待选择的实现方案；实际依赖锁定在 `workers/browser/uv.lock`，安装步骤见 [README](../README.md)，数值上限由 worker 契约与测试核对。Docker、远程 worker 和其他 worker 类型仍属后续独立决策；现行任务/参与会话的崩溃恢复和执行门禁还须按 R4/R8 补完真实进程验证，不能据本首片规格宣称通过。
