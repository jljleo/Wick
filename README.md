# CodeLead

CodeLead 是本地 Electron 应用，定位为**可监督的 Browser Agent 工作台**。用户创建一个网页任务，系统固定启动内置 Browser Agent；用户可以在同一任务中观察状态、回答问题、确认方案、暂停介入、取消执行、查看截图和用量，并完成重命名、归档、取消归档与删除。

首版主路线：

`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档/取消归档/删除`

产品方向与范围见 [PRODUCT.md](PRODUCT.md)，稳定要求见 [需求基线](docs/requirements.md)，当前身份与协议见 [任务工作区规格](docs/group-workspace-spec.md)。

## 当前范围

- 每个任务只创建一个固定内置的 `Browser Agent` Session；不选择项目、目录、Agent 模板或角色。
- 工具集合固定为 `browser_exec`、`submit_plan`、`request_user_input`、`load_skill`；不装配 repository、shell 专用工具、直接文件 API 或自动委派。`browser_exec` 仍是完整 Python 执行入口。
- 任务支持新建、发送、人工问答、方案确认、暂停并介入、取消、退出进程、重命名、归档、取消归档和确认删除。
- 活动任务可以归档：宿主先停止执行与待办并等待关联进程退出，成功后才写入归档状态；停止失败时任务保持未归档。
- 浏览器画面首版使用真实登记截图，实时只读预览和人工浏览器接管尚未实现。
- 任务库保留现有 Task/Session 与证据，不含项目或 Agent Definition；当前源码的 v8→v9 基础增量路径见[数据字典](docs/data-dictionary.md)，F1 验收状态见 [todo](tasks/todo.md)。旧项目库、未知未来版本或损坏结构拒绝，不自动覆盖；原开发假数据说明不授权当前删库或重建。
- 模型、Thinking、供应商配置、`data/pi/settings.json`、`data/pi/auth.json` 与认证状态独立保留。

当前不包含项目或任务分组、用户管理 Agent 模板、领域 Agent、Manager、自动委派、多 Agent 并发、Computer Use、实时浏览器预览和人工接管。

## 日常 Chrome 演进目标（尚未实现）

[REQ-030](docs/requirements.md#req-030)记录已确认的下一阶段目标：交付已有标签页或由 Agent 后台建页从零执行，复用用户手动运行并授权的 Chrome；应用内只读实时画面、外部人工处理、累计活动预算、关键截图与安全恢复。任务全生命周期不得自动启动、弹出或激活 Chrome，完成/停止/退出保留用户浏览器及页面。当前仍是上文的完整 Python/独立 Profile 路径，不能据目标文档使用日常 Chrome。

正式入口：[接入](docs/chrome-access-spec.md)、[执行](docs/task-execution-spec.md)、[监督](docs/task-supervision-spec.md)、[人工恢复](docs/human-resume-spec.md)、[状态原型方案](docs/design/browser-supervision-states.md)、[六关口验证](docs/browser-supervision-validation-plan.md)。首个 F1 基础契约/存储切片已完成本片验收，证据见 [validation](docs/validation.md#2026-11-17-r30-f1-基础切片已完成)；新执行链与真实 Chrome/模型仍未装配或运行。原首版假数据说明不授权当前删库或清证据，现有任务与独立配置均保留。

## 安全边界

`browser_exec` 运行完整 Python，拥有当前 OS 用户的文件、网络和进程权限，**不是沙箱**。应用使用独立 Chromium Profile，不连接用户正在使用的 Chrome，也不向浏览器执行环境转发模型供应商凭证；这些约束不构成系统级文件或网络隔离。

请只处理可信任务。真实账号、敏感提交和私有网络的隔离或范围保证需要另行明确设计和授权；附加文件访问范围、系统级隔离或其他新的安全承诺同样需要单独设计。当前本地 Python 已被允许访问当前 OS 用户可访问的文件。首次执行必须阅读并确认本地执行权限披露。

## 环境与安装

需要 Node.js 24 或更新版本、npm 和 `uv`。Browser Use 使用项目锁定的 Python 3.12 环境。

```sh
npm install
uv sync --project workers/browser
uv run --project workers/browser browser-use install
npm start
```

最后一条 Browser Use 安装命令会在首次安装或浏览器版本变化时下载 Chromium。`npm start` 从当前源码构建并启动 Electron。

## 首次使用

1. 打开左下角「设置」→「模型供应商」，连接可用供应商。
2. 在「设置」→「通用」选择新任务的默认模型；创建任务时仍可覆盖模型和 Thinking。
3. 点击「新建任务」，用自然语言填写网页目标，选择模型与 Thinking，然后点击「创建并发送」。
4. 首次执行前阅读并确认本地执行权限披露。取消确认不会创建或发送任务。
5. 创建成功后直接进入 Task Space。右侧查看对话、待办、成果和输入区；打开任务详情可重命名、归档或删除。
6. 左侧可搜索和筛选当前、活跃、历史与已归档任务。查看、筛选和切换不会自动启动 Agent。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `npm start` | 从当前源码构建并启动 Electron |
| `npm run dev` | electron-vite 开发模式 |
| `npm run build` | 构建到 `dist/` |
| `npm run check` | TypeScript 静态检查 |
| `npm run test:ui` | Vitest + Testing Library 组件/交互测试 |
| `npm run test:ui:runtime` | 构建后运行真实 Electron 布局、控件与键盘焦点回归 |
| `npm run verify:ui` | 依次执行类型检查、DOM 测试和真实 Electron UI 验证 |
| `npm test` | 先构建，再跑 UI、宿主、存储、进程、真实 Electron 与本地浏览器集成回归 |
| `npm run accept:browser -- --auto` | 受控 Pi 回放驱动真实 Browser Use 的分步验收演示 |
| `node --test test/pi-browser-runtime-integration.test.ts` | 受控 Pi 回放驱动真实本地浏览器 |
| `npm run package:prepare` | 准备 Python、venv 与 bundled Chromium runtime |
| `npm run package:dir` | 生成 macOS 目录包 |
| `npm run package:mac` | 生成签名 DMG；未公证 |
| `npm run package:smoke` | 启动打包应用并检查运行资源 |

自动化使用隔离 Profile 与合成数据。需要隔离 Electron 数据时，将 `GOALLEAD_USER_DATA_DIR` 设置为绝对路径。默认验证不连接真实账号、真实 Chrome Profile 或外部网站。

Main 与 Pi Worker 使用 Pino JSONL 日志，位于用户数据目录的 `logs/main.log` 和 `logs/pi-worker.log`。Browser Worker 的结构化事件写入同一 Pi Worker 日志；Renderer 的未捕获错误只通过窄 IPC 上报事件名与错误类型。

类型检查、自动测试、真实 Electron fixture、受控 Browser 验收、独立审阅和用户人工验收分别记录，不能互相替代。当前事实证据见 [validation](docs/validation.md)，当前工作状态见 [todo](tasks/todo.md)，人工操作步骤见 [human acceptance](docs/human-acceptance.md)。

## 开发接手

接手时先读 [AGENTS.md](AGENTS.md)、[最新接手](tasks/handoff.md) 和 [当前任务状态](tasks/todo.md)，再按本次工作加载：

- 产品与需求：[PRODUCT](PRODUCT.md)、[requirements](docs/requirements.md)、[领域词汇](GLOSSARY.md)、[ADR-0008](docs/adr/0008-supervised-browser-workbench.md)
- 协议与架构：[任务工作区规格](docs/group-workspace-spec.md)、[architecture](docs/architecture.md)、[数据字典](docs/data-dictionary.md)
- 视觉与交互：[DESIGN](DESIGN.md)、[UI 规范](docs/standards/ui.md)、[前端规范](docs/frontend-guidelines.md)、[交互规范](docs/standards/interaction.md)
- 执行运行时：[Worker 规格](docs/worker-runtime-spec.md)、[Pi Browser 规格](docs/pi-browser-runtime-spec.md)
- 变更与证据：[测试规范](docs/standards/testing.md)、[validation](docs/validation.md)、[人工验收](docs/human-acceptance.md)、[缺陷台账](docs/bugs.md)

历史 ADR、旧多 Agent 计划、旧首页方案、项目兼容迁移和视觉图册只用于追溯或兼容性判断，不作为当前实现清单。
