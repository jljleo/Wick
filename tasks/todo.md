# Wick 当前任务、路线与延后债务

> 唯一进度与债务真源；当前处于 **阶段 D（D1 前后台场域分工、不限并发后台调度、路径前缀读写锁、全局到达序 FIFO 干预与防误点 + D2 `Wick` 物理品牌收口与三层老目录原地兼容）已验收就绪** 基线（架构与决策见 [docs/architecture.md](../docs/architecture.md) 与 [ADR-0006](../docs/adr/0006-home-foreground-and-concurrent-background-tasks.md)，早期里程碑与审计过程留存在 Git 历史）。

## 当前基线与待人工真机项

- **当前验证基线（2026-12-16，阶段 D + 双轴复审修复）**：SQLite 保持 `SCHEMA_VERSION = 10`（`MigrationStep` 补齐事务外 FK 校验与回滚，零破坏性迁移，`data/pi/*` 与 `usage_records` 零损）、`src/electron/csp.mjs` 未放宽（生产态 `connect-src 'none'`）、`pi-session-worker` 保持 `noTools: 'builtin'`、无新增运行时依赖（已移除未用 `@tanstack/react-query`，精确锁定 `playwright` 与 `playwright-core` `1.64.1`，`@modelcontextprotocol/sdk` 仍由 `npm run check:ui` 机械限定为仅 `src/mcp/` 可导入）。
  - **D1 并发与前后台架构**：`src/storage` 解除对 `src/core` 循环依赖并完成 `workspace()`/`taskSummary()`/`taskDetail()` N+1 批量查询，`recordUsage` 显式传 `UsageOwnerSnapshot` 且活跃任务改名后用量实时刷新；`PathPrefixLockManager`（`src/local/path-lock.ts`）为 `LocalFileCapability`/`CommandCapability` 提供原子 FIFO 路径前缀读写锁（绝不跨 `awaitApproval` 持锁）；`Home` 独占前台实时浏览器与桌面操控（`role === 'home'` 宿主门禁，后台 `Task` 传 `target` 返 403）；退役全局单槽 `'queued'` 与 `workspace.busy`，支持 1 前台 `Home` + 不限并发异会话后台 `Task`、空闲 LRU 常驻进程休眠（软上限 4，不驱逐活跃/等待会话）、`pause()`/`resume()` 剩余超时预算、全局设置解锁；`InterventionCoordinator` + `IslandSurfaceProjector` 实现跨 `Home` 与并发 `Task` 的全局到达序 FIFO 审批排序与 `interventionKey` 防误点焦点锁定。
  - **D2 `Wick` 物理品牌收口**：仅保留 `window.wick`（`WickApi`）、`wick://`、`--wick-*`、`WICK_*`、`dist/native/wick-helper`、`com.wick.app` / `Wick`、`Wick` Chrome 标签组与 `wick-bridge-keepalive`（`onInstalled` 清理旧 `codelead-bridge-keepalive`），全仓旧内部标识扫描归零；保留 `Wick ← WALLA ← GoalLead` 三层老用户数据目录原地兼容链与历史参与者快照只读兼容。
  - **自动化验收**：`npm run check`、`npm run build`、`npm run doctor`、`package:smoke`、UI 单测 `383/383`（23 文件）、Node/Electron 全量 `917/917`（0 failed, 0 skipped）、`test:tear`（TEAR `14/14` 各 300 runs + PBT `10/10`）；按 `.agents/skills/verify/SKILL.md` 串行双主题 `smoke:ui`（`--preset all --size 960x640`，含真实配对后的浏览器标签点选，暗/亮各 54 张全分辨率截图且逐张目检，均 `ok: true`、零 console/page error，证据位于 `work/verify-evidence/workspace-review-20261215/dark-remediation/` 与 `light-remediation/`）。复审修复覆盖后台 Task 不再注入前台标签、Home 提示词与目标续接、持久化 FIFO 原始时间戳、混合迁移外键分组、路径锁随机交错 PBT、Home/岛屿标签交接、轻量语音草稿与严格 CSP Popover。
- **仍待人工真机抽查清单**：
  1. 真实供应商多模态视觉、桌面操控 `AXUIElement` 容错、长对话 `Compaction` / 503 重试与 OAuth 重连「测试连接」；
  2. 真实供应商下的 Dreamer 质量与 Token 占比、真实合盖/锁屏/电池空闲窗口、3–5 天日常“二次少解释”体感校准；
  3. 阶段 B 真机本地工作流：拖入非图片文件/目录到灵动岛与工作台并透传后台 `Task`、`Folder Grant` 授权/首改备份/一键恢复/`fs_trash` 废纸篓与访达定位、真实 macOS Seatbelt 受控命令与真实本地/远端 `MCP Server` 联调；
  4. 物理麦克风与音频设备切换、macOS 麦克风/语音识别/屏幕录制/辅助功能 TCC 弹窗与拒绝回退、真实下载 `SenseVoice`/`Kokoro` 听感与 SHA-256 核对；
  5. MacBook 物理刘海贴合、外接屏插拔迁移、点击穿透、`Finder` 拖近唤醒、原生全屏 Space 顶边、真实 `Alt+Space`/右 `Option` 快捷键冲突态；
  6. 日常 Chrome 扩展配对/冷却联调、`Wick` 标签组观感与登录墙站点 `web_fetch` 联调；正式签名与 macOS 公证分发（当前仅验证 `identity: null` 免签名 `package:dir`）。

## 阶段里程碑

1. **阶段 C — 已完成**（`ProactivityModule`、可插拔 `ProactiveSourceAdapter` 与只读 MCP 外部信号源、跨重启 `Commitment`、`Offer`/`Mute Rule`、`IslandSurfaceProjector` 三层容量投影、工作台控制面与逐条已读；契约与验收样例见 [ADR-0005](../docs/adr/0005-personal-companion-cognition-and-proactivity.md) 与 `test/stage-c-integration.test.ts`）。
2. **阶段 D — 已完成**（D1 前后台分工 [ADR-0006](../docs/adr/0006-home-foreground-and-concurrent-background-tasks.md)、不限并发后台调度、路径前缀读写锁、全局 FIFO 干预防误点、存储解耦与 N+1 批量查询；D2 `Wick` 物理品牌重命名、三层老目录原地兼容、依赖收口与文档同步；本次已核销 `S02-10`、`S02-14`、`S02-15`、`S03-5`、`S03-7`、`S03-10`、`S03-11`、`S04-9`、`S07-11`、`S08-12`、`S09-14`、`S10-7`、`S10-8`）。
3. **后续规划（阶段 D+ / 未来版本）**：
   - 多系统权限渐进式引导、`universal` `wick-helper` 与多架构 `sherpa-onnx-*` 打包、正式签名与公证分发；
   - Windows/非 POSIX 跨平台适配（`S02-7` / `S06-15`）；
   - 通用周期性后台自动化（Recurring Schedules / Cron）。

## 延后工程债务池（按触发时机认领核销）

- **`[S01-8]`**（`src/pi/{pi-agent,pi-auth}.ts`）：单供应商刷新仍强拉 OpenAI OAuth、`probePiModel` 丢 `error.cause`、`pi-auth` 漏 Anthropic/`EADDRINUSE` 映射 — **触发**：Pi 供应商认证/探测改动时。
- **`[S02-7 / S06-15]`**（`src/core/process.ts`、`src/screen/`）：Windows/非 POSIX 下的 `recoverAgentProcess` 进程探测与 `ScreenCapability` 路径归一化 — **触发**：跨平台支持启动时。
- **`[S05-8]`**（`src/electron/{host-app,ipc-actions}.ts`）：`#syncVoiceHotkey()` 冲突高频重试注册、保存伴侣快捷键阻塞等待 2s Helper 权限探针 — **触发**：热键/设置交互打磨时。
- **`[S09-6]`**（`src/renderer/settings/ModelUsageSection.tsx`）：拆分 782 行单文件为供应商目录/默认模型/用量三块，补齐 `testProviderConnection`/`loadUsage` 并发竞态与快捷日期预设禁用 — **触发**：设置页重构或用量账本改版时。
- **`[S09-10]`**（`src/renderer/components/{SafeMarkdown,ai-elements/message}.tsx`、`src/renderer/settings/BrowserSection.tsx`）：`navigator.clipboard?.writeText` 守卫与定时器清理、空消息复制按钮禁用 — **触发**：Markdown/消息组件打磨时。
- **`[S09-13]`**（`src/renderer/components/{ui/*,ai-elements/prompt-input.tsx}`）：`ui/*` 15 个未用导出、`Alert` 圆角与 `--danger-border` 一致性、`Progress` ARIA 钳位 — **触发**：UI 原语清理专项时。
- **`[S10-11]`**（`scripts/run-headless-tests.mjs`）：`test/` 子目录新增非 UI 测试时仍依赖非递归扫描 — **触发**：新增测试子目录或 CI 工具链扩展时。
- **`[S10-12]`**（`scripts/build-macos-helper.mjs`、`electron-builder.yml`）：`universal` `wick-helper` 与多架构 `sherpa-onnx-*` 打包 — **触发**：正式跨架构分发前。
- **`[S11-stage-c]`**（`test/stage-b-concurrency.tear.ts`、`scripts/ui-smoke.mjs`）：`smoke:ui` 的只读 MCP 信号源夹具仍只含未信任 Server，新增/编辑绑定的成功保存路径由 `test/ui/cognition-panel.test.tsx` 覆盖 — **触发**：补一条已信任只读 MCP 烟测夹具时。
