# WALLA Pre-Wave 3 全仓审计修复包规格说明（`0eba8ad`）

Status: done
Input baseline: [decisions.md](./decisions.md) (`0eba8ad` 全仓审计裁决基线；行号细节见 [summary.md](./summary.md) 与 [research/01](./research/01-pi-runtime.md)–[10](./research/10-scripts-build-ci.md))
Related ADRs: [ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md), [ADR-0002](../../docs/adr/0002-local-capability-sandbox-and-approval.md), [ADR-0003](../../docs/adr/0003-auto-context-and-desktop-control-boundary.md), [ADR-0004](../../docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)
Domain vocabulary: [GLOSSARY.md](../../GLOSSARY.md)

---

## Problem Statement

在 `0eba8ad` 全仓 153/153 非测试文件逐行审计中，确认了跨层、运行时、核心调度、存储、浏览器桥接、Electron 宿主、语音/Swift Helper、渲染层与打包权限链路中的 **47 项 P1 + 22 项 P2-A + 28 项 P2-B + 2 项轻量 W3+ 防呆（共 99 项）** 真实缺陷与架构摩擦，若直接进入 Wave 3 改造，将在以下五类边界引发阻塞或回归：

1. **契约与配置隔离漏洞**：内联模型选择器 `selectModel({ ...settings, taskId })` 每次按任务切换都写盘覆盖全局 `data/pi/settings.json` 并受全局锁阻塞（`[X-1]`）；`browserTarget` 上下文前缀拼接在 20,000 字用户正文前导致超出 `agent_turn` / `pi-session.ts` 上限杀死常驻进程（`[S01-3+S02-5]`）；Control Worker / Storage Zod Schema 存在 `.strict()`、上限与非负校验缺口。
2. **异步代际与并发清理竞态**：`PiHost` 先 `await #stopBackgroundRefresh()` 再声明锁与 epoch；`VoiceService`、`VoiceModelManager`、`MacosHelperSupervisor`、`ScreenCapability.consumeForRun` 与 `abortWaiting`、`respondPairing`、`app-store` 等存在 `await` 前未抢占锁/代际及并发销毁竞态；`deleteTask` 漏删 `browser-tasks/<sessionId>/`；`HostApp.#closeResources()` 在可重试关闭前销毁不可逆宿主组件；`LoopbackWsServer` 提前取消 `destroyTimer`。
3. **Pi SDK 与原音/看屏状态机瑕疵**：`ephemeral` 临时图在 compaction 后丢失或错挂历史轮；`maxTurns` 错把 SDK `auto_retry` 计入预算；`stopReason === 'length'` 清除 `providerFailure` 伪装成功；`compaction`/`branch_summary` 在 `selectTaskModel` 切模型后用错归属模型；`saved-session-usage.ts` 整文件 `readFile` 在 >512 MiB 多图会话触发 `ERR_STRING_TOO_LONG`；Swift Helper `didCancel` 无 utterance 校验、`audioEngine.reset()` 跳过空闲热插拔与左右 Option 掩码粘连。
4. **渲染层交互死锁、透明画布破坏与 4 处 Composer 漂移**：`PermanentChatView` 缺失 `<InterventionPanel>` 与停止控件且将语音硬编码给 `Home`（`[X-1]`/`[X-2]`/`S08-1`）；4 处 Composer 重复实现粘贴/拖放、网页选择、提交对账与 `Home` 标题（`[S07-10+S08-11]`）；`IslandDrawer`/`IslandQuickLook`/`ImageContextBar`/`ComposerModelPicker`/`ErrorBoundary` 存在 `draftDirty`/弹层开关未对称清理、阻塞 `Esc`、8px 胶囊模式裁剪与透明画布穿透黑洞；`ModelUsageSection` 在取消/切换时滞留明文密码 `reply`；`VoiceSettingsSection` 忽略前置 `vad-silero` 状态。
5. **权限过度继承与假绿门禁**：`electron-builder.yml` `entitlementsInherit` 直接复用主应用 plist，使签名包的沙盒 Renderer 继承麦克风与 W^X 豁免；`doctor.mjs` 默认读旧 `GoalLead` 目录；`package-smoke.mjs` 与 `voice-e2e.mjs` 存在假绿校验，macOS CI 缺全量构建与打包烟测。

---

## Solution

严格依据 [decisions.md](./decisions.md) 的 Q1–Q12 裁决与四轨编排，分 4 个 Track、9 张顺序依赖工单（`01`–`09`）完成 **99 项** 修复，每轨收口后运行真实门禁并逐轨核销 [docs/bugs.md](../../docs/bugs.md)：

1. **Track 1 — Pi / Core / Storage / Browser 底座（Tickets `01`–`03`）**：
   - 分离 `agent_turn.contextPrompt`（≤4000 字）与 `text`（≤20000 字）；修复 `ephemeral` 临时图基于用户消息时间戳精确投射与 compaction 后保底注入、`auto_retry` 不计入 `maxTurns`、`stopReason === 'length'` 显式标 `failed` 并保留 `partialText`；更新 `attribution` 并同步 `model_change`；流式读取 JSONL 突破 512 MiB 上限；修复 `PiHost` 前置抢占与空白 `text` 认证提示、`deleteTask` 隔离清理 `browser-tasks/<sessionId>/`、`#evictOldestIdle` 走 `#exitAgentForSession`、并发 `abortWaiting`/`consumeForRun` 与 `consumed.event` 提交序、`!live` 同事务建 Turn、POSIX `recoverAgentProcess`、`minor` 方案防假待办、BrowserBridge 配对槽/凭证回滚与 `LoopbackWsServer` socket 清理。
2. **Track 2 — Electron 宿主 / Voice / Swift Helper + `[X-1]` 后端（Tickets `04`–`05`）**：
   - 新增第 70 通道 `selectTaskModel`（`tasks:model`, `syncScope: 'workspace'`），将 `selectModel` 收窄为纯全局配置；分两阶段重组 `HostApp.#closeResources()`；实现 `S05-2` 双态迟滞唤醒区（`48px` ↔ `max(136, safeAreaTop + 100)` px）、`setVoiceListeningActive(false)` 恢复穿透、`MacosHelperSupervisor` 错误兜底与 `playPcm` 代际前置；同步加固 `VoiceService`、`VoiceModelManager`、`voice-worker`、`VoiceWorkerClient` 与 `native/macos-helper/main.swift` 的状态机原子性、HTTPS/字节上限、取消竞态、左右 Option 掩码、音频热插拔与 TTS utterance 隔离。
3. **Track 3 — Renderer 共享 Composer / 灵动岛 / 工作台 / 设置（Tickets `06`–`08`）**：
   - 抽取 4 处 Composer 共享层（`useImagePasteDrop`、`useBrowserChoices`、`task-submission.ts`、`formatRelativeTime`）与 `IslandTaskList`，清理 `'escape-hint'`/`handleCompanionEscape`、`clearVoiceDraft` 与 4 组死 CSS；修复 `app-store` 代际与 `inspectedArchivedId`/对账、`IslandDrawer` 与 `IslandQuickLook` 卸载复位 `draftDirty`/透明遮罩/8px 裁剪、`ErrorBoundary` 与伴侣启动错的透明胶囊化；在 `PermanentChatView` 挂载 `<InterventionPanel>` 与停止/暂停控件并对齐 `[X-2]`/`S08-10`；完成 `[X-1]` 前端按任务隔离与 `S09-1..5/7/8` 修复。
4. **Track 4 — 权限三分 / 打包 / 诊断 / 护栏 / CI 与全量验真（Ticket `09`）**：
   - 拆分三分 macOS `entitlements` plist 与 `scripts/mac-sign.mjs`（保持 `identity: null`）；修复 `doctor.mjs` 路径规则、`package-smoke.mjs` 与 `voice-e2e.mjs` 真原生加载验证、`ui-smoke.mjs` 资源回收与 7 组设置溢出检查、`check-ui-guardrails.mjs` / `check-pi-sdk.mjs` 正则与 plist 静态护栏、`ci.yml` macOS 全链路校验；完成串行全量验真与文档/台账最终核销。

---

## Track & 99-Item Coverage Matrix

> 总覆盖：**47 P1 + 22 P2-A + 28 P2-B + 2 轻量 W3+ = 99 项**（逐项唯一归属，无遗漏无重叠）。

| Track | Ticket | 覆盖条目清单 | 数量核对 |
| --- | --- | --- | --- |
| Track 1 | `01-track1-pi-runtime-and-protocol` | `[S01-3+S02-5]`(协议/Pi侧)、`[S03-2+S01-5(attr)]`(Pi侧)、`S01-1`、`S01-2`、`S01-4`、`S01-5`、`S01-6`、`S01-7`、`S01-9`、`S01-10`、`S01-12` | 4 P1 + 6 P2 |
| Track 1 | `02-track1-core-engine-and-storage` | `[S01-3+S02-5]`(Core侧)、`[S02-3+S06-5]`、`[S03-2+S01-5(attr)]`(Storage侧)、`S02-1`、`S02-2`、`S02-4`、`S02-6`、`S02-7`(POSIX)、`S02-8`、`S02-9`、`S02-11`、`S02-12`、`S02-13`、`S03-1`、`S03-3`、`S03-4`、`S03-6`、`S03-8`、`S03-9`、`S03-10`(轻量)、`S06-15`(轻量) | 9 P1 + 8 P2 + 2 W3+(轻量) |
| Track 1 | `03-track1-browser-bridge-cdp-and-extension` | `S04-1`、`S04-2`、`S04-3`、`S04-4`、`S04-5`、`S04-6`、`S04-7`、`S04-8` | 3 P1 + 5 P2 |
| Track 2 | `04-track2-electron-host-ipc-and-topology` | `[X-1]`(后端)、`S05-1`、`S05-2`、`S05-3`、`S05-4`、`S05-5`、`S05-6`、`S05-7`、`S05-9`(随`[X-1]`消解)、`S05-10`、`S05-11`、`S05-13`、`[X-3]`(宿主侧) | 6 P1 + 7 P2 |
| Track 2 | `05-track2-voice-pipeline-and-swift-helper` | `S06-1`、`S06-2`、`S06-3`、`S06-4`、`S06-6`、`S06-7`、`S06-8`、`S06-9`、`S06-10`、`S06-11`、`S06-12`、`S06-13`、`S06-14`、`[X-3]`(Voice侧) | 6 P1 + 7 P2 |
| Track 3 | `06-track3-store-shared-composer-and-island` | `[S07-10+S08-11]`(抽取与死代码清理)、`S07-1`、`S07-2`、`S07-3`、`[S07-4+S09-11]`、`[S07-5+S09-7(unmount)]`、`S07-6`、`S07-7`、`S07-8`、`S07-9` | 5 P1 + 5 P2 |
| Track 3 | `07-track3-workbench-home-and-composers` | `[X-2]`、`S08-1`、`S08-2`、`S08-3`、`S08-4`、`S08-5`、`S08-7`、`S08-8`、`S08-9`、`S08-10` | 6 P1 + 4 P2 |
| Track 3 | `08-track3-settings-and-shared-components` | `[X-1]`(前端)、`S09-1`、`S09-2`、`S09-3`、`S09-4`、`S09-5`、`S09-7`(字数拦截余项)、`S09-8` | 4 P1 + 4 P2 |
| Track 4 | `09-track4-entitlements-packaging-doctor-guardrails-ci` | `S10-1`、`S10-2`、`S10-3`、`S10-4`、`S10-5`、`S10-6`、`S10-9`、`S10-10` | 4 P1 + 4 P2 |

*(注：`[X-1]` 与 `[X-3]` 跨层拆成前后端/宿主-语音两半，在矩阵中分别对应后端与前端收口；全局去重仍为 47 P1 + 50 P2-A/B + 2 轻量 W3+ = 99 项。)*

---

## Implementation Decisions

1. **红线冻结（全程零触碰）**：
   - `src/electron/csp.mjs` 保持零改动（`connect-src 'none'`, `script-src 'self'`）；
   - SQLite 维持 `SCHEMA_VERSION = 8`，严禁执行 v9 迁移或触碰 `data/pi/settings.json`、`data/pi/auth.json`、`usage_records`；
   - 保持“永不关闭用户日常浏览器进程或现有标签页”与本地打包 `identity: null`；
   - 保留 Wave 7 物理标识（`window.goallead`、`GoalLead`、`com.goallead.app`、`GOALLEAD_*`、`codelead-bridge-keepalive`）。
2. **`[X-1]` 第 70 通道 `selectTaskModel` 契约（Q2/Q7）**：
   - 新增 `GoalLeadApi.selectTaskModel(input: PiModelSelection & { taskId: string }): Promise<TaskSummary>`（`IPC_MANIFEST`：`{ channel: 'tasks:model', packArgs: 'single', syncScope: 'workspace' }`）；
   - `GoalLeadApi.selectModel(input: AgentModelSettings): Promise<AgentState>` 移除 `taskId` 字段，仅由设置页全局默认模型与新建空白草稿调用；
   - `PiHost.normalizeModelSelection(selection)` 仅做只读规范化，绝不写盘、不受其他运行中任务或 `configurationLocked` 阻塞。
3. **`[S01-3+S02-5]` 与 `S01-4(3)` 协议细节（Q8）**：
   - `residentInputSchema` 的 `agent_turn` 增加 `contextPrompt: z.string().max(4000).optional()`，保留 `text` 20,000 字上限不变；
   - 不可恢复 `stopReason === 'length'` 抛出携带 `partialText` 的 `UserError('回复超出单次长度上限已被截断，可让 WALLA 继续。', 400, null, partialText)`，经 `agent_error.partialText` 回传宿主后，`finishTurn` 标为 `'failed'` 并保留已生成部分回复。
4. **`Home` 止血与共享 Composer（Q1/Q3）**：
   - 抽取共享 `useImagePasteDrop`、`useBrowserChoices`、`task-submission.ts`（含 `HOME_TITLE = 'WALLA · 专属对话'`）与 `formatRelativeTime`，统一 4 处输入表面；
   - `PermanentChatView` 挂载 `<InterventionPanel>`、停止/暂停控件与 `<ExecutionTimeline>`，消除 `Home` 永久死锁与 `[X-2]` 语音误路由。
5. **拖拽迟滞、透明画布与三分最小权限（Q9/Q10）**：
   - 拖拽唤醒区未唤醒保持 `48px`，进入 `dragInWakeZone = true` 时仅当前活跃屏扩至 `Math.max(136, Math.round(safeAreaTop) + 100)` px，离开/松手立即缩回 `48px`；
   - 伴侣窗错误页与 `ErrorBoundary` 保留 `.companion-root.island-root` + 顶部 `.island-shell` 并释放点击穿透；`companion.css` 统一 `html:has(.companion-root) [role="dialog"]` 透明遮罩；
   - 拆出 `build/entitlements.mac.plist`（主应用去 `allow-unsigned-executable-memory`）、`build/entitlements.mac.inherit.plist`（子进程仅 `allow-jit` + `disable-library-validation`）、`build/entitlements.helper.plist`（仅 `device.audio-input`）与 `scripts/mac-sign.mjs`（仅在签名构建且路径匹配 `Contents/Resources/native/walla-helper` 时覆盖 helper entitlements）。
6. **文档同步边界（Q12）**：
   - 不提前把未落地功能写成已实现；`docs/architecture.md` 与 `docs/adr/0004` 在对应 Track 验证通过后再更新，[docs/bugs.md](../../docs/bugs.md) 随 Track 1 → 4 逐轨核销。

---

## Testing Decisions

- 严格遵循 TDD：每张票先补失败回归单测，再改源码，跑通单文件/模块定向测试后进入 Track 门禁。
- macOS 严禁并行跑 `npm test`、`smoke:ui`、`smoke:voice` 或 `package:smoke`，所有重型测试与烟测严格串行。
- Track 3 与 Track 4 的 `npm run smoke:ui` 必须委派只读子 Agent 逐张检查全分辨率单图（暗/浅双主题对比），确认黑曜灵动岛及 Radix Portal 无浅色渗透、无裁切与横向溢出。
- Track 4 终验门禁依次执行：`npm run check` → `npm run build` → `npm run check:ui` → `npm test` → `npm run smoke:ui` → `npm run smoke:voice` → `npm run package:dir && npm run package:smoke` → `git diff --check`。

---

## Out of Scope

- **16 项 `P2-C` 延后工程债务**（维持登记在 `docs/bugs.md` 第二节，禁止本轮扩改）：`S05-12`（`HostApp` 拆分、`reclampToDisplay`、`getStagedImages`；仅 `'escape-hint'`/`handleCompanionEscape` 随 `S07-10` 清理）、`S02-14`、`S03-5`、`S10-8`、`S01-8`、`S02-10`、`S03-7`、`S05-8`、`S08-6`、`S09-6`、`S09-9`、`S09-10`、`S09-12`、`S09-13`、`S10-7`、`S10-11`。
- **10 项 `W3+` 波次前解耦项与跨平台余项**：`S01-11`、`S02-15`、`S03-10`（v8→v9 实际建表迁移）、`S03-11`、`S04-9`、`S05-14`、`S05-15`、`S06-15`（非 POSIX 路径归一化）、`S07-11`、`S08-12`、`S09-14`、`S10-12`、`S02-7`（Windows/非 POSIX 探测）。
- **已冻结红线改动**：任何 `csp.mjs` 修改、SQLite schema 升版、用户配置/用量删除、以及 Wave 7 品牌物理重命名。
