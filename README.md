# CodeLead

CodeLead 是一个本地优先的 Electron 桌面工作台，用来连接用户日常浏览器并监督 Browser Agent 完成网页任务。

- **当前代码基线**：单内置 `Browser Agent` 与四态悬浮伴侣，接入纯 TypeScript `BrowserBridgeServer`（应用内 4 位核对码授权）、Chromium MV3 扩展和 10 个固定原子浏览器工具。支持网页任务与纯对话、关联标签和静态截图、人工协作、模型失败恢复、任务管理及 SDK 用量统计；旧大画布与持续画面流已移除。
- **路线 B 进度**：`companion-browser-flow` 已实现并通过记录在 [tasks/todo.md](tasks/todo.md) 的自动检查，真实日常 Chrome + 真实模型闭环及人工验收仍待完成；`parallel-companion` 待模块 1 验收后细化。

## 核心目录

- `src/electron/`：Electron 主进程、Preload 桥接、CSP 与 IPC 注册
- `src/core/`：Workbench 任务协调、通用契约、日志与进程管理
- `src/browser/`：回环浏览器桥接、CDP 中转、Playwright 驱动与衍生标签追踪
- `src/pi/`：Pi SDK 薄适配层、隔离 `utilityProcess` 会话与固定原子浏览器工具
- `src/storage/`：SQLite v8 存储、领域模型与用量快照
- `extensions/chromium/`：极薄 Chromium Manifest V3 扩展（`Browser → Tabs` 父子树同步与单标签 `chrome.debugger` 转发，兼容 Chrome / Edge / Arc / Brave）
- `src/renderer/`：React 19 + TypeScript 前端悬浮伴侣（`features/companion/`，复用 `features/tasks/`、`UsagePage`、`SettingsDialog`）
- `docs/design-v2/`：`CommandDock` 命令条交互原型参考（旧版大画布 `v2-demo-*` 原型已清理）
- `scripts/`：OAuth 回调页安装（`install-oauth-page.mjs`）、Pi SDK 升级契约检查（`check-pi-sdk.mjs`）、脱敏运行态诊断（`doctor.mjs`）与打包产物烟测（`package-smoke.mjs`）脚本
- `test/`：宿主、存储、IPC、回环桥接、CDP 中转与驱动、React UI 与真实 Electron 回归测试

## 环境准备

需要 Node.js `>= 24.0.0` 与 npm（不再依赖 Python / `uv`）：

```sh
npm install
npm start
```

连接日常浏览器：应用主进程默认监听 `127.0.0.1:37219`（支持环境变量 `GOALLEAD_BRIDGE_PORT` 覆盖）。点击应用内「连接浏览器」中的「在访达中打开扩展目录」，在 Chrome / Edge 等浏览器的 `chrome://extensions/` 开启开发者模式、点击「加载未打包的扩展程序」并选择 [extensions/chromium/](extensions/chromium/)；扩展会自动发起连接并在桌面端弹出带 4 位核对码的授权卡片，点击「允许」后会在用户数据目录 `data/bridge.json`（权限 `0o600`）写入该浏览器专属独立凭证并持久化自动重连。

## 常用命令（以 `package.json` 为准）

| 命令 | 说明 |
| --- | --- |
| `npm start` | 构建并启动 Electron 应用 |
| `npm run dev` | 以 `electron-vite` 启动开发模式 |
| `npm run build` | 安装 OAuth 回调页并构建主进程与渲染层到 `dist/` |
| `npm run check` | TypeScript 类型检查与 Pi SDK 契约检查 |
| `npm run check:pi-sdk` | 离线校验 Pi SDK 精确锁版、OAuth 回调页补丁、薄适配边界与关键运行时契约 |
| `npm run doctor` | 只读输出脱敏运行态诊断（SDK/CLI 版本、凭证状态、模型缓存与错误日志） |
| `npm run test:ui` | Vitest 前端组件与交互回归 |
| `npm run test:ui:runtime:full` | 紧凑与宽读两档窗口的真实 Electron 视觉与交互回归 |
| `npm run verify:ui` | 依次执行 `check`、`test:ui`、`csp.test.ts` 与 `test:ui:runtime:full` |
| `npm test` | 构建后运行全量 Vitest 与 Node/Electron 集成测试 |
| `npm run package:dir` | 打包本地免安装目录包（可配合 `npm run package:smoke` 烟测） |

需要隔离本地应用数据时，可设置绝对路径环境变量 `GOALLEAD_USER_DATA_DIR`。

## 文档索引

- 协作入口与防跑偏规则：[AGENTS.md](AGENTS.md)
- 产品定位与当前边界：[PRODUCT.md](PRODUCT.md)
- 视觉令牌与布局规范：[DESIGN.md](DESIGN.md)
- 需求基线：[docs/requirements.md](docs/requirements.md)
- 模块架构与 SQLite 表结构：[docs/architecture.md](docs/architecture.md)
- 当前进度与下一步：[tasks/todo.md](tasks/todo.md)
- 未关闭缺陷：[docs/bugs.md](docs/bugs.md)
