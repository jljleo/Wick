# WALLA

WALLA（原 `CodeLead` / `GoalLead` 引擎重构而来）是一个本地优先的受控桌面个人助手。当前仓库处于**「已验证底层引擎底座 + 极简空白 UI 占位壳」**起点状态，全新的双窗桌面伴侣与工作台产品形态正在 [规划地图](.scratch/walla-desktop-assistant/map.md) 中从零设计。

## 核心目录

- `src/electron/`：Electron 主进程、Preload 桥接、严格 nonce CSP 与 Typed IPC 注册
- `src/core/`：Workbench 任务协调、内部契约、日志与进程管理
- `src/browser/`：本机回环 `BrowserBridgeServer`、CDP 中转、Playwright 驱动与衍生标签追踪
- `extensions/chromium/`：极薄 Chromium MV3 扩展（`Browser → Tabs` 父子树同步与单标签 `chrome.debugger` 转发）
- `src/pi/`：Pi SDK `1.6.0` 薄适配层、隔离 `utilityProcess` 会话与工具注册
- `src/storage/`：SQLite v8 存储、领域记录与历史用量账本
- `src/renderer/`：极简空白 WALLA 占位壳（待新 UI 原型拍板后重构）
- `scripts/`：OAuth 回调页安装、Pi SDK 契约检查、运行态诊断与打包烟测
- `test/`：宿主、存储、IPC、回环桥接、CDP 中转与驱动、Pi 运行时及 UI 冒烟测试

## 环境与常用命令

需要 Node.js `>= 24.0.0` 与 npm：

```sh
npm install
npm start
```

| 命令 | 说明 |
| --- | --- |
| `npm start` | 构建并启动 Electron 应用 |
| `npm run dev` | 以 `electron-vite` 启动开发模式 |
| `npm run build` | 安装 OAuth 回调页并构建主进程、preload 与占位前端到 `dist/` |
| `npm run check` | TypeScript 类型检查与 `check:pi-sdk` 契约检查 |
| `npm run check:pi-sdk` | 校验 Pi SDK 锁版、OAuth 回调页补丁、薄适配边界与关键运行时契约 |
| `npm run doctor` | 只读输出脱敏运行态诊断 |
| `npm run test:ui` | Vitest 前端占位壳冒烟测试 |
| `npm test` | 构建后运行 Vitest 与全量 Node/Electron 引擎测试 |
| `npm run package:dir` | 打包本地免安装目录包（可配合 `npm run package:smoke` 烟测） |

环境变量：`GOALLEAD_USER_DATA_DIR`（隔离用户数据目录）、`GOALLEAD_BRIDGE_PORT`（覆盖扩展回环端口 `37219`）。

## 文档索引

- 协作入口与防跑偏铁律：[AGENTS.md](AGENTS.md)
- 标准领域术语表：[GLOSSARY.md](GLOSSARY.md)
- 产品目标与边界：[PRODUCT.md](PRODUCT.md)
- 视觉与交互原则：[DESIGN.md](DESIGN.md)
- 需求基线：[docs/requirements.md](docs/requirements.md)
- 架构与存储边界：[docs/architecture.md](docs/architecture.md)
- 架构决策记录：[docs/adr/](docs/adr/)
- 当前任务与验证快照：[tasks/todo.md](tasks/todo.md)
- 未关闭缺陷：[docs/bugs.md](docs/bugs.md)
