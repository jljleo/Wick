# Wick

Wick 是一款[本地优先、以语音为主的桌面个人 AI 助手](PRODUCT.md)。你可以留在正在使用的应用里，问屏幕上的问题，交代一件后台任务，稍后再问结果。

当前版本支持从灵动岛发起语音或文字对话、看屏提问、交办内置任务，在工作台处理审批、查看结果和管理个人偏好。无需连接外部编码工具。通过 Wick 交办给 Codex、跟进并跳回原会话是[首个里程碑](tasks/todo.md)的目标，尚未接入。

## 环境与常用命令

完整桌面体验以 macOS 为基线。开发需要 Node.js `>= 24.0.0`、npm 和可用的 Swift 编译器（Xcode 或 Command Line Tools）。首次启动会构建原生 `wick-helper`。模型测试另需 Bun。

```sh
npm install
npm start
```

| 命令 | 说明 |
| --- | --- |
| `npm start` | 构建并启动 Electron 应用 |
| `npm run dev` | 以 `electron-vite` 启动开发模式 |
| `npm run build` | 安装 OAuth 回调页并构建主进程、preload 与前端到 `dist/`，macOS 同时构建原生 Helper |
| `npm run check` | TypeScript 类型（含 `scripts/*.mjs`）、`check:contracts` 契约奇偶、`check:pi-sdk` 契约与 `check:ui` 界面护栏检查 |
| `npm run check:pi-sdk` | 校验 Pi SDK 锁版、OAuth 回调页补丁、薄适配边界与关键运行时契约 |
| `npm run check:ui` | 运行 [check-ui-guardrails.mjs](scripts/check-ui-guardrails.mjs) 机械护栏（UI 令牌、分层隔离、媒体/HTML/`app.hide()` 边界、核心文档链接与打包门禁） |
| `npm run doctor` | 只读输出脱敏运行态诊断（含语音 Helper/权限/模型摘要与 `voice-worker.log` 告警） |
| `npm run acceptance:preflight -- --profile <path> --app <Wick.app>` | 只读检查真实验收 profile、Wick 包和 Electron 子进程是否统一使用隔离目录，并输出当前 Git SHA |
| `npm run test:ui` | Vitest 前端组件与交互测试（`CI=1 VITEST_SKIP_INSTALL_CHECKS=1`，避免沙箱内向上探查父目录 `package.json` 误报退出码） |
| `npm run test:headless` | 先执行 `npm run build`，再动态运行 `test/` 顶层无头 Node 回归测试（CI 同款；不含真机/网络类 4 个套件：`browser-driver`、`browser-peer`、`cdp-relay`、`companion-window`，改相关模块请单跑或执行 `npm test`） |
| `npm run test:tear` | 运行 TEAR 模型测试（300 trials）与 PBT；通过 Bun preload 适配 `node:sqlite` |
| `npm run smoke:ui` | 在隔离临时目录中启动真实 Electron 并按主题与视口截取界面快照 |
| `npm run smoke:voice` | 在隔离目录跑 14 场景语音端到端验证（默认离线校验 `doctor` 与 `voice-worker`；传 `-- --with-network` 额外验证真实 CN 镜像下载） |
| `npm run smoke:desktop` | macOS 原生 Helper 握手、能力与权限探测、临时截图残留检查，随后运行深色设置页烟测（非 macOS 跳过）。急停条和审批卡见 [workbench 预设](.agents/skills/verify/features/approval-delivery.md) |
| `npm test` | 构建后运行 Vitest 与全量 Node/Electron 引擎测试 |
| `npm run test:all` | 在 `npm test` 之后追加 TEAR 模型测试与 PBT（需要 Bun） |
| `npm run package:dir` | 打包本地免安装目录包（默认 `identity: null` 免签名，配合 `npm run package:smoke` 烟测；正式签名打包传 `-c.mac.identity=<cert>`） |

### 本地构建与隔离测试

- `WICK_USER_DATA_DIR` 指定隔离用户目录，`WICK_BRIDGE_PORT` 覆盖扩展回环端口（默认 `37219`）。
- 真实验收启动后先运行 `npm run acceptance:preflight -- --profile <path> --app <Wick.app>`。命令只读，不会启动、停止或修改 Wick，也不会删除 profile。
- `SWIFTC` 可指定 Swift 编译器路径。`WICK_FORCE_HELPER_BUILD=1 npm run build` 强制重编原生 Helper。
- 启用本地提交/推送前护栏：`git config core.hooksPath .githooks`（pre-commit 跑 `npm run check`，pre-push 跑 `npm run test:ui`）。
- 切勿将真实用户目录中的 `data/pi/auth.json` 复制到临时测试目录（OAuth 刷新令牌为单次有效）。
- `npm test`、`npm run smoke:ui`、`npm run smoke:voice` 与 `npm run smoke:desktop` 均会启动真实 Electron 窗口，在 macOS 上须串行执行，避免焦点互抢导致假失败。
- 受限沙箱内，访问宿主机 PID / 本机回环端口 / 真实 Electron 窗口的测试（`test/workspace.test.ts` PID 回收用例、`test/browser-*.test.ts`、`test/cdp-relay.test.ts`、`test/companion-window.test.ts`）会因权限报错；排查时优先仅将受影响单文件放到沙箱外重跑，不必直接升级为全量 `npm test`。

macOS 音频与打包权限：语音采集由原生 `wick-helper` 持有，首次使用须在系统设置授予麦克风（Tier 0 兜底另需语音识别）权限；打包采用最小权限三分签名与 `electron-builder.yml` 声明，细节见 [docs/architecture.md](docs/architecture.md) 与 [check-ui-guardrails.mjs](scripts/check-ui-guardrails.mjs)。本地 `npm run package:dir` 默认 `identity: null` 免签名，正式分发须传 `-c.mac.identity=<cert>`。

## 文档索引

- 协作入口与工程红线：[AGENTS.md](AGENTS.md)
- 产品目标与边界：[PRODUCT.md](PRODUCT.md)
- 视觉与交互原则：[DESIGN.md](DESIGN.md)
- 审阅判断准则：[CODING_STANDARDS.md](CODING_STANDARDS.md)
- 领域术语与工单：[术语表](GLOSSARY.md) · [GitHub Issues 流程](docs/agents/issue-tracker.md)
- 模块与权限：[架构](docs/architecture.md) · [数据字典](docs/data-dictionary.md)
- 隔离验证与截图：[verify](.agents/skills/verify/SKILL.md)
- 独立实验与验证边界：[Codex 接续、上下文成本及交互原型](docs/design/2026-12-17-wick-validation.md)
- 任务路线与延后债务：[tasks/todo.md](tasks/todo.md)
