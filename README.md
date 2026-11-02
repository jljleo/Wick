# GoalLead

GoalLead 是面向个人用户的本地任务工作区。目标界面从跨项目首页处理待办，在独立任务页与通用或领域 Agent 沟通、查看真实工作和成果，并追溯用量。产品方向以 [PRODUCT.md](PRODUCT.md) 为唯一入口。

Pi Agent 负责推理，Browser Use CLI 负责浏览器控制。本地执行链以及首页 A/任务工作区主体已接入当前源码。2026-11-02 用户选择首页 A 并授权[整体重构](docs/workspace-refactor.md)：任务/配置/参与会话分离、任务内受控串行协作、skills 与真实用量已完成阶段性实现，但专项集成、独立审阅和人工验收仍有缺口。逐项状态以 [tasks/todo.md](tasks/todo.md) 为准，验证证据见 [validation](docs/validation.md)。

## 当前实现

已完成：

- 本地 worker 的执行、取消、超时、关闭和统一结果契约。
- 独立 Chromium Profile、Browser Use CLI、会话保持、截图和独立工作目录。
- 输出上限、最小环境变量、进程组清理以及真实合成网页集成测试。
- Pi 的 `browser_exec` 工具、宿主 ExecutionId、取消映射和结构化工具结果。
- 浏览器 started/finished 事件经现有 SQLite 与严格 IPC 传递，包含截图相对引用。
- 任务内群聊、人工确认/选择/输入与方案响应，以及首次本地执行权限披露。
- 任务与请求隔离的草稿、失败保留输入、未知创建/发送结果不自动重放；小窗口可进入独立任务详情。
- 动态人工问答与持续澄清：按实际缺口开放问答/选择/核对，可部分回答；预设答案与无编号自由填写互斥，下一轮沿用已确认信息。用户对新工作区交互仍待人工验收。

重构主体已接入（仍待收口验证）：

- 首页 A 跨项目待办优先、独立任务页及每任务群聊，已通过两档 Electron 合成场景。
- 可复用 Agent 配置、隔离任务参与会话与按需受控串行委派，已有存储、宿主及 FakeRuntime 回归，真实驻留父子链仍待完整验证。
- 有限宿主管理 skills 的绑定/按 ID 读取、SDK entry 去重用量和归因页面，取消/崩溃补录与全部筛选仍待专项复核。
- 任务详情已接入方案、暂停/介入、记录及登记静态截图读取；真实合成网页到任务内群聊/截图的整条链尚待 R5/R8 集成验收。

保留后续未完成项：同一 Chromium 只读实时预览（原 Task 12–15，本轮不实施）。任务间并行、Docker、Computer Use、团队和云端调度不在本轮。全局仍为一个实际执行任务。

需求不明确时，Agent 可通过开放问答、选项、举例或理解核对持续多轮澄清；每次请求真实等待回应，沿用同一任务与已知信息，需求足够明确后给出方案供讨论确认。问答形式由当前缺口决定，不固定模板或总轮数。

## 安全边界

本地 worker 允许执行完整 Python，拥有当前 OS 用户的文件、网络和进程权限。它不是沙箱。默认使用独立浏览器 Profile，不连接用户正在使用的 Chrome，不向执行环境转发模型供应商凭证。

不要在不受信任的任务中使用真实账号或敏感文件。Docker 隔离将在后续版本单独设计和验收。

## 环境与安装

需要 Node.js 24 或更新版本、npm 和 `uv`。Python 与 Browser Use 依赖由项目锁定，不使用系统 Python。

```sh
npm install
uv sync --project workers/browser
uv run --project workers/browser browser-use install
```

最后一条命令按 Browser Use 官方安装方式下载 Chromium，只需在首次安装或浏览器版本变化时执行。

## 开发运行

```sh
npm start
```

这会启动当前源码构建的 Electron 工作区。首页 A/任务工作区主体已在源码中，但专项集成、独立审阅和用户人工验收仍按 todo 分片收口；测试 fixture、原型和用户选样不代表生产闭环已完成。实时预览仍是后续任务。

| 命令 | 用途 |
| --- | --- |
| `npm start` / `npm run dev` | 构建并启动 Electron |
| `npm run build` | 构建到 `dist/` |
| `npm run check` | TypeScript 静态检查 |
| `npm test` | 自动测试，包括真实本地 browser-worker 合成网页集成 |
| `npm run accept:browser` | 分步浏览器人工验收演示，保留截图与报告，详见人工验收步骤 |
| `node --test test/worker-runtime.test.ts` | worker 契约与受控进程测试 |
| `node --test test/worker-runtime-integration.test.ts` | 真实 Chromium 与 Browser Use CLI 集成 |
| `node --test test/pi-browser-runtime.test.ts` | Pi 工具、取消与事件契约 |
| `node --test test/pi-browser-runtime-integration.test.ts` | 受控 Pi 回放驱动真实本地浏览器 |

隔离 Electron 数据使用 `GOALLEAD_USER_DATA_DIR` 指定独立目录。测试不得连接真实账号、真实浏览器 Profile 或外部网站。

## 文档入口

- [产品约定](PRODUCT.md)
- [整体重构方案](docs/workspace-refactor.md)与[工作区规格](docs/group-workspace-spec.md)
- [实施依赖](tasks/plan.md)与[唯一任务状态](tasks/todo.md)
- [目标架构](docs/architecture.md)
- [能力地图](docs/browser-use-capability-map.md)
- [worker-runtime 规格](docs/worker-runtime-spec.md)
- [pi-browser-runtime 规格](docs/pi-browser-runtime-spec.md)
- [界面设计](DESIGN.md)
- [前端规范](docs/frontend-guidelines.md)
- [领域词汇](GLOSSARY.md)
- [验证范围](docs/validation.md)
- [人工参与与验收步骤](docs/human-acceptance.md)
- [缺陷台账](docs/bugs.md)与[维护规范](docs/bug-management.md)

原始日志、临时截图、浏览器 Profile 和调研材料保留在已忽略的 `work/`；正式文档不依赖这些文件存在。

用户已选择首页 A 并授权实施；新实现的人工验收仍待明确反馈。已验收的旧浏览器执行链范围保留在验证历史，不能扩展为新工作区认可。用量是 SDK 采集统计，不是供应商账单；任务删除后保留已发生用量。
