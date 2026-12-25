# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## V2 开发与验证

在 macOS 上准备 Node.js 24+、npm 和 Swift 编译器，从仓库根目录运行 `npm install`。根 README 中的 `npm run dev`、`npm start` 和 `npm run build` 指向封板的 V1，`npm start` 默认使用日常资料。

| 目标 | 命令 |
| --- | --- |
| 启动灵动岛预览 | `npm run dev:v2` 先构建再启动，改源码后需重启 |
| 仅构建 | `npm run build:v2` 构建 Electron 三个入口和 macOS Helper，输出到 `v2/dist/` |
| 静态与契约检查 | `npm run check` 包含封板检查、TypeScript、IPC 契约、Pi SDK 和 UI 规则 |
| 状态与 IPC 单测 | `node --test test/wick-v2.test.ts`，无需构建 |
| 单个用例 | `node --test --test-name-pattern='V2 hover' test/wick-v2.test.ts` |
| 隔离窗口烟测 | `npm run smoke:v2` 重新构建，用临时资料目录运行 Playwright，截图写入 `work/verify-evidence/` |

`npm test` 会先构建 V1，再跑 Vitest 和顶层 `test/` 下的 Node 回归。它不会自动运行 `v2/test/` 下的套件。当前封板套件由 `npm run check:v1-freeze` 运行。

## V2 灵动岛的交互链路

[预览](v2/README.md)使用独立资料目录，草稿只存在于渲染页面。V2 只读复用 V1 的 `MacosHelperSupervisor`、`resolveIslandLayout` 和 `WickMark`，未启动 `HostApp`、Workbench 或用户数据库。

- `v2/main/index.ts` 根据原生屏幕信息定位透明窗口，采样系统指针并换算为窗口坐标。即使鼠标事件穿透窗口，渲染页面也能收到位置。每次页面加载完成时，主进程先恢复穿透，再发送布局和首次采样。
- `v2/preload/index.ts` 通过 `window.island` 暴露 `v2/core/island.ts` 中的桥接契约。渲染端用 `elementFromPoint` 判断是否命中岛，尺寸变化时也会重新判断。主进程校验发送窗口、主框架和参数后才切换穿透或释放焦点。
- 展开状态由 `nextMode` 决定。悬停展开不抢焦点，点击后固定。指针仍在岛上时收起会进入 `suppressed`，避免立即重新展开，直到指针离开或用户主动点击。
