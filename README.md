# Wick

Wick 是一个本地优先的受控桌面个人助手。当前版本提供双窗桌面体验：顶部灵动岛用于快捷发起任务、语音输入与处理待处理事项，经典工作台用于管理并发后台任务、查看执行结果与配置设置。

工作台接入模型认证、历史用量、日常浏览器连接（`Home` 独占前台交互）、按需/自动看屏、桌面操控、开源离线优先语音、`Home` 前台与不限并发后台 `Task` 协同，以及本地个人认知与「Wick 眼中的我」；当前能力边界、架构与配置字典见 [PRODUCT.md](PRODUCT.md) 与 [docs/architecture.md](docs/architecture.md)。

## 核心目录

- `src/electron/`：Electron 主进程、Preload 桥接、严格 nonce CSP 与 Typed IPC 注册
- `native/macos-helper/`：macOS 轻量 Swift Helper（`main.swift`、`DesktopControl.swift`、`Info.plist`；由 `scripts/build-macos-helper.mjs` 编译至 `dist/native/wick-helper`）
- `src/core/`：Workbench 任务协调、Scheduler、CapabilityHub、协同门禁与进程管理
- `src/browser/`：本机回环 `BrowserBridgeServer`、CDP 中转、Playwright 驱动与衍生标签追踪
- `src/web/`：无扩展只读公开网页抓取（SSRF/重定向/大小/超时护栏）
- `src/screen/`：按需/静默自动看屏权限与捕获、多格式图片暂存/落盘与阅后即焚留存策略
- `src/desktop/`：混合桌面操控（`AXUIElement` / `CGEvent`）、前台互斥锁与急停接管边界
- `src/voice/`：宿主语音状态机、`data/voice-settings.json` 偏好与原子模型下载；隔离 `voice-worker` 是唯一加载 `sherpa-onnx-node` 的运行时（原始录音纯内存零落盘，Renderer 不接触麦克风）
- `extensions/chromium/`：极薄 Chromium MV3 扩展（`Browser → Tabs` 父子树同步与单标签 `chrome.debugger` 转发）
- `src/pi/`：Pi SDK `1.6.0` 薄适配层、隔离 `utilityProcess` 会话与工具注册
- `src/storage/`：SQLite v10 存储（含认知与主动提醒表）、领域记录与历史用量账本
- `src/renderer/`：Wick 桌面伴侣、工作台、分组设置与双窗状态同步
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
| `npm run build` | 安装 OAuth 回调页并构建主进程、preload 与前端到 `dist/` |
| `npm run check` | TypeScript 类型（含 `scripts/*.mjs`）、`check:contracts` 契约奇偶、`check:pi-sdk` 契约与 `check:ui` 界面护栏检查 |
| `npm run check:pi-sdk` | 校验 Pi SDK 锁版、OAuth 回调页补丁、薄适配边界与关键运行时契约 |
| `npm run check:ui` | 运行 [check-ui-guardrails.mjs](scripts/check-ui-guardrails.mjs) 机械护栏（UI 令牌、分层隔离、媒体/HTML/`app.hide()` 边界、核心文档链接与打包门禁） |
| `npm run doctor` | 只读输出脱敏运行态诊断（含语音 Helper/权限/模型摘要与 `voice-worker.log` 告警） |
| `npm run test:ui` | Vitest 前端组件与交互测试（`CI=1 VITEST_SKIP_INSTALL_CHECKS=1`，避免沙箱内向上探查父目录 `package.json` 误报退出码） |
| `npm run test:headless` | 动态运行全部无头 Node 回归测试（CI 同款；不含真机/网络类 4 个套件：`browser-driver`、`browser-peer`、`cdp-relay`、`companion-window`，改相关模块请单跑或执行 `npm test`） |
| `npm run test:tear` | 运行 TEAR 模型测试（300 trials）与 PBT；通过 Bun preload 适配 `node:sqlite` |
| `npm run smoke:ui` | 在隔离临时目录中启动真实 Electron 并按主题与视口截取界面快照 |
| `npm run smoke:voice` | 在隔离目录跑 14 场景语音端到端验证（默认离线校验 `doctor` 与 `voice-worker`；传 `-- --with-network` 额外验证真实 CN 镜像下载） |
| `npm run smoke:desktop` | macOS 桌面操控/看屏烟测：复用 `smoke:ui` 的隔离环境，校验急停条、统一 `Approval` 卡与「看屏与桌面操控」设置页快照（非 macOS 输出 `skipped`） |
| `npm test` | 构建后运行 Vitest 与全量 Node/Electron 引擎测试 |
| `npm run test:all` | 在 `npm test` 之后追加 TEAR 模型测试与 PBT（需要 Bun） |
| `npm run package:dir` | 打包本地免安装目录包（默认 `identity: null` 免签名，配合 `npm run package:smoke` 烟测；正式签名打包传 `-c.mac.identity=<cert>`） |

环境变量：`WICK_USER_DATA_DIR`（隔离用户数据目录）、`WICK_BRIDGE_PORT`（覆盖扩展回环端口 `37219`）、`SWIFTC`（在本机 Xcode CommandLineTools 存在 modulemap 冲突时覆盖默认 `swiftc` 编译器路径）。启用本地提交/推送前护栏：`git config core.hooksPath .githooks`（pre-commit 跑 `npm run check`，pre-push 跑 `npm run test:ui`）。切勿将真实用户目录中的 `data/pi/auth.json` 复制到临时测试目录（OAuth 刷新令牌为单次有效）。`npm test`、`npm run smoke:ui`、`npm run smoke:voice` 与 `npm run smoke:desktop` 均会启动真实 Electron 窗口，在 macOS 上须串行执行，避免焦点互抢导致假失败。受限沙箱内，访问宿主机 PID / 本机回环端口 / 真实 Electron 窗口的测试（`test/workspace.test.ts` PID 回收用例、`test/browser-*.test.ts`、`test/cdp-relay.test.ts`、`test/companion-window.test.ts`）会因权限报错；排查时优先仅将受影响单文件放到沙箱外重跑，不必直接升级为全量 `npm test`。

macOS 音频与打包权限：语音采集由原生 `wick-helper` 持有，首次使用须在系统设置授予麦克风（Tier 0 兜底另需语音识别）权限；打包采用最小权限三分签名与 `electron-builder.yml` 声明，细节见 [docs/architecture.md](docs/architecture.md) 与 [check-ui-guardrails.mjs](scripts/check-ui-guardrails.mjs)。本地 `npm run package:dir` 默认 `identity: null` 免签名，正式分发须传 `-c.mac.identity=<cert>`。

## 文档索引

- 协作入口与防跑偏铁律：[AGENTS.md](AGENTS.md)
- 标准领域术语表：[GLOSSARY.md](GLOSSARY.md)
- 产品目标与边界：[PRODUCT.md](PRODUCT.md)
- 视觉与交互原则：[DESIGN.md](DESIGN.md)
- 审阅判断准则：[CODING_STANDARDS.md](CODING_STANDARDS.md)
- 架构与存储边界：[docs/architecture.md](docs/architecture.md)
- 架构决策记录：[docs/adr/](docs/adr/)
- 任务路线与延后债务：[tasks/todo.md](tasks/todo.md)
