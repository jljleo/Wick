# CodeLead

CodeLead（应用内称 GoalLead）是一个本地优先的 Electron 桌面工作台，用来连接用户日常浏览器并监督 Browser Agent 完成网页任务。

- **当前已运行基线**：无项目单内置 `Browser Agent` 工作台，支持创建任务、对话监督、人工问答与方案确认、暂停介入、取消、归档/取消归档、删除、真实静态截图与 SDK 用量统计。
- **下一阶段方向（待确认方案）**：连接日常浏览器（从 Chrome 起步并扩展至多浏览器），直接显示并操作已打开的标签页，同时支持从零创建任务执行。

## 核心目录

- `src/electron/`：Electron 主进程、Preload 桥接、CSP 与 IPC 注册
- `src/`：Workbench 任务协调、SQLite 存储、Pi SDK 会话与浏览器调用封装
- `src/renderer/`：React 19 + TypeScript + Tailwind + shadcn/ui 前端工作台
- `workers/browser/`：Browser Use CLI 与独立 Chromium Profile 运行环境
- `scripts/`：OAuth 回调页安装、打包准备与浏览器验收脚本
- `test/`：宿主、存储、IPC、React UI 与真实 Electron 回归测试

## 环境准备

需要 Node.js `>= 24.0.0`、npm 与 `uv`（用于 `workers/browser` 的 Python 3.12 依赖）：

```sh
npm install
uv sync --project workers/browser
uv run --project workers/browser browser-use install
npm start
```

## 常用命令（以 `package.json` 为准）

| 命令 | 说明 |
| --- | --- |
| `npm start` | 构建并启动 Electron 应用 |
| `npm run dev` | 以 `electron-vite` 启动开发模式 |
| `npm run build` | 安装 OAuth 回调页并构建主进程与渲染层到 `dist/` |
| `npm run check` | TypeScript 类型检查（`tsc --noEmit`） |
| `npm run test:ui` | Vitest 前端组件与交互回归 |
| `npm run test:ui:runtime:full` | 五档窗口真实 Electron 视觉与交互回归 |
| `npm run verify:ui` | 依次执行 `check`、`test:ui`、`csp.test.ts` 与 `test:ui:runtime:full` |
| `npm test` | 构建后运行全量 Vitest 与 Node/Electron 集成测试 |
| `npm run accept:browser -- --auto` | 驱动真实本地 Browser Use 的受控验收脚本 |

需要隔离本地应用数据时，可设置绝对路径环境变量 `GOALLEAD_USER_DATA_DIR`。

## 文档索引

- 协作入口与防跑偏规则：[AGENTS.md](AGENTS.md)
- 产品定位与当前边界：[PRODUCT.md](PRODUCT.md)
- 视觉令牌与布局规范：[DESIGN.md](DESIGN.md)
- 需求基线：[docs/requirements.md](docs/requirements.md)
- 模块架构与 SQLite 表结构：[docs/architecture.md](docs/architecture.md)
- 当前进度与下一步：[tasks/todo.md](tasks/todo.md)
- 未关闭缺陷：[docs/bugs.md](docs/bugs.md)
