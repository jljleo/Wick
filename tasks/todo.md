# WALLA 当前任务与状态

> 唯一状态源；当前处于 **Wave 4 收口 → 阶段 A（认知与空闲反思）** 阶段边界（Wave 1–4 已合入 `main`，已按 [ADR-0005](../docs/adr/0005-personal-companion-cognition-and-proactivity.md) 确立个人助理 6 层目标架构并重排后续波次，阶段 A 待立 Spec 后开工）。早期逐批日志、Pre-Wave 3 修复包与早期验证流水均已归档至 Git 历史（基线参见 [v1 地图](../.scratch/walla-desktop-assistant/map.md) 与 [v2 地图](../.scratch/walla-island-pivot/map.md)）。

## 最新增量与当前基线

- [x] **Tear 确定性并发仿真、属性测试（PBT）与 14 个核心生产缺陷修复（2026-12-12）**：
  - **测试覆盖**：引入 `@anomaly/tear` 及 `test:tear` / `test:pbt`，补齐 12 套并发状态机模型（`test/*.tear.ts`）与 3 套属性测试（`test/*.pbt.test.ts`），明细与不变量台账见 [.scratch/tear-verification/ledger.md](../.scratch/tear-verification/ledger.md)。
  - **14 个生产修复**：`InterventionCoordinator.cancelPending` 清理 `plan`/`user_input` waiter；`DualWindowController` 补齐 `appHidden` 守卫与退出隐身时的穿透态收敛；`VoiceService` 补齐失败态字段清零、TTS 失败走 `#fail()` 自动收回与 `cancelCapture` 清零 `#activeTtsTier`；`ScreenCapability` 同步摘除 `#staged` 防并发双花并修复 `commit`/`rollback` 竞态；`DesktopCapability` 入控前先校验坐标帧、失败自动释放锁并按 `#sentinel.size === 0` 关闭全局哨兵；`DesktopControl.swift` 用 `pendingAborts` 修复抢占中止竞态、`isFinite`/`clampedInt32` 防强转崩溃并保留 `.mouseMoved` 初始物理锚点。

- [x] **输入栏草稿/交接与设置页视觉收口（2026-12-12）**：
  - **草稿与交接**：待发送附件与文字按 scope 同属一份草稿，另起任务发送不再携带旧图（P1-A）；灵动岛“新建任务”以 `newTask` 交接意图与 `VoiceTarget {kind:'new_task'}` 贯穿 schema、语音协调与 Workbench，分别核对常驻对话、已有任务、新任务三条路径的实际投递目标，不再凭空 `taskId` 判定（P1-B）；目标草稿已有文字时岛内交接先显示 `伴侣草稿待确认`（仅附件交接同样确认），可保留（ack `false`）或替换（覆盖文字并更换附件），新交接会终止并拒绝旧待确认项，空框交接保持原行为（P1-C）。
  - **输入栏与设置**：新任务底栏与常驻对话一致右对齐，模型浮层 `align="end"` 不溢出视口并支持方向键/Home/End；设置分组切换后滚动归零；语音设置顺序调整；浅色主题强调色 `#C87810 → #A96007` 对比度收口并同步冻结令牌守卫。
  - **验证快照**：见下方“最新验证快照”；双轴独立审阅已完成，Important 项已修复或记录争议，人工真机验收尚未进行。

- [x] **灵动岛语音错误引导、失焦收回与收起速率收口（2026-12-10，`bc1adde`）**：
  - **语音错误链路**：恢复 `HostApp.#broadcastVoiceState()` 在 `phase === 'error'` 时于灵动岛展示 `voice_listening` 错误横幅与一键跳转按钮（仍绝不劫持全局 `Escape`）；`VoiceService` 统一自动收回（无引导错误 2.5s、带引导错误 4s），点引导按钮或 `×` 立即取消；清理 `app-store` 遗留 `lastErrorScope === 'voice'`。
  - **灵动岛失焦与收起速率**：保留 `WindowTopologyController` 任务列表失焦收回与 `hover_peek` 防卡死（宿主轮询 `120ms`）；还原 `IslandDrawer` `BLUR_COLLAPSE_DELAY_MS = 120` 防异步回焦误关抽屉；悬停离岛防抖收紧至 `55ms`，`companion.css` 展开/收回过渡收紧至 `240ms/220ms` 与 `190ms/180ms`。
  - **增量验证**：删除未跟踪 `.playwright-mcp/`；`npm run check`、`npm run build`、全量 UI **284/284**（16 文件）、`node --test test/voice-service.test.ts test/window-topology.test.ts` **88/88**、`node --test test/electron-ipc.test.ts` **9/9**、真实 Electron `test/companion-window.test.ts` **1/1** 通过。

## 已完成里程碑总表（历史细节见 Git 历史）

- [x] **底座深化与 Pre-Wave 3 审计加固（2026-11-29 – 2026-12-09）**：完成方案 A 清场、双窗工作台与界面克制重构、[底座深化 spec](../.scratch/walla-base-deepening/spec.md)（`Store` 迁移 runner、`SkillRegistry`、`InterventionCoordinator`、`CapabilityHub`、`ExecutionScheduler`、`ipc-manifest.ts`、thin `HostApp`）、[`0eba8ad` 全仓审计修复](../.scratch/walla-full-audit/spec.md)（含第 70 条任务级 `selectTaskModel`、三分 macOS entitlements）及多轮 `/retro` 护栏加固。未关闭延后债务见 [docs/bugs.md](../docs/bugs.md)。
- [x] **Phase 2A 多模态传图与轻量按需看屏（2026-12-05）**：模型目录暴露 `supportsImage`、`ScreenCapability` + `data/screen-settings.json`、`ephemeral` 写入前剥离与当轮 `transformContext` 投影、同盘隔离区原子清理与四处 Composer 传图闭环。
- [x] **Wave 1 — Shared Swift Helper 与顶部灵动岛（[ADR-0001](../docs/adr/0001-dual-window-companion-topology.md)，Ticket 01–06，2026-12-07）**：`walla-helper`（刘海探测、多屏迁移、拖拽唤醒）+ 透明 GPU 变形画布、8 级表面仲裁、`[对话 | 任务 N]` 抽屉、三段式底栏、单卡 FIFO 待办/交付与主窗聚焦共存；删除 v1 小方盒死代码。
- [x] **Wave 2 — 开源零付费语音链路（[ADR-0004](../docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)，Ticket 07 + V01–V15，2026-12-08）**：Swift Helper 统一采集/播放 + Tier 0 原生语音兜底 + 隔离 `utilityProcess` `sherpa-onnx-node`（`Silero VAD` / `SenseVoice-small` / `Kokoro`），右 `Option` 长短按一体、「以声回声」确定性播报、原始音频零落盘；`Paraformer` 流式与 Tier 2 云端留作未来 seam。
- [x] **Wave 3 — `Home`（专属对话）、自动拆 `Task` 与浏览器重审（[spec](../.scratch/walla-wave3-home-browser/spec.md)，Ticket 01–07，2026-12-09）**：全局独立 `Home` + 并发后台 `Task` 槽与持久 `Home ↔ Task` 引用卡；无扩展只读 `web_fetch`（SSRF/重定向/大小/超时护栏）+ 后台 `WALLA` Chrome `tabGroups` 自动路由（永不关闭用户浏览器或既有标签）；全端去除手动选网页标签。
- [x] **Wave 4 — 静默自动看屏、L2.5/L3 混合桌面操控与统一审批（[ADR-0003](../docs/adr/0003-auto-context-and-desktop-control-boundary.md) / [spec](../.scratch/walla-wave4-desktop-control/spec.md)，Ticket 01–07，2026-12-10）**：全目录仅开放视觉模型；灵动岛/语音发送瞬间由 `ScreenCaptureKit` 纯内存静默单帧抓取 + `AXUIElement` 摘要（不写 `session.jsonl`、岛面无常驻提示）；`DesktopCapability` 按 `AXUIElement`/URL > `CGEvent` 兜底并持前台互斥锁；统一 2 档 `Approval` 与三层急停（急停条 + `Option+Esc` + `.defaultTap` 接管挂起 `needs_review`）；完成双轴复审 R1–R10（[review-findings](../.scratch/walla-wave4-desktop-control/review-findings.md)）与 `/retro` 加固（macOS `smoke:desktop`、Swift 纯 ASCII 护栏与双向协议锁步）。

## 最新验证快照与未覆盖人工真机项

- **输入栏/交接增量（2026-12-12）**：`npm run check` 通过；`npx electron-vite build` 通过；`npx vitest run test/ui` **309/309**（16 文件）；`npm test` Node/Electron **594/594**（0 skipped）；隔离渲染器 harness 复跑通过（P1-A 发送载荷无旧附件、P1-B `newTask` 交接目标落到实际新建任务、P1-C 保留/替换/旧确认清理、P2 底栏右对齐、模型浮层 `withinMain: true` 且不溢出视口、方向键/Home/End；证据 `/tmp/walla-p1-verify-20261212-071507/{run.log,calls.json,shots/}`）。双轴独立审阅覆盖 Standards 与 Spec；已修复规则 4 的建任务后草稿污染（新增回归测试，去掉 identity 守卫即失败）、规则 9 的语音失败重试 `requestId` 复用、语音设置顺序与 DESIGN.md 不一致、模型浮层越界；复审追加发现“宿主命令切换目标后失败重试身份（`taskId`/`requestId`/暂停态）跟随到新任务”，已修复并加回归测试（去掉目标切换清理即把追问派给错误任务）。P1-C“纯文字交接进仅有附件的草稿是否确认”作为争议项保留（现有行为不清空附件，既有测试已固化），`app-store` 截屏后未复查 `stagingEpoch` 记为 Pre-existing 未改动。未执行 `verify-walla` 真机 Electron 复跑（启动全程隔离未证实，按交接约束暂停）与人工真机验收。
- **Wave 4 完整主线快照（`0ce0e17` / `008854d`）**：`npm run check`、`GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`、`npm test`（Vitest **283/283** + Node/Electron **571/571**，0 skipped）、`npm run smoke:ui`（双主题含 `companion-desktop-control-{dark,light}.png`）、`npm run smoke:voice`（**14/14**）、`npm run smoke:desktop`、`npm run package:dir && npm run package:smoke`、`git diff --check` 全通过；`bc1adde` 增量验证见上方「最新增量与当前基线」。
- **红线核验**：SQLite 保持 `SCHEMA_VERSION = 8`、`src/electron/csp.mjs` 0 改动、`electron-builder.yml` 保留 `identity: null`、`data/pi/*` 与 `usage_records` 完整保留、`pi-session-worker` 维持 `noTools: 'builtin'`。
- **仍待人工真机抽查清单**：
  1. 真实供应商多模态视觉、桌面操控 `AXUIElement` 容错、长对话 `Compaction` / 503 重试与 OAuth 重连「测试连接」；
  2. 物理麦克风与音频设备切换、macOS 麦克风/语音识别/屏幕录制/辅助功能 TCC 弹窗与拒绝回退、真实下载 `SenseVoice`/`Kokoro` 主观听感及发布 SHA-256 核对；
  3. MacBook 物理刘海精准贴合、外接屏插拔迁移、点击穿透、`Finder` 拖近唤醒、原生全屏 Space 顶边、真实 `Option+C`/右 `Option` 与输入法/系统快捷键冲突态；
  4. 日常 Chrome 扩展配对/冷却联调、`tabGroups` 观感与登录墙站点 `web_fetch` 联调；
  5. 正式签名与 macOS 公证分发（当前仅验证 `identity: null` 免签名 `package:dir`），以及 `bc1adde` 增量后的全量 `npm test` 复跑。

## 后续实施路线图（按 [ADR-0005](../docs/adr/0005-personal-companion-cognition-and-proactivity.md) 重排，阶段 A–D 待实施）

0. **前置基线收口**：完成上方 2026-12-12 输入栏草稿/交接增量的真机抽查与工作区收口，保持干净基线。
1. **阶段 A — 个人认知与空闲反思（`CognitionModule` +「WALLA 眼中的我」，对标 [ADR-0005](../docs/adr/0005-personal-companion-cognition-and-proactivity.md)）**：
   - 在 `src/core/` 落地零 Electron 依赖的深度模块 `CognitionModule`（对外 4 接口：`buildTurnContext` / `applyUserAction` / `inspect` / `consolidate`），内部维护独立三表（`memory_items`、`attention_items`、`retraction_tombstones`）与水位线；支持主对话受控认知 Tool 即时写入、精简条件 `runtimeContext` 注入、空闲窗口 `Dreamer` 增量整理（`SystemPowerPort` / `ModelInferencePort` / `ClockPort`）、L1/L2 两级遗忘与工作台「WALLA 眼中的我」。
   - **前置迁移红线**：SQLite `v8→v9` 严格遵守 `S03-10` 约束（重建/迁移严守事务外外键控制与 `PRAGMA foreign_key_check`），完整保留 `data/pi/*` 与 `usage_records`，开工前另立阶段 A Spec 过审数据字典与迁移脚本。
2. **阶段 B — 本地文件沙箱、受控命令、`Skill` 与懒加载共享 `MCP`（原 Wave 5，对标 [ADR-0002](../docs/adr/0002-local-capability-sandbox-and-approval.md)）**：
   - 主进程 `CapabilityHub` 独占代理（`Artifact` 默认目录 + 拖入只读 `Local Path` + `Folder Grant` 流畅读写 + 废纸篓逐次审批 + 无默认短超时三档受控 `Command`）+ `data/skills/`/外部技能目录 + `@modelcontextprotocol/sdk` 共享懒加载连接池（配置指纹重审）。
   - **前置解耦与消债门禁（见 [decisions.md](../.scratch/walla-full-audit/decisions.md) 与 [docs/bugs.md](../docs/bugs.md)）**：`S01-11`/`S03-11`（动态 `Skill` 与工具装配，解除 `browserAgentSnapshotSchema` 对 `'Browser Agent'`、20 工具上限与 4 技能元组的写死）、`S02-15`（`CapabilityHub.formatContextPrompt` 多源 `Context` 拼接、`peerResultSchema` 放行无返回值 `ok: true`、`resolveArtifactPath` 多适配器轮询）、`S05-12`（宿主机权限探针与系统设置跳转从 `host-app.ts` 收口至权限门禁）与 `S02-14`（`BrowserTargetContext` 租约改造）。
3. **阶段 C — 守约、主动请缨与灵动岛三层容量投影（`ProactivityModule` + `IslandSurfaceProjector`，对标 [ADR-0005](../docs/adr/0005-personal-companion-cognition-and-proactivity.md)）**：
   - 在 `src/core/` 落地深度模块 `ProactivityModule`（宿主确定性四关门禁、跨重启一次性 `Commitment`、可忽略 `Offer`、默认克制档位 A 及可插拔 `ProactiveSourceAdapter` 接 MCP 外部信号源）；在 `src/electron/` 深化纯函数 `IslandSurfaceProjector`（合并现有 `DeliveryObserver` 与 `island-machine.ts`，提供焦点单卡 + `+N` 角标 + 展开分组全览 + 同源交付合并单卡）。
4. **阶段 D — 不限并发调度、排他租约与物理品牌重命名（原 Wave 6–7）**：
   - 解除 `Workbench` 全局单锁与设置锁（不限并发 + 空闲 worker LRU 休眠）、`(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、FIFO `Intervention` 队列及保留 `data/pi/` 与 `usage_records` 的平滑 SQLite 迁移；统一迁移 `CodeLead` / `goallead` → `WALLA` / `walla`、多系统权限渐进式引导、清理 `.scratch/` 历史规划目录并跑通全量检查与 macOS 打包签名烟测（通用周期性 `Schedules / Cron` 仍留待后续演进）。
   - **前置解耦与消债门禁（见 [decisions.md](../.scratch/walla-full-audit/decisions.md) 与 [docs/bugs.md](../docs/bugs.md)）**：`S03-10`（事务外外键控制与 `PRAGMA foreign_key_check`）、`S03-11`（解除 `recordUsage()` 对 `workspace_tasks` 强绑定并消除 `storage↔core` 循环类型导入）、`S02-15`/`S07-11`/`S08-12`/`S09-14`（解除 `#maxResidents=4` 等待占槽、全局 `workspace.busy` 与单槽 `submitted` 假设）、`S04-9`（`(browserId, tabId)` 排他租约与扩展 `onInstalled` 清理旧 `codelead-bridge-keepalive` 闹钟）、`S03-5`（`workspace()`/`taskSummary()`/`taskDetail()` N+1 批量 SQL 查询）、`S10-12`（`universal` `walla-helper` 与多架构 `sherpa-onnx-*` 打包）、`S10-8`（`scripts/oauth-page.mjs` 品牌文案迁至 `WALLA`）、`S06-15`（POSIX 路径泛化）与 `S02-7`（Windows/非 POSIX 进程回收余项）。
