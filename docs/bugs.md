# WALLA 未关闭缺陷与延后工程债务台账

> 仅保留当前仍待修复的缺陷与已拍板延后的工程债务；全量明细与定位行号见 [summary.md](../.scratch/walla-full-audit/summary.md)，逐项裁决基线见 [decisions.md](../.scratch/walla-full-audit/decisions.md)，历史已关闭条目可从 Git 历史追溯。

## 一、待实施修复包（`0eba8ad` 全仓审计，Pre-Wave 3）

经 `/grill-with-docs`（2026-12-08）拍板，以下 4 轨共覆盖 **47 项 P1 + 22 项 P2-A + 28 项 P2-B + 2 项轻量 `W3+`（`S06-15` 定时器清理、`S03-10` 版本号校验）**，按 Track 逐轨实施、验证并随完成进度从本节核销：

- ✅ **Track 1 — Pi / Core / Storage / Browser 底座（2026-12-08 核销）**：`[S01-3+S02-5]`、`[S02-3+S06-5]`、`[S03-2+S01-5(attr)]`、`S01-1..2/4`、`S02-1..2/4/7(POSIX)/8`、`S03-1/3`、`S04-1..3`，连带 `P2-A/B`（`S01-5..7/9/10/12`、`S02-6/9/11..13`、`S03-4/6/8/9`、`S04-4..8`）及 `S06-15`/`S03-10` 轻量防呆 —— 已修复并验证（`npm run check`、`npm run build`、`npm test` 424/424 全绿）。
- ✅ **Track 2 — Electron 宿主 / Voice / Swift Helper + 模型隔离后端（2026-12-08 核销）**：`[X-1]` 后端（独立第 70 通道 `selectTaskModel`）、`S05-1..5`、`S06-1..4/6/7`，连带 `P2-A/B`（`[X-3]`、`S05-6/7/9/10/11/13`、`S06-8..14`）—— 已修复并验证（`npm run check`、`SWIFTC=… GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`、`npm test` 433 node + 268 vitest 全绿）。
- ✅ **Track 3 — Renderer 共享 Composer / 灵动岛 / 工作台 / 设置（2026-12-08 核销）**：4 处 Composer 共享层抽取（吸收 `S07-10+S08-11` 与 `S08-10`）、`[X-1]` 前端、`[X-2]`、`S07-1..5`、`S08-1..5`（含 `Home` 挂载 `<InterventionPanel>` 止血）、`S09-1..4`，连带 `P2-A/B`（`S07-6..9`、`S08-7..9`、`S09-5/7/8`）—— 已修复并验证（`npm run check`、`npm run build`、`npm test` 433 node + 284 vitest 全绿，`npm run smoke:ui -- --preset all --theme both --size 960x640` 64 张双主题截图逐张目检通过）。
- ✅ **Track 4 — 权限三分 / 打包 / 诊断 / 护栏 / CI 与全量验真（2026-12-08 核销）**：`S10-1`（`doctor` 与 `profile-paths` 一致优先 `WALLA`）、`S10-2`/`S10-6`（三分 `entitlements` + `scripts/mac-sign.mjs` + `app.asar` 去重）、`S10-3`（`package:smoke` 架构感知、双窗零错误、helper 握手与 `sherpa-onnx-node` 真实加载）、`S10-4`（`voice-e2e` 新鲜度校验、`try/finally` 进程清理、S13 绕过 `model_missing`、S8 可见错误）、`S10-5`/`S10-9`/`S10-10`（`ci.yml` macOS 串行门禁、guardrails 正则与 plist 静态校验、`ui-smoke` 收尾与 7 个设置页横向溢出）—— 已修复并验证（`npm run check`、`npm run build`、`npm run check:ui`、`npm test` 438 node + 284 vitest、双主题 64 张截屏逐张目检、`npm run smoke:voice` 14/14、`npm run package:dir && npm run package:smoke`、`git diff --check`）。

---

## 二、已登记延后工程债务（Q1 大模块拆分与 16 项 `P2-C`）

> 以下项已按 Q1/Q5/Q6 明确从 Pre-Wave 3 修复包移出，避免阻塞 Wave 3；后续 Agent 触及对应波次或专项打磨时须按触发时机认领核销。

### 1. 挂靠 Wave 3–7 的结构拆分与跨波次债务（4 项 `P2-C` + 2 项跨平台余项）

- **`[S05-12]`（Wave 3 / Wave 4）**：`src/electron/host-app.ts`（1,328 行职责拆分：抽离语音编排、`Home` 解析、窗口/权限职责）及剩余死代码（`reclampToDisplay`、`getStagedImages`）；死事件 `'escape-hint'`/`handleCompanionEscape` 随 Pre-Wave 3 Track 3 清理。
- **`[S02-14]`（Wave 4 / Wave 5）**：`src/core/workbench.ts`（1,107 行）绕过 `CapabilityHub` 硬耦合 `#screen` 与 `BrowserTargetContext`。
- **`[S03-5]`（Wave 6）**：`src/storage/{workspace-view,agent-store,workspace-store}.ts` 的 `workspace()`/`taskSummary()`/`taskDetail()` N+1 SQLite 查询与重复 `eventsForRun` 批量化。
- **`[S10-8]`（Wave 7）**：`scripts/oauth-page.mjs` 品牌文案 `CodeLead → WALLA`、`escapeHtml` 字符串强转与 `check-pi-sdk.mjs` 双哈希匹配。
- **`[S02-7]` / `[S06-15]` 跨平台余项（Wave 7+）**：Windows/非 POSIX 下的 `recoverAgentProcess` 进程探测与 `ScreenCapability` 路径归一化（macOS/POSIX 部分已进 Pre-Wave 3 Track 1）。
- *注：10 项 `W3+` 架构前置项已按波次直接写入 [tasks/todo.md](../tasks/todo.md) 各 Wave「前置解耦与消债门禁」。*

### 2. 独立打磨 / 重构债务池（12 项 `P2-C`）

- **`[S01-8]`**（`src/pi/{pi-agent,pi-auth}.ts`）：单供应商刷新仍强拉 OpenAI OAuth、`probePiModel` 丢 `error.cause`、`pi-auth` 漏 Anthropic/`EADDRINUSE` 映射 — **触发时机**：Pi 供应商认证/探测改动时。
- **`[S02-10]`**（`src/core/execution-scheduler.ts`）：`resume()` 重置整段 `timeoutMinutes` 而非剩余预算、异常前先设定时器与 abort 后可重装 — **触发时机**：调度器改造或 Wave 6 并发准备时。
- **`[S03-7]`**（`src/storage/workspace-store.ts`）：`usage().byTask` 对已重命名活跃任务仍展示插入时旧 `task_title` — **触发时机**：用量统计或存储层调整时。
- **`[S05-8]`**（`src/electron/{host-app,ipc-actions}.ts`）：`#syncVoiceHotkey()` 冲突高频重试注册、保存伴侣快捷键阻塞等待 2s Helper 权限探针 — **触发时机**：热键/设置交互专项打磨时。
- **`[S08-6]`**（`src/renderer/workbench/TaskSidebar.tsx`）：方向键跨分组越序与抢重命名框、FIFO 未同步、归档搜索缺口与并发风暴、拖拽监听卸载泄漏、重命名缺失 160 字/IME 守卫与删除报错遮挡 — **触发时机**：工作台列表专项打磨或 Wave 3 多任务列表改版前。
- **`[S09-6]`**（`src/renderer/settings/ModelUsageSection.tsx`）：拆分 782 行单文件为供应商目录/默认模型/用量三块，补齐 `testProviderConnection`/`loadUsage` 并发竞态与快捷日期预设禁用 — **触发时机**：设置页重构或 Wave 6 用量账本改版时。
- **`[S09-9]`**（`src/renderer/settings/ScreenSettingsSection.tsx`）：`refresh()` 缺序列/卸载守卫且 `saving` 时可刷新覆盖 — **触发时机**：Wave 4 看屏设置改版前。
- **`[S09-10]`**（`src/renderer/components/{SafeMarkdown,ai-elements/message}.tsx`、`src/renderer/settings/BrowserSection.tsx`）：`navigator.clipboard?.writeText` 守卫与定时器清理、空消息复制按钮禁用 — **触发时机**：Markdown/消息组件打磨时。
- **`[S09-12]`**（`src/renderer/settings/SettingsView.tsx`）：漂移色 `rgba(224,138,26,0.16)` 与浅色对比度不足图标色（`#8A9BB0`/`#5B93D6`） — **触发时机**：设置页视觉走查或色彩护栏扩展时。
- **`[S09-13]`**（`src/renderer/components/{ui/*,ai-elements/prompt-input.tsx}`）：`ui/*` 15 个未用导出、`Alert` 圆角与 `--danger-border` 一致性、`Progress` ARIA 钳位、`BrowserContextPicker` `focus-visible` 环 — **触发时机**：UI 原语清理专项时。
- **`[S10-7]`**（`package.json`）：移除未用 `@tanstack/react-query`、精确锁定 `playwright` 与 `playwright-core` 小版本、更新产品描述 — **触发时机**：Wave 7 打包收口或依赖升级批。
- **`[S10-11]`**（`tsconfig.json`、`package.json`、`scripts/run-headless-tests.mjs`）：`scripts/**/*.ts` 匹配 0 个文件导致 `.mjs`/`.js` 零类型检查及 `test/` 非递归扫描 — **触发时机**：工具链/CI 类型门禁加固批。
