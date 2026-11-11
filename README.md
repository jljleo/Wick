# GoalLead

GoalLead 是面向个人用户的本地任务工作区，以 Electron 桌面应用运行。它把一次工作的对话、要求、方案、执行记录和成果放在同一任务中，方便你查看进展、补充要求和处理需要人工决定的事项。

产品采用任务空间优先导航：打开应用直接进入当前有效 Task Space，左侧可新建、搜索、筛选和切换 Task，不再经过独立「全部工作」页。每个任务空间可以拥有多个 Agent 卡片，任务级对话、审批、成果集中呈现；Agent 配置可跨任务复用，会话按任务隔离。推理由 Pi Agent 驱动，本地浏览器操作通过 Browser Use CLI 执行。

## 当前范围

项目仍在开发中，新工作区的端到端验证与人工验收尚未完成。完整缺口以 [任务状态](tasks/todo.md) 为准，已有验证按版本保留在 [验证历史](docs/validation.md)。

- 浏览器画面目前以静态截图展示，同一 Chromium 的只读实时预览尚未实现。
- 当前保持全局一个实际执行任务，任务内按需进行受控串行协作；不支持任务间并行。
- 用量来自 SDK 已记录的数据，缺失数据不估算，统计金额不等同供应商账单；删除任务后保留已发生用量。

产品方向与范围见 [PRODUCT.md](PRODUCT.md)，具体行为和通过条件见 [需求基线](docs/requirements.md)。

## 安全边界

本地 worker 允许执行完整 Python，拥有当前 OS 用户的文件、网络和进程权限，**不是沙箱**。默认使用独立 Chromium Profile，不连接你正在使用的 Chrome，不向执行环境转发模型供应商凭证；这些措施不构成系统级文件或网络隔离。

请只处理可信任务。真实账号、敏感提交、私有网络或额外宿主文件访问需另行明确设计和授权。Docker 隔离尚未实现，后续需单独设计和验收。

## 环境与安装

需要 Node.js 24 或更新版本、npm 和 `uv`。Python 3.12 与 Browser Use 依赖由项目通过 `uv` 管理，无需手动安装到系统 Python。

在仓库根目录运行：

```sh
npm install
uv sync --project workers/browser
uv run --project workers/browser browser-use install
```

最后一条命令安装 Chromium，首次安装或浏览器版本变化时执行。随后启动应用：

```sh
npm start
```

`npm start` 会从当前源码构建并启动 Electron。

## 首次使用

1. 打开左下角「设置」→「模型供应商」，连接你使用的供应商。
2. 在「设置」→「通用」选择「新任务的模型」，也可在新建任务窗口选择模型。
3. 点击顶部「添加项目」，选择本机项目目录。
4. 点击「新建任务」，选择项目、填写目标，再点击「创建并发送」。首次创建前需阅读并确认本地执行权限提示。
5. 新建成功直接进入对应 Task Space；右侧可查看对话、待办和成果，也可打开完整工作记录。查看、筛选或切换 Task 不会自动启动 Agent。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `npm start` | 从当前源码构建并启动 Electron |
| `npm run dev` | electron-vite 开发模式，Main/Preload/Renderer 热更新 |
| `npm run build` | 构建到 `dist/` |
| `npm run check` | TypeScript 静态检查 |
| `npm run test:ui` | Vitest + Testing Library 组件/交互测试 |
| `npm test` | 完整自动测试：UI、宿主/存储/进程回归、真实 Electron 和本地 browser-worker 集成 |
| `npm run package:prepare` | 生成可移动 Python 3.12、venv 和 bundled headless Chromium runtime |
| `npm run package:dir` | 构建 macOS 目录包到 `release/`（使用配置的签名身份） |
| `npm run package:mac` | 生成签名 DMG（Apple Development；未公证，公网分发需另配凭据） |
| `npm run package:smoke` | 启动实际打包的 `.app`，验证 Renderer、Preload、Pi Worker、Python 和 Chromium 资源 |
| `npm run accept:browser` | macOS/Linux 分步浏览器验收演示，使用受控 Pi 回放与真实浏览器，保留截图和待填写的人工报告 |
| `node --test test/worker-runtime.test.ts` | worker 契约与受控进程测试 |
| `node --test test/worker-runtime-integration.test.ts` | 真实 Chromium 与 Browser Use CLI 集成 |
| `node --test test/pi-browser-runtime.test.ts` | Pi 工具、取消与事件契约 |
| `node --test test/pi-browser-runtime-integration.test.ts` | 受控 Pi 回放驱动真实本地浏览器 |

隔离 Electron 数据时，用 `GOALLEAD_USER_DATA_DIR` 指定独立目录的绝对路径。默认自动测试仅使用合成数据和隔离 Profile，不连接真实账号、真实 Chrome Profile 或外部网站；另行授权的真实环境验收按 [测试规范](docs/standards/testing.md) 和 [人工验收步骤](docs/human-acceptance.md) 执行。

Main 与 Pi Worker 使用 Pino 输出 JSONL 日志，默认位于用户数据目录的 `logs/main.log` 与 `logs/pi-worker.log`；Python browser worker 的结构化事件写入同一 `pi-worker.log`，带 `entryPoint`、`session`、`executionId` 和耗时。IPC 日志带 `requestId`，凭证、用户文本、URL 和路径字段会脱敏。Renderer 的未捕获错误只通过窄 IPC 上报事件名与错误类型。

自动检查、受控回放和人工验收各有不同范围。浏览器演示不调用真实模型，也不代表新工作区端到端通过；静态截图不代表实时预览。

当前发布链生成的是 macOS arm64 签名 `.app` 和 DMG（Apple Development 证书，未公证）；公证、自动更新、Windows 与真实账号执行仍未验证。`package:smoke` 需要正常桌面权限启动 GUI 应用。

## 开发接手与文档

接手开发先读 [AGENTS](AGENTS.md) 和 [最新接手](tasks/handoff.md)，当前实施状态只看 [todo](tasks/todo.md)。按本次任务读取以下**当前有效**资料：

- **产品与验收**：[PRODUCT](PRODUCT.md)、[requirements](docs/requirements.md)、[任务空间协议](docs/group-workspace-spec.md)
- **视觉与交互**：[DESIGN](DESIGN.md)、[UI 通则](docs/standards/ui.md)、[前端规范](docs/frontend-guidelines.md)、[交互规范](docs/standards/interaction.md)
- **模块与执行**：[架构与能力边界](docs/architecture.md)、[数据字典](docs/data-dictionary.md)、[Worker 规格](docs/worker-runtime-spec.md)、[Pi Browser 规格](docs/pi-browser-runtime-spec.md)
- **变更与回归**：[统一 Task Space 计划](docs/unified-task-space-plan.md)、[ADR-0006](docs/adr/0006-unified-task-space.md)、[规范目录](docs/standards/README.md)、[验证记录](docs/validation.md)、[人工验收](docs/human-acceptance.md)、[缺陷台账](docs/bugs.md)

**跨版本兼容**：[v5→v6 迁移与运行约束](docs/workspace-refactor.md)、[Renderer 选型 ADR](docs/adr/0005-renderer-stack-migration.md)。旧首页/任务页、旧画册、旧实施清单及 Renderer 长篇迁移方案从 Git 历史追溯，不作为当前开发输入。

原始日志、临时截图、浏览器 Profile 和调研材料保留在已忽略的 `work/`；正式文档不依赖这些文件存在。
