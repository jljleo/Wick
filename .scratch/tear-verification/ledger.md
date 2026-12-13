# WALLA Tear 确定性仿真与属性测试工作台账

> 位置：`.scratch/tear-verification/ledger.md`（遵循 `AGENTS.md` 约定，不新增第 9 份核心文档；用于防注意力漂移，持续追踪全项目被测模块、不变量、真实 Bug、回放 Token 与修复回归状态）。

## 工具链基线

- `@anomaly/tear`: `0.3.0`（`devDependency`）
- `node`: `v24.13.0`（运行 `@anomaly/tear/pbt` / `@anomaly/tear/pbt/node`）
- `bun`: `1.4.5`（`$HOME/.bun/bin/bun`，运行 `npx tear test test/*.tear.ts`）
- `swift`: `6.1.2`（`node scripts/build-macos-helper.mjs` 构建 `dist/native/walla-helper`）
- 护栏门禁：每次改动后必跑 `npm run check` + 受影响现有单元测试（120/120）+ `npm run test:tear`（`tear test test/*.tear.ts --runs 300 && npm run test:pbt`，12 套模型 + 9 条属性约 11.3s）

## 全项目测试覆盖矩阵（共 15 套：`12` 套并发模型 + `3` 套属性测试；千轮深度压测累计 `172,200` 步全绿）

| 波次 / 阶段 | 模块 | 测试文件 | 层级 | 核心不变量 / 深度压测 | 状态 |
| --- | --- | --- | --- | --- | --- |
| Wave A | `src/desktop/coordinates.ts` | `test/desktop-coordinates.pbt.test.ts` | Layer 2 PBT + `.cover()` | 越界夹紧、四角对齐、单调性、AppKit↔Quartz 对合、clamp 幂等（含 `inside-image` / `clamped-outside-image` / `secondary-negative-display` 覆盖率门禁） | PASS（3 属性） |
| Wave A | `src/core/intervention-coordinator.ts` | `test/intervention-coordinator.tear.ts` | Layer 1 MBT (`c=2`) | `pause-resume-balanced`、`no-dangling-approvals`、`no-double-settle`、`unique-terminal-event` | PASS（修 Bug #1；1000/1000，14,000 步） |
| Wave A | `src/electron/window-topology.ts` + `island-machine.ts` | `test/window-topology.tear.ts` | Layer 1 MBT (`c=2`) | 急停最高优先、语音优先、隐身态、`appHidden` 面板不可见、主窗聚焦抑制环境卡 | PASS（修 Bug #2；1000/1000，14,000 步） |
| Wave B | `src/core/execution-scheduler.ts` | `test/execution-scheduler.tear.ts` | Layer 1 MBT (`c=2`) | Home/Task 双车道互斥、waiting 释放执行槽位、活跃状态与 `hasTaskSlot` 一致性 | PASS（1000/1000，14,000 步） |
| Wave B | `src/desktop/desktop-mutex.ts` | `test/desktop-mutex.tear.ts` | Layer 1 MBT (`c=2`) | 严格互斥（同时最多 1 持有者）、FIFO 排队无饿死、中止即出队、listener 同步 | PASS（1000/1000，16,000 步） |
| Wave B | `src/voice/voice-service.ts` | `test/voice-service.tear.ts` | Layer 1 MBT (`c=2`) | `isCapturing` 一致性、idle 清零 tier/triggerMode/audioLevel、错误横幅按时自动收回、speaking/STT 互斥 | PASS（修 Bug #3/#4/#5；1000/1000，16,000 步） |
| Wave C | `src/electron/hotkey-arbiter.ts` | `test/hotkey-arbiter.tear.ts` | Layer 1 MBT (`c=2`) | 分层 Escape 优先级（`annotation_overlay > voice_capture`）、急停键无泄漏、OS 冲突回退、`dispose` 清理 | PASS（1000/1000，16,000 步） |
| Wave C | `src/screen/screen-capability.ts` | `test/screen-capability.tear.ts` | Layer 1 MBT (`c=2`) | 阅后即焚/自动看屏零落盘、并发消费防双花、commit/rollback 竞态零孤儿文件、零 `.tmp` 泄漏 | PASS（修 Bug #6/#7/#8；1000/1000，14,000 步） |
| Wave C | `src/storage/saved-session-usage.ts` | `test/saved-session-usage.pbt.test.ts` | Layer 2 PBT | LF/CRLF 流式一致、compaction 按活跃模型归属、重复 ID / 断链 parentId 拒绝 | PASS（2 属性） |
| Wave D | `src/storage/store.ts` + `workspace-store.ts` + `agent-store.ts` | `test/storage-store.tear.ts` | Layer 1 MBT (`c=2`) | 最多 1 个 Home 任务、work+home 划分守恒、用量 `byTask`/`byModel` 守恒、删任务保留历史用量且写入幂等 | PASS（1000/1000，14,000 步） |
| Wave D | `src/desktop/desktop-capability.ts` | `test/desktop-capability.tear.ts` | Layer 1 MBT (`c=2`) | 接管哨兵与互斥锁严格一致、禁用态阻止操控调用、前置失败不误触发待复核门禁 | PASS（1000/1000，14,000 步） |
| Wave D | `src/web/web-fetch-capability.ts` + `src/electron/delivery-observer.ts` | `test/web-and-delivery.pbt.test.ts` | Layer 2 PBT + `.cover()` | SSRF 全私网/回环/CGNAT/IPv4-mapped 拦截、HTML 截断不撕裂代理对与链接上限 40、归档与 Home 永不进未读/活跃环境（含 `truncated`/`full`、`main-visible`/`main-hidden` 覆盖率门禁） | PASS（4 属性） |
| Phase 1 | `DesktopCapability` + `Mutex` + `DualWindowController` + `HotkeyArbiter` + `InterventionCoordinator` | `test/system-desktop-emergency.tear.ts` | 系统级跨子系统耦合 (`c=3`) | 按 `host-app.ts` 真实接线：双会话抢锁、审批让锁、`Option+Esc`/物理接管急停、互斥锁↔哨兵↔急停条↔热键四方收敛 | PASS（修 Bug #10/#11；1000/1000，18,000 步） |
| Phase 1 | `VoiceService` + `ScreenCapability` + `DualWindowController` + `HotkeyArbiter` + `applyHelperStatusToVoice` | `test/system-voice-screen-island.tear.ts` | 系统级跨子系统耦合 (`c=3`) | 按 `host-app.ts` 真实接线：PTT/免提、Escape 分层、隐身/失焦/主窗聚焦收敛、helper 断连恢复、阅后即焚零落盘 | PASS（修 Bug #9；1000/1000，18,000 步） |
| Phase 2 | `Workbench` + SQLite `Store` + `ScreenCapability` + `FakeRuntime` | `test/system-workbench-e2e.tear.ts` | 端到端编排器并发模型 (`c=2`) | `operationId`/`requestId` 幂等、暂停/归档/Home 写门禁、空闲时零僵尸 `running` Run、删除隔离目录零残留 | PASS（300/300，4,200 步） |
| Phase 3 | `native/macos-helper/DesktopControl.swift` + `main.swift` | 原生 Swift 静态/并发审计 + 编译验收 | macOS Helper 原生层 | 读循环 `preempt` 与主线程 `clearAbort` 竞态、`Int32` 数值溢出崩溃、`mouseMoved` 锚点漂移 | PASS（修 Bug #12/#13/#14；`walla-helper` 编译通过） |

## 已发现并修复的 14 个真实生产 Bug

### 单模块并发验证（Wave A–D，8 个）
1. **Bug #1（`src/core/intervention-coordinator.ts` — `cancelPending`）**：只清理了 `approval` waiter，遗漏 `plan` 和 `user_input`，并发应答会写入冲突终态事件。已统一清理并 reject。
2. **Bug #2（`src/electron/window-topology.ts` — `handleSurface` / `summonCommand` / `attachCompanion`）**：`appHidden === true` 时仍强行 `companion.show()`。已统一补齐 `!this.appHidden` 守卫。
3. **Bug #3（`src/voice/voice-service.ts` — `#fail`）**：报错未清空 `#triggerMode` 和 `#target`，回 `idle` 后残留脏状态。已在 `#fail()` 置空。
4. **Bug #4（`src/voice/voice-service.ts` — `handlePlaybackEnded('error')`）**：进 `error` 态未调度 `#scheduleErrorClear()`，导致错误横幅永不收回。已统一走 `#fail()`。
5. **Bug #5（`src/voice/voice-service.ts` — `cancelCapture`）**：先设 `#phase = 'idle'` 再调 `#stopPlaybackInternal()` 导致漏清 `#activeTtsTier`。已同步置空。
6. **Bug #6（`src/screen/screen-capability.ts` — `#consume`）**：异步写盘后才删 `#staged`，并发 Run 双花同一张图并在回滚时误删已提交文件。已改为首个 `await` 前同步摘除。
7. **Bug #7（`src/screen/screen-capability.ts` — `commitRunAttachments` vs `rollbackRunAttachments`）**：并发回滚与提交时 `commit` 提前清空 `#pending`，导致磁盘永久泄漏孤儿 PNG。已改为先校验赢得 `#runEvents` 再删 `#pending`。
8. **Bug #8（`src/screen/screen-capability.ts` — `#restorePending`）**：回滚删盘后未清 `#runEvents`，后续 `commit` 假提交已删除文件。已在 `#restorePending` 内同步删除 `#runEvents`。

### 跨子系统耦合验证（Phase 1，3 个）
9. **Bug #9（`src/electron/window-topology.ts` — `setStealth`）**：`[ptt_start | stealth { stealth: false }]` 1 步并发反例显示 `setStealth(false)` 无条件重置 `passthroughRequested = true`，导致活跃 `voice_listening` 语音岛可见却鼠标穿透、无法点击。已改为退出隐身时按 `!voiceListeningActive && !drawerOpen` 决定穿透态（`--replay --twice` 通过）。
10. **Bug #10（`src/desktop/desktop-capability.ts` — `execute`）**：未先 `desktop_observe` 即调用 `desktop_click` 时，`#enterControl` 先占了前台互斥锁、开了哨兵并弹了急停条，随后 `#perform` 抛 `observation_required` 却未释放锁，导致竞争会话死锁超时且挂着僵尸急停条。已改为在 `#enterControl` 前先校验 `#mapPoint`，且新进入控制权的变更调用若失败则自动 `#release`。
11. **Bug #11（`src/desktop/desktop-capability.ts` — `#release`）**：双会话交接竞态下，前任会话 `s1` 在 `#enterControl` 失败后的晚到 `#release('s1')` 无条件调用 `#writeSentinel(false)`，直接关掉了已由新持有者 `s2` 开启的全局接管哨兵，使 `s2` 在无物理接管保护下注入键鼠。已改为仅当 `this.#sentinel.size === 0` 时关闭全局哨兵（`--replay --twice` 通过）。

### macOS 原生 Swift 辅助进程（Phase 3，3 个）
12. **Bug #12（`native/macos-helper/DesktopControl.swift` — `preempt` vs `clearAbort`）**：后台 stdin 读线程 `preempt()` 收到 `abort_desktop_control` 置位 `actionAborted = true` 后，主线程刚排队的 `handleClick`/`handleType` 入口调用 `clearAbort()` 会把抢占中止直接冲掉并继续注入键鼠。已改为 `pendingAborts` 计数器 + `completeQueuedAbort()`，`clearAbort()` 绝不覆盖在途 `abort_desktop_control`。
13. **Bug #13（`native/macos-helper/DesktopControl.swift` — `handleScroll` / `handleClick`）**：对外部 JSON 传入的 `Double` 直接做 `Int32(deltaY)`/`Int32(deltaX)`/`Int(clickCount)` 强转，遇到 `NaN`/`Infinity` 或超 `Int32` 范围会触发 Swift 运行时致命崩溃导致整个 helper 退出。已补 `isFinite` 校验与 `clampedInt32()` 安全夹紧。
14. **Bug #14（`native/macos-helper/DesktopControl.swift` — `handleSentinelEvent` `.mouseMoved`）**：每次 `hypot <= 16pt` 都覆写 `lastPointer = point`，60–120Hz 平滑移动鼠标时每帧位移 < 16pt 导致锚点随光标漂移全屏，永不触发 `user_takeover`。已改为保留首次物理位移锚点，累计位移超过阈值即刻触发接管。
