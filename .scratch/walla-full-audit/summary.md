# WALLA 全仓逐文件设计、安全与编码质量审计总览

- **基线版本**：`0eba8ad`（只读审计；未改动任何源码、测试或核心文档）
- **审计日期**：`2026-12-08`
- **产品定位基准**：[PRODUCT.md](../../PRODUCT.md)、[docs/requirements.md](../../docs/requirements.md)、[docs/architecture.md](../../docs/architecture.md)、[DESIGN.md](../../DESIGN.md)、[GLOSSARY.md](../../GLOSSARY.md)、[CODING_STANDARDS.md](../../CODING_STANDARDS.md)、[ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md)–[0004](../../docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)
- **覆盖校验**：**153 / 153 个非测试源码、原生代码、扩展、构建/工程脚本与配置文件（约 32.2k LOC）** 已全部从第 1 行通读至 EOF，并经自动化脚本校验 **0 遗漏、0 行数偏差**；同时核对 `@earendil-works/pi-coding-agent` / `@earendil-works/pi-ai` (`1.6.0`)、`app-builder-lib` / `@electron/osx-sign`、`@radix-ui/*` 底层契约。

---

## 一、切片报告索引与量化统计

### 1. 各切片逐文件审计报告

| 切片 | 负责模块 | 覆盖文件数 | 原始发现 (`P0/P1/P2/W3+`) | 报告链接 |
| --- | --- | --- | --- | --- |
| 01 | `src/pi/` + Pi SDK 1.6.0 `.d.ts` | 12 | `0 / 4 / 7 / 1` | [01-pi-runtime.md](./research/01-pi-runtime.md) |
| 02 | `src/core/` | 9 | `0 / 8 / 6 / 1` | [02-core-engine.md](./research/02-core-engine.md) |
| 03 | `src/storage/` | 7 | `0 / 5 / 4 / 2` | [03-storage-layer.md](./research/03-storage-layer.md) |
| 04 | `src/browser/` + `extensions/chromium/` | 11 | `0 / 3 / 5 / 1` | [04-browser-and-extension.md](./research/04-browser-and-extension.md) |
| 05 | `src/electron/` | 14 | `0 / 5 / 8 / 2` | [05-electron-host.md](./research/05-electron-host.md) |
| 06 | `src/screen/` + `src/voice/` + `native/macos-helper/` | 13 | `0 / 7 / 7 / 1` | [06-screen-voice-native.md](./research/06-screen-voice-native.md) |
| 07 | `src/renderer/{App,store,lib,hooks,styles,companion}/` | 28 | `0 / 5 / 5 / 1` | [07-renderer-companion-store.md](./research/07-renderer-companion-store.md) |
| 08 | `src/renderer/workbench/` | 8 | `0 / 6 / 5 / 1` | [08-renderer-workbench.md](./research/08-renderer-workbench.md) |
| 09 | `src/renderer/{settings,components}/` | 32 | `0 / 4 / 9 / 1` | [09-renderer-settings-components.md](./research/09-renderer-settings-components.md) |
| 10 | `scripts/`, `build/`, `.github/`, `.githooks/`, 根目录配置 | 19 | `0 / 5 / 6 / 1` | [10-scripts-build-ci.md](./research/10-scripts-build-ci.md) |
| **合计** | **全仓非测试文件** | **153** | **`0 / 52 / 62 / 12`（126）** | — |

### 2. 跨切片合议复核与去重总表

| 严重级 / 分桶 | 原始切片合计 | 复核与归并调整 | 去重后最终数量 | 说明 |
| --- | --- | --- | --- | --- |
| **P0（致命阻断）** | `0` | `—` | **`0`** | 全仓无当前阻断级 P0；核心加密/CSP/不关用户浏览器红线成立 |
| **P1（Bucket 1：立刻修）** | `52` | `-2` 同根合并 (`[S01-3+S02-5]`, `[S02-3+S06-5]`)，`-5` 降级至 P2 (`S02-6,S03-4,S03-5,S08-6,S10-5`)，`+2` 新跨层缺陷 (`[X-1],[X-2]`)；另吸收 3 项 P2 子问题 (`S01-5(attr)→S03-2`, `S09-11→S07-4`, `S09-7(unmount)→S07-5`) | **`47`** | 全部 52 项原始 P1 均经源码原文复核为真（**0 误报**） |
| **P2（Bucket 2：工程债务/打磨）** | `62` | `-1` 升并入 P1 (`S09-11→S07-4`)，`+5` 降级 P1，`-1` 同根合并 (`[S07-10+S08-11]`)，`+1` 新跨层缺陷 (`[X-3]`) | **`66`** | 含代码异味、超大模块、4×重复实现、假绿门禁与边界 UX |
| **W3+（Bucket 3：Wave 3–7 隐患）** | `12` | `0` | **`12`** | 当前不报错，但直接卡住 Wave 3/4/5/6/7 演进的结构陷阱 |
| **可执行发现总计** | **`126`** | 净 `-4` 合并 + `+3` 跨层新发现 | **`125`** | 另有 Bucket 4 沉淀 5 条工程护栏与故意延后边界清单 |

---

## 二、新发现的跨切片接缝问题（单切片视角不可见）

### `[X-1]` `[P1]` `[信任边界与配置隔离]` 任务内联模型选择器 `ComposerModelPicker` 每次切换都会覆盖全局 `data/pi/settings.json`
- **接缝链路**：`src/renderer/components/ComposerModelPicker.tsx:L20-L29,L94-L95` ↔ `src/electron/ipc-actions.ts:L156-L165` ↔ `src/pi/pi-host.ts:L96-L108` ↔ `src/core/workbench.ts:L260-L274`
- **事实证据**：`ComposerModelPicker` 即使传入了 `taskId`，仍拼接全局配置并调用 `selectModel({ ...settings, taskId })`；主进程 `ipc-actions.ts:L156-L165` 在调用 `lead.selectTaskModel(taskId, settings.agent)` 之前先执行了 `agentRuntime.configure(settings)` 写盘。
- **影响**：用户只是在某个任务里临时切换视觉模型或轻量模型，却静默改写了 `data/pi/settings.json` 的全局默认模型（影响 `Home` 与所有新建任务，违反 `docs/architecture.md:L66`「原任务显式切换模型……不批量改写其他任务」），并被全局 `configurationLocked` 锁死。
- **建议**：在 `ipc-actions.ts`（或独立 IPC 通道）严格分离「单任务切换模型」与「修改全局默认模型」，带 `taskId` 时只校验并更新目标 `Task` 及其会话。

### `[X-2]` `[P1]` `[功能失效 / 跨窗路由]` `PermanentChatView` 将 `VoiceInputButton` 硬编码为 `Home`，导致 `@task` / `独立任务` 语音被错派并清空目标
- **接缝链路**：`src/renderer/workbench/PermanentChatView.tsx:L181-L198,L337,L630-L636` ↔ `src/electron/host-app.ts:L764-L779,L901-L926`（对比 `src/renderer/companion/IslandDrawer.tsx:L213`）
- **事实证据**：`PermanentChatView.tsx:L337` 已算出 `activeDestination` 并把 `activeDestination?.id` 传给 `ComposerModelPicker`（`L636`），但 `L631` 却把 `VoiceInputButton` 硬编码为 `target={{ kind: 'home' }}`。
- **影响**：在专属对话页已选好 `@task` 或 `/task ` 模式时点麦克风，自动发送会把转录结果连同 `'permanent'` 暂存截图与网页目标直接发往 `Home`；若走草稿回填，`L186-L191` 还会清空 `targetId: null, todo: false` 并覆盖已有目的地。
- **建议**：对齐 `IslandDrawer.tsx:L213`，按选中目标传 `{ kind: 'task', taskId: target.id }`（对 `独立任务` 显式保留目标态或禁用引导），并在草稿回填时保持目的地一致。

### `[X-3]` `[P2]` `[语音交互 / 窗口焦点]` 非聚焦伴侣窗在 `transcribing` / 驻留 `error` 态丢失 `Escape` 取消路径，迟到 `native_stt_error` 可中断 TTS
- **接缝链路**：`src/electron/host-app.ts:L856-L884` ↔ `src/electron/window-topology.ts:L682-L699` ↔ `src/voice/voice-service.ts:L479-L490,L703-L705` ↔ `src/renderer/companion/IslandVoiceListening.tsx:L39-L46` ↔ `src/renderer/App.tsx:L121-L130`
- **事实证据**：`host-app.ts:L862-L864` 在语音离开 `'starting' | 'listening'` 进入 `'transcribing'` 或带 `action` 的 `'error'` 后即注销全局 `Escape` 热键；而灵动岛全程 `showInactive()` 不夺取焦点，导致后台软件聚焦时用户无法用 `Esc` 关闭未自动消失的错误/转写条。此外 `voice-service.ts:L480` 仅检查 `phase !== 'idle'`，未检查 `activeSttTier === 'native'`，迟到的原生识别错误会中断正在播报的 TTS。
- **建议**：在 `transcribing` 与粘滞 `error` 态保留可控的 `Escape` 取消路径（含主窗无 `action` 错误）；`handleNativeSttError` 校验 `activeSttTier === 'native'` 及有效采集阶段。

---

## 三、按决策分桶的去重问题全集（供 `/grill-with-docs` 逐项裁决）

### Bucket 1 — 立刻修（`0 P0`，`47 P1`）

> 均为当前 Wave 1–2 + Phase 2A 已运行代码底座中的真实缺陷、并发/异步代际竞态、隐私与信任边界漏洞、或高概率功能死锁。

#### A. 跨层主链路与状态一致性（5 项）
1. **`[X-1]`** `[P1]` `ComposerModelPicker` 按任务切模型却写盘覆盖全局 `data/pi/settings.json` — `ComposerModelPicker.tsx:L94-95`, `ipc-actions.ts:L156-165`
2. **`[X-2]`** `[P1]` `PermanentChatView` 将 `VoiceInputButton` 硬编码到 `Home`，劫持 `@task` / `独立任务` 语音与截图 — `PermanentChatView.tsx:L181-198,L630-636`, `host-app.ts:L764-779,L901-926`
3. **`[S01-3 + S02-5]`** `[P1]` `browserTarget` 上下文前缀拼接在 20,000 字边界消息前，撑爆 `agent_turn` / `pi-session.ts` 20,000 字上限并直接杀死 `resident-worker` — `workbench.ts:L431,L815`, `agent-protocol.ts:L7`, `pi-session.ts:L251`, `resident-worker.ts:L45-46` ([01](./research/01-pi-runtime.md), [02](./research/02-core-engine.md))
4. **`[S02-3 + S06-5]`** `[P1]` `abortWaiting` 与 `ScreenCapability.consumeForRun` 写盘期间并发执行 `restoreOnAbort`，抹掉 `#staged` 图片引用并残留磁盘 `screen-*` 文件 — `workbench.ts:L836-841,L679-688`, `screen-capability.ts:L201-222,L224-248` ([02](./research/02-core-engine.md), [06](./research/06-screen-voice-native.md))
5. **`[S03-2 + S01-5(attr)]`** `[P1]` `saved-session-usage.ts` 与 `pi-session.ts` 不从 `assistant` 消息更新模型归属，`selectTaskModel` 切模型后触发的 `compaction` / `branch_summary` 用量记错模型或丢账 — `saved-session-usage.ts:L103-112`, `pi-session.ts:L105-115` ([01](./research/01-pi-runtime.md), [03](./research/03-storage-layer.md))

#### B. Pi 运行时（3 项，[切片 01](./research/01-pi-runtime.md)）
6. **`[S01-1]`** `[P1]` `PiHost` 先 `await #stopBackgroundRefresh()` 再声明锁和 `#catalogEpoch`，导致被中止的后台刷新以 `aborted` 警告污染 `#catalog` 并使并发请求交错 — `pi-host.ts:L117-121,L147-149,L188-190,L249-251`, `pi-control-worker.ts:L106`, `pi-agent.ts:L239-244`
7. **`[S01-2]`** `[P1]` `PiHost.replyLogin` 拒绝所有空白 `text` 提示，阻断 GitHub Copilot（留空默认 github.com）与 Amazon Bedrock（按回车继续）等上游 SDK 认证流 — `pi-host.ts:L239`
8. **`[S01-4]`** `[P1]` `pi-session.ts` 三项 SDK 集成缺陷：① `transformContext` 在触发 `compaction` 后找不到 `EPHEMERAL_IMAGE_PLACEHOLDER` 导致临时图丢失或错挂历史轮；② `maxTurns` 把 SDK `auto_retry`（`maxRetries: 2`）与 overflow 续跑计入轮次上限；③ 不可恢复的 `stopReason === 'length'` 清除 `providerFailure` 把截断结果当成功返回 — `pi-session.ts:L177-184,L222,L230-238`

#### C. Core 引擎与存储层（7 项，[切片 02](./research/02-core-engine.md)、[切片 03](./research/03-storage-layer.md)）
9. **`[S02-1]`** `[P1]` `deleteTask` 隔离清理漏删 `data/browser-tasks/<sessionId>/browser-*.png` 截图与目录；`rollback()` 在 `finally` 无条件删隔离区；`recover()` 不清理崩溃残留 `.delete-quarantine/` — `workbench.ts:L621-640,L1045-1087`, `browser-peer.ts:L230`
10. **`[S02-2]`** `[P1]` `#evictOldestIdle` 在 `close()` 完成前先删 `#residents` 并吞错，触发 `#probeLingering` 自杀 `409`、跳过 `onExit` 清理及 `shutdown()` 漏等 — `workbench.ts:L164,L740-753,L985-998,L1095-1099`
11. **`[S02-4]`** `[P1]` `#runResident` 在 `signal` 中止检查、交付截图与 `screen.commit(turn.id)` 之前就将 `consumed.event` 写入 SQLite，失败回滚删文件后留下 `404` 死图事件 — `workbench.ts:L679-688,L870-879,L904`
12. **`[S02-7]`** `[P1]` `recoverAgentProcess` 匹配过时 `--goallead-pi`（实际 `--goallead-agent`）、在 `ps` 找不到 marker 时反推进程已死、失败不复查 `ESRCH`，且仅支持 POSIX `ps` — `process.ts:L20-28`, `host-app.ts:L399`
13. **`[S02-8]`** `[P1]` `submit_plan` 在 `minor` 非阻塞修订调用 `execute()` 前先发射 `phase: 'proposed'`，中止/失败后会永久留下假待办阻塞后续发送（`409`） — `task-interaction.ts:L46-50`, `agent-store.ts:L243`
14. **`[S03-1]`** `[P1]` `saved-session-usage.ts` 整文件 `readFile(file, 'utf8')` 读取 JSONL，多图会话超过 512 MiB 触发 `ERR_STRING_TOO_LONG` 永久锁死会话打开与崩溃恢复 — `saved-session-usage.ts:L75-92`
15. **`[S03-3]`** `[P1]` 失败/取消/中断的 Run 将 `agent.status` 置回 `idle`/`exited` 且 `result=null`，`workspace-view.ts` 忽略 `agent.action` 导致灵动岛两翼显示「尚未执行」 — `workspace-view.ts:L35-53`, `agent-store.ts:L206-207`, `IslandLiveWings.tsx:L23,L40,L58`

#### D. 浏览器桥接与 WebSocket（3 项，[切片 04](./research/04-browser-and-extension.md)）
16. **`[S04-1]`** `[P1]` 单条未认证 loopback socket 可连发 5 次不同 `browserId` 的 `pair_request`，占满配对槽位制造 `4008` DoS、断开泄漏待审记录并令多会话共享同一 `conn` — `browser-bridge.ts:L519,L534-537,L563-606`
17. **`[S04-2]`** `[P1]` `LoopbackWsServer` 的 `fail()` 与客户端 Close 帧提前调用 `emitClose()` 取消 `destroyTimer` 并移出连接表，半关闭 socket 泄漏 fd 并卡死 `close()` — `loopback-ws.ts:L247-279,L343-360`
18. **`[S04-3]`** `[P1]` `respondPairing` 在 `updateConfig` 落盘 `data/bridge.json` 后若期间配对超时、被拒、断连或关闭，只静默 `return` 却把凭证永久留在配置与 `pairedBrowsers` 中 — `browser-bridge.ts:L238-283`

#### E. Electron 宿主、语音链路与 Swift Helper（11 项，[切片 05](./research/05-electron-host.md)、[切片 06](./research/06-screen-voice-native.md)）
19. **`[S05-1]`** `[P1]` `HostApp.#closeResources()` 在可失败可重试的 `PiHost`/`BrowserBridge`/`Store` 关闭前就销毁并置空 Helper、Voice、快捷键、伴侣窗与托盘；`409` 阻止退出后宿主功能全死 — `host-app.ts:L534-619`
20. **`[S05-2]`** `[P1]` 拖拽唤醒区固定 `48px`，指针移入下方 ~92px+ 的「松手投喂给 WALLA」卡片时立即报出界，卡片在落手前塌缩 — `island-machine.ts:L4,L139`, `window-topology.ts:L663`, `companion.css:L340-345`
21. **`[S05-3]`** `[P1]` `setVoiceListeningActive(false)` 未复位 `passthroughRequested = true`，点击 `×`/`↑` 卸载按钮跳过 `pointerleave`，残留 720×560 透明拦截点击黑洞 — `window-topology.ts:L682-699`, `CompanionRoot.tsx:L159`
22. **`[S05-4]`** `[P1]` `startVoiceCapture` IPC 在 `schema.parse` 前改写 `#voiceCaptureSenderIsMain`，且在 `VoiceService` 判重前覆盖 `#pendingVoiceContext`/`#pendingVoiceOrigin`/`#voiceActiveRunId` 并唤醒灵动岛 — `host-app.ts:L764-779,L1046-1048`
23. **`[S05-5]`** `[P1]` `MacosHelperSupervisor.#detachChild()` 在子进程/管道尚未完全退出前剥离全部 `'error'` 监听，迟到 `EPIPE` 直接引发主进程未捕获崩溃 — `macos-helper.ts:L696-714,L782-795,L832-840`
24. **`[S06-1]`** `[P1]` `VoiceService` 的 `startCapture`、`cancelCapture`、`speakReply` 均在 `await` 后才更新 `#phase`/`#session`/`#playbackGeneration`，并发触发/取消/播报可错乱覆写状态 — `voice-service.ts:L180-198,L304-321,L327-341`
25. **`[S06-2]`** `[P1]` `VoiceService.handleAudioChunk` 在 `await pushPcm` 后缺少 `session` 与 `#phase === 'listening'` 守卫，迟到失败误触发 `#fail()` 覆盖新会话 — `voice-service.ts:L425-444`
26. **`[S06-3]`** `[P1]` `VoiceModelManager.#attempt` 缺少 `https:` 协议/重定向检查及流式/声明字节上限（含无 `body` 时无界 `arrayBuffer()`） — `voice-models.ts:L307-376`
27. **`[S06-4]`** `[P1]` `VoiceModelManager.cancelDownload` / `deleteModel` 未给 `tar` 传 `AbortSignal` 且不等 `download()` 收尾就清理临时目录，解压后也不再检 `aborted` 就 `rename` 覆盖安装 — `voice-models.ts:L88-92,L261-275,L377-406`
28. **`[S06-6]`** `[P1]` `WallaHelper` `AVSpeechSynthesizerDelegate` 未校验 `activeUtterance`，前句异步 `didCancel` 会中止后句 TTS；`stopPlayback` 空闲也会发射 `"interrupted"` — `native/macos-helper/main.swift:L433-441,L993-1006,L1119-1134`
29. **`[S06-7]`** `[P1]` `WallaHelper.handleCaptureConfigurationChange` 在 `captureMode == "none"` 时早退跳过 `audioEngine.reset()`，空闲插拔耳机/麦克风后下次录音直接报格式不匹配错误 — `native/macos-helper/main.swift:L927-932`

#### F. Renderer 状态、灵动岛、工作台与设置页（14 项，[切片 07](./research/07-renderer-companion-store.md)、[切片 08](./research/08-renderer-workbench.md)、[切片 09](./research/09-renderer-settings-components.md)）
30. **`[S07-1]`** `[P1]` `app-store.ts`：`reloadAll` 与 `runScopeSync` 异步乱序回写、`refreshTask` 刷普通任务时清掉 `inspectedArchivedId` 导致归档详情被裁、已删任务的 `submitted` 永不清理且清零不比对 `runId` — `app-store.ts:L226-326,L399-432,L447-457`
31. **`[S07-2]`** `[P1]` `IslandDrawer`：带图发送后芯片变成 `GOALLEAD_404` 不可删僵尸且让 `dirty` 保持 `true`；抽屉卸载未对称清零 `setCompanionDraftDirty(false)`；`workspace.busy` 时未禁用发送 — `IslandDrawer.tsx:L196,L400-403,L448-459,L920,L1091`, `app-store.ts:L555-566`
32. **`[S07-3]`** `[P1]` `IslandDrawer`：`voiceDrafts[0]` 队头阻塞后续任务语音草稿；`tabs.length > 0` 使「原附加网页已关闭」告警不可达；`409` 漏掉 `homeTask` 且错归因 `waiting` 任务；`blurTimer` 捕获陈旧 `dirty` — `IslandDrawer.tsx:L238-260,L304-315,L548-557,L930-1002`
33. **`[S07-4 + S09-11]`** `[P1]` `CompanionRoot` `hoveringRef` 切面后漂移；`App.tsx` 启动错与 `ErrorBoundary` 在伴侣窗铺满不透明全屏方框且未放行穿透；`ImageContextBar` 岛内大图弹窗遮罩变黑且压入刘海区 — `CompanionRoot.tsx:L129-154`, `App.tsx:L161-170`, `ErrorBoundary.tsx:L14-31`, `companion.css:L53-80`, `ImageContextBar.tsx:L221-225`
34. **`[S07-5 + S09-7(unmount)]`** `[P1]` `IslandQuickLook` 预览任务被归档/删除后卸载 `QuickLookView` 未清 `draftDirty` 且禁用 `Esc` 导致死锁；`escapeHint` 挤出底部微调框；无刘海胶囊模式抽屉高度 `100vh + 8px` 裁切底部 8px — `IslandQuickLook.tsx:L44,L61-89`, `QuickLookView.tsx:L42-48`, `companion.css:L234-237,L327-331,L717-724`, `island-drawer.css:L22`
35. **`[S08-1]`** `[P1]` `PermanentChatView` 无 `InterventionPanel`、停止/暂停及浏览器核对控件，但 `Home` 拥有全套工具且被侧栏与灵动岛排除，一旦进入等待/运行将永久死锁 `Home` — `PermanentChatView.tsx:L246-251,L343,L353-424,L638`
36. **`[S08-2]`** `[P1]` `TaskComposer` 语音填词与 `WorkbenchView` 伴侣交接修改草稿文本时未清理 `submissions.current[taskId]`，失败后重试发送旧正文或旧 `requestId` — `TaskComposer.tsx:L83-92,L136-145`, `WorkbenchView.tsx:L94-101`
37. **`[S08-3]`** `[P1]` `WorkbenchView` `localDraft` 缺少 `getTaskSubmission` 对账与 `VoiceInputButton`、先清草稿再 `refresh()`、切网页不换 `requestId`、首发失败改字复用 `operationId` 撞 `409` — `WorkbenchView.tsx:L155-206,L344-360`
38. **`[S08-4]`** `[P1]` `PermanentChatView` 与 `WorkbenchView` 在 `workspace.busy` 时静默吞掉 `Enter`；`PermanentChatView` 在切网页/取消独立任务时丢弃已创建的 `pending.taskId` 并保留 `/task ` 前缀 — `PermanentChatView.tsx:L112-115,L219,L482,L506-508,L634,L639`, `WorkbenchView.tsx:L156,L357`
39. **`[S08-5]`** `[P1]` 取消/切换 `'draft'` 或删任务不释放暂存图导致新任务串图及内存驻留；`TaskComposer` / `PermanentChatView` 在 `running` / `blocked` 时仍允许粘贴/拖入/移除芯片 — `WorkbenchView.tsx:L122-130,L149-153,L196-200`, `TaskComposer.tsx:L231-248,L257`, `PermanentChatView.tsx:L434-451`, `TaskSidebar.tsx:L394-403`
40. **`[S09-1]`** `[P1]` `ImageContextBar` 与 `ComposerModelPicker` 在卸载或预览图被外部移除时未调用 `onOpenChange(false)`，导致 `IslandDrawer` 的 `Esc` 收起永久锁死 — `ImageContextBar.tsx:L55-76,L219-249`, `ComposerModelPicker.tsx:L40,L64-71`, `IslandDrawer.tsx:L565`
41. **`[S09-2]`** `[P1]` `ModelUsageSection` 仅在 `replyProviderAuth` 成功时清空明文 `reply` 状态；取消/报错/切换供应商会把刚输入的 API Key 遗留到下一个明文输入框 — `ModelUsageSection.tsx:L66,L233-297,L385-396`
42. **`[S09-3]`** `[P1]` `VoiceSettingsSection` 忽略前置依赖 `vad-silero` 状态，导致下载期间 STT 卡片持续显示未安装（重复点报 `409`、无进度/取消按钮）及缺 VAD 时误报「本地模型已安装」 — `VoiceSettingsSection.tsx:L42-55,L96,L168-180,L199-277`
43. **`[S09-4]`** `[P1]` `normalizeBrowserUrl` 把 `localhost:3000` / `example.com:8080` 误判为已带 URI scheme，跳过 `https://` 补全导致合法带端口地址被拒 — `BrowserSection.tsx:L11-19`

#### G. 工程脚本、打包与权限收敛（4 项，[切片 10](./research/10-scripts-build-ci.md)）
44. **`[S10-1]`** `[P1]` `scripts/doctor.mjs` 硬编码读取旧 `GoalLead` userData 目录而不遵循 `profile-paths.ts` 的 `GoalLead → WALLA` 规则，且 `L408` 漏传 `platform` — `scripts/doctor.mjs:L29-35,L408`
45. **`[S10-2]`** `[P1]` `electron-builder.yml` `entitlementsInherit` 直接复用 `build/entitlements.mac.plist`，签名包会把麦克风 `device.audio-input`、W^X 绕过与签名豁免继承给沙盒 Renderer 等所有子进程 — `build/entitlements.mac.plist:L1-14`, `electron-builder.yml:L29-31`
46. **`[S10-3]`** `[P1]` `scripts/package-smoke.mjs` 仅读惰性初始化的 `workerStatus: 'idle'`，未在打包产物体内实际加载 `sherpa-onnx-node`、未断言 `helperStatus === 'ready'` / `helperSpeechAvailable` 与控制台错误、且写死 `mac-arm64` — `scripts/package-smoke.mjs:L12,L90-113`
47. **`[S10-4]`** `[P1]` `scripts/voice-e2e.mjs` 缺少 `dist/` 新鲜度校验；S13 因 `model_missing` 早退从未真正加载 `sherpa-onnx-node`；S11/S13 失败时泄漏子进程 — `scripts/voice-e2e.mjs:L63-68,L276,L380,L401-433`, `voice-worker.ts:L216-223`

---

### Bucket 2 — 值得修的工程债务 / 体验打磨（`66 P2`）

<details>
<summary>展开查看全部 66 项已核实 P2（按切片与跨层分组，含 5 项 P1 校准降级与 1 项新跨层发现 `[X-3]`）</summary>

- **Pi 运行时（7 项，[01](./research/01-pi-runtime.md)）**：
  - `S01-5`（余项）：`pi-session.ts:L218-245` 忽略 `compaction_*`/`auto_retry_*`/`summarization_retry_*` 状态推送且 `session.abort()` 缺少 `.catch()`。
  - `S01-6`：`resident-worker.ts:L25-28,L59,L73` 在 `agent_open` 途中 `close()` 提前退出且 `agent_error` 未截断 1000 字；`pi-session-worker.ts:L22` 在 `disconnect` 时同步触发 20ms 硬退出。
  - `S01-7`：`pi-host.ts:L90-95,L225,L242-247,L320-321,L337` `dismissAuth()` 竞态 `'cancelling'`、`#perform` 中止后仍 `send`、`shutdown()` 覆写单槽 `onExit`、`#saveSettings` 用固定 `.tmp` 非 `wx`。
  - `S01-8`：`pi-agent.ts:L165-191,L232-238,L292-295` 单供应商刷新仍强制拉 OpenAI OAuth 目录且 `probePiModel` 丢失 `error.cause`；`pi-auth.ts:L14-37` 漏匹配 Anthropic token 交换失败与 `Port \d+ is in use`。
  - `S01-9`：`pi-browser.ts:L42-44` 能力返回 `ok: false` 时未带 `isError: true`。
  - `S01-10`：`pi-contract.ts:L39-49,L64-72` `piWorkerOutputSchema` / `piCatalogSchema` / `piPromptSchema` 缺 `.strict()`。
  - `S01-12`：`pi-host.ts:L20-26` 复制弱化版密钥脱敏（漏 query token 等）；浏览器与协同提示语在 4 处重复。
- **Core 引擎（7 项，[02](./research/02-core-engine.md)）**：
  - `S02-6`（校准降级）：`intervention-coordinator.ts:L71-80,L97-114` `!live` 先同步 `#resume` 再同步落库回答事件（未合并入同一 SQLite 事务）。
  - `S02-9`：`task-interaction.ts:L39-51` 在 `invoke` 成功前就不可逆修改 `planId` / `revision`。
  - `S02-10`：`execution-scheduler.ts:L95-108` `resume()` 重置整段 `timeoutMinutes`、`handlers()` 异常前先设定时器、abort 后仍可重装定时器。
  - `S02-11`：`workbench.ts:L698-715,L774-782` 启动失败且 `close()` 失败时 `closing` 仍为 `false`，导致死 `Resident` 被复用。
  - `S02-12`：`workbench.ts:L166,L172-184` `#probeLingering()` 未 await 且缺存在性/关闭守卫与 `.catch()`。
  - `S02-13`：`logging.ts:L33,L40-54` 脱敏仅限 1–2 层、未清洗 `message`/`error`、未显式设日志 `0o600`。
  - `S02-14`：`workbench.ts:L35-36,L59,L95-96,L566-585` 绕过 `CapabilityHub` 硬耦合 `#screen` 与 `BrowserTargetContext`。
- **存储层（6 项，[03](./research/03-storage-layer.md)）**：
  - `S03-4`（校准降级）：`store.ts:L45,L59,L63` 未设 `PRAGMA busy_timeout=5000` 与 `synchronous=NORMAL`。
  - `S03-5`（校准降级）：`workspace-view.ts` / `agent-store.ts` / `workspace-store.ts` 存在 N+1 查询、全表扫描历史待办与重复 `eventsForRun`。
  - `S03-6`：`store.ts` / `agent-store.ts` / `workspace-store.ts` `catch` 中未检 `isTransaction` 直接 `ROLLBACK` 掩盖原始异常，且工具函数双份重复。
  - `S03-7`：`workspace-store.ts:L169-206` `usage().byTask` 对已重命名活跃任务仍展示插入时的旧 `task_title`。
  - `S03-8`：`agent-store.ts:L25-27,L196` `finishTurn()` 找不到 Run 时抛原始 `ZodError` 而非 `404 UserError`。
  - `S03-9`：`domain.ts:L5,L7-12,L68`、`saved-session-usage.ts:L15-22,L76-85`：`messageSchema` 缺 `.strict()`、`eventSchema.text` 缺 `.max()`、`usage` 缺 `.nonnegative()`、CRLF/空行兼容缺陷、`taskTitleSchema` 死导出。
- **浏览器与扩展（5 项，[04](./research/04-browser-and-extension.md)）**：
  - `S04-4`：`browser-bridge.ts` & `loopback-ws.ts` 无 `Origin` 头时绕过 `extensionOrigin` 锁定，超时/顶替无速率限制。
  - `S04-5`：`extensions/chromium/background.js` 顶层无条件唤醒保活闹钟覆写手动断开、`loadConfig()` 冷启动并发生成双 `browserId`、`debugger_attach` 断开竞态挂留调试黄条。
  - `S04-6`：`cdp-relay.ts` 取消排队命令泄漏 `runtimeEnabling`、未拦截 `Target.disposeBrowserContext`。
  - `S04-7`：`loopback-ws.ts` 续帧超限晚检、`browser-peer.ts` 缺 `mkdir`/PNG 校验、`browser-capability.ts` `targetSchema` 用 `.passthrough()` 且未检内部符号链接/归属。
  - `S04-8`：`extensions/chromium/popup.js` 无效端口静默回落 `37219` 且聚焦不提示；`openBrowserTabInputSchema` 缺 `safeUrl` 校验。
- **Electron 宿主（8 项，[05](./research/05-electron-host.md)）**：
  - `S05-6`：`window-topology.ts` `followCursor()` 忽略 `reduceMotion`，语音唤醒未迁移到光标所在屏。
  - `S05-7`：`window-topology.ts` 多入口切换遗留陈旧 `drawerOpen`/`hovering`/`commandTaskId`。
  - `S05-8`：`host-app.ts` `#syncVoiceHotkey()` 冲突时高频重试注册；`setCompanionHotkey` 同步阻塞等待 2s 超时的 Helper 权限探针。
  - `S05-9`：`ipc-actions.ts:L156-165` `selectTaskModel` 抛错后已写全局配置却漏发 `'agent'` 同步。
  - `S05-10`：`host-app.ts:L1225-1318` `loadURL()` 失败锁死窗口引用、缺少 `render-process-gone` 恢复、冷启动 `show()` 抢焦点。
  - `S05-11`：`host-app.ts:L311,L990-1000,L1194-1204` 空 `GOALLEAD_DEV_CSP_NONCE=""` 崩 CSP 头；`syncWorkspace(false)` 防抖而非节流导致高速流式期间 UI 饥饿。
  - `S05-12`：`handleCompanionEscape`/`'escape-hint'`/`reclampToDisplay`/`getStagedImages` 死代码、重复 `resolveBrowserTarget`、混用 `Date.now()`/`this.now()`、1,328 行 `HostApp` 职责过重。
  - `S05-13`：`macos-helper.ts:L364-395,L580-583` `playPcm()` 在 `await #requireReady()` 后推进代际竞态 `stopPlayback()`；重启重复下发语音热键。
- **语音、Helper 与跨层（8 项，[06](./research/06-screen-voice-native.md) + `[X-3]`）**：
  - `[X-3]`：非聚焦伴侣窗在 `transcribing`/粘滞 `error` 态丢失 `Escape` 关闭路径；`handleNativeSttError` 未判 `activeSttTier === 'native'`。
  - `S06-8`：`main.swift:L512-525` 用通用 `.option` 掩码导致左右 Option 同按时卡死对讲。
  - `S06-9`：`main.swift:L52,L56,L873-964` 启动失败漏取消 `recognitionTask`、CoreAudio tap 线程写 stdout 且无锁读写 `lastLevelEmit`、死属性 `audioConverter`、正常停麦丢弃 `<3200` 字节尾音。
  - `S06-10`：`voice-service.ts:L582-596` `#applyVadState` 忽略短促噪点后的 `'silence'` 致 `hands_free` 卡满 60s。
  - `S06-11`：`voice-service.ts:L370-423` `vad-silero` 进度/取消未透传给 STT 卡片、`deleteModel` 先卸载后取消、`hands_free_toggle` 忽略 `'starting'`。
  - `S06-12`：`voice-worker.ts` `initStt` 调用 `releaseModels()` 每轮驱逐已缓存的 147MB Kokoro TTS。
  - `S06-13`：`voice-worker-client.ts` 空闲 `shutdown` 30s 等待期间 `#worker` 仍可被复用并在收尾被杀；旧 worker 坏帧拒绝新请求。
  - `S06-14`：`voice-models.ts` 启动未清理 `.tmp-*`/`.old-*`、缺 `tar -tf` 预检与硬链接检测、未处理同名嵌套根目录 `foo/foo`。
- **渲染层伴侣、Store、工作台与设置（18 项，[07](./research/07-renderer-companion-store.md)、[08](./research/08-renderer-workbench.md)、[09](./research/09-renderer-settings-components.md)）**：
  - `S07-6`：`app-store.ts` `lastErrorScope` 与 `lastError` 失同步、`retryLastError` 缺卸载守卫、活跃 `taskDetails` 与删任务后的 `screenshotCache` 不淘汰。
  - `S07-7`：`App.tsx` `resetTask` 不关 QuickLook、语音 `Esc` 忽略无 `action` 错误、全局快捷键未避开模态框、`runBootstrap` 与 `useCopyFeedback` 缺卸载检查。
  - `S07-8`：`IslandLiveWings` `waiting` 亮绿点/未按 `updatedAt` 排序/无刘海右翼挤占；`IslandVoiceListening` 缺系统 `prefers-reduced-motion` 与 `starting` 禁用；`IslandDropZone` MIME/计数不准；`IslandHoverPeek` 吞错；`IslandDrawer` `tasks` 页仍接收拖放粘贴；`IslandApprovalCard` 拉取无用 `taskDetails` 且表单缺 IME 守卫。
  - `S07-9`：`WallaBuddySvg` 隐藏态仍触发重渲染；`.buddy-eye-lid` 缺 `transform-box: fill-box` 导致眨眼下坠。
  - `S07-10 + S08-11`：`IslandDrawer.tsx`（1,113 行）过重；4 处重复粘贴/拖放、`browserChoices`、`relativeTime` 与提交对账；死导出 `clearVoiceDraft` 与 4 组死 CSS 类。
  - `S08-6`（校准降级）：`TaskSidebar.tsx` 方向键顺序与分组不符且抢重命名框、未按 FIFO 排序、归档搜索缺口与并发风暴、拖拽监听卸载泄漏、重命名缺 160 字/IME 守卫、删除报错被弹窗遮住、行操作缺 `group-focus-within`。
  - `S08-7`：`PermanentChatView` `@` 无匹配按回车误发送、未清 120ms `blur` 定时器、缺 `onCompositionEnd` 与自动滚动、`messageBaseline: 0` 错判、`voiceHint` 不清。
  - `S08-8`：`ExecutionTimeline` `waiting` 态显示活跃进度条、失败显示绿勾、空文本/ephemeral 事件漏展示；`TaskDetail` 滚屏不追事件增长、`AlertDialogAction` 删除前关窗、改名缺 IME 守卫。
  - `S08-9`：`InterventionPanel` 缺 `paused`/归档核对守卫、带选项 `input` 拒提、胶囊不可反选、缺 4000 字/IME 拦截、错误态不可关闭。
  - `S08-10`：`WALLA 常驻对话` / `Permanent` / `待办` 残留词汇违反 `GLOSSARY.md`。
  - `S09-5`：`SettingsView` / `ModelUsageSection` 忽略 `modelTaskId` 提示与回显、脏草稿保留已断连供应商、缺省值下拉空白。
  - `S09-6`：`ModelUsageSection`（782 行）`testProviderConnection` 缺并发锁与代际、用量快捷日期缺 `disabled={busy}`、`loadUsage` 缺序列守卫。
  - `S09-7`（余项）：`QuickLookView` 缺客户端 `4000`/`20000` 字数拦截。
  - `S09-8`：`VoiceSettingsSection`/`HotkeyCompanionSection` 在 `!voiceState` 时可点且并发保存覆盖；`VoiceInputButton` 静默吞错。
  - `S09-9`：`ScreenSettingsSection` `refresh()` 缺序列/卸载守卫且 `saving` 时可刷新覆盖。
  - `S09-10`：`SafeMarkdown`/`BrowserSection` 缺 `navigator.clipboard?.writeText` 守卫并漏清 `setTimeout`；`Message` 忽略复制失败且空用户消息可点复制。
  - `S09-12`：`SettingsView` 留有漂移色 `rgba(224,138,26,0.16)` 及浅色对比度不足的 `#8A9BB0`/`#5B93D6`。
  - `S09-13`：`ui/*` 15 个未使用导出、`Alert` 圆角与 `--danger-border` 不一致、`Progress` ARIA 未钳位、`BrowserContextPicker` 缺 `focus-visible` 环。
- **脚本、护栏与 CI（7 项，[10](./research/10-scripts-build-ci.md)）**：
  - `S10-5`（校准降级）：`.github/workflows/ci.yml` 的 `macos-latest` 任务未跑 `check`/`build`/`voice-worker`/`companion-window`/`package:smoke`。
  - `S10-6`：`electron-builder.yml` 把重复的 `dist/native/walla-helper`（及 `.DS_Store`）打入 `app.asar`。
  - `S10-7`：`package.json` 含未使用的 `@tanstack/react-query`、`playwright` 未锁死小版本、描述仍为旧 `Browser Agent`。
  - `S10-8`：`scripts/oauth-page.mjs` 用户可见文案仍写 `CodeLead` 且 `escapeHtml` 未强转字符串；`check-pi-sdk.mjs` 正则只抓第 1 个哈希。
  - `S10-9`：`check-ui-guardrails.mjs`（`./../`、`export *`、`sherpa-onnx-*`、`dist/` 缺失跳过）与 `check-pi-sdk.mjs` 存在正则/别名盲区。
  - `S10-10`：`scripts/ui-smoke.mjs` `finally` 漏关 Electron、未还原 `tasks:send` stub、仅 1/7 设置页校验 `.settings-content` 横向溢出。
  - `S10-11`：`tsconfig.json` `scripts/**/*.ts` 匹配 0 个文件，10 个 `.mjs` 脚本零类型检查；`test/` 非递归扫描。

</details>

---

### Bucket 3 — Wave 3–7 交接隐患（`12 W3+`）

> 以下项在当前单任务 + `Home` 伪装为 `Task` 的架构下暂不报错，但会在 Wave 3–7 演进时直接形成阻断或灾难风险，须在对应波次设计前先解耦。

1. **`[S01-11]`（Wave 3–5）**：`pi-session.ts` 与 `agent-skills.ts` 在系统提示词硬编码 `Browser Agent`、`BROWSER_AGENT_TOOL_IDS` 与 `BROWSER_AGENT_SKILL_IDS`，将遗漏后续 Screen/文件/命令/MCP 工具和动态 `Skill`。
2. **`[S02-15]`（Wave 3–6）**：`Workbench.#maxResidents = 4` 把等待态也占满槽位将阻断 Wave 6 不限并发；`CapabilityHub.formatContextPrompt` 首个命中即返回会丢弃多源 `Context`；`peerResultSchema` 拒绝无返回值的 `ok: true` 能力；`BrowserCapability.resolveArtifactPath` 早抛阻断多适配器轮询。
3. **`[S03-10]`（Wave 6 `v8→v9`）**：`Store` 在开启 `BEGIN IMMEDIATE` 前已锁定 `PRAGMA foreign_keys=ON`（事务内无法关闭），Wave 6 重建表若直接 `DROP`/`RENAME` 将触发外键失败或 **`ON DELETE CASCADE` 静默清空历史记录**；同时 `targetVersion` 未校验整数。
4. **`[S03-11]`（Wave 3/5/6）**：`browserAgentSnapshotSchema` 锁死 `'Browser Agent'`、20 工具上限与 4 技能元组；`recordUsage()` 强绑定 `workspace_tasks` 导致 `Home` 脱离后用量记账 404；`storage`↔`core` 存在循环类型导入隐患。
5. **`[S04-9]`（Wave 3/6/7）**：扩展与桥接缺少 `(browserId, tabId)` 排他租约、后台不抢焦点 `WALLA` 标签组选项、仅 WALLA 创建的临时标签追踪集合，以及 Wave 7 改名对旧 `codelead-bridge-keepalive` 闹钟的清理。
6. **`[S05-14]`（Wave 3/6）**：`HostApp` 用单标量 `#voiceActiveRunId`/`#pendingVoiceContext`/`#pendingVoiceOrigin` 跟踪语音发送，且在 3 处各自创建 `'新对话'`/`'WALLA 常驻对话'`/`'WALLA · 专属对话'` `Home` 实例，会在并发拆任务与独立 `Home` 后立即失效。
7. **`[S05-15]`（Wave 4）**：全局 `'Escape'` 语音热键与硬编码 `desktopControlActive: false` 缺少统一宿主机热键仲裁器，Wave 4 接入 `Option+Esc` 急停条前需收口。
8. **`[S06-15]`（Wave 7+）**：`ScreenCapability.dispose()`/`shutdown()` 未接入 `Workbench.shutdown()` 清理 30 分钟定时器；`resolve('/', ...)` 绑定 POSIX 路径语义。
9. **`[S07-11]`（Wave 3/6）**：`app-store.ts` 每 `scope` 仅保留单个 `submitted` 槽位，连续并发发起多任务时后者会覆盖前者导致图片对账丢失；`selectWorkTasks` / `IslandDrawer` 强绑 `homeTaskId` 与全局单锁假设。
10. **`[S08-12]`（Wave 3/6）**：`WorkbenchView.taskReferenceIds` 仅存内存重启即失、两步创建 `Home` 竞态、工作台全局 `workspace.busy` 门禁直接阻断 Wave 3/6 并发。
11. **`[S09-14]`（Wave 3/6）**：`QuickLookView` 按全局 `workspaceBusy` 禁用微调；`ModelUsageSection` 在 `workspace.tasks` 中混排 `homeTask` 且通过全局配置中转 `modelTaskId`。
12. **`[S10-12]`（Wave 7）**：`build-macos-helper.mjs` 单架构编译 + 宿主机绑定的 `sherpa-onnx-*` 原生依赖阻塞 universal/x64 打包；`electron-builder.yml` 与 4 个烟测/诊断脚本深度耦合 `GoalLead`/`com.goallead.app` 标识。

---

## 四、Bucket 4 — 故意保留的阶段权衡与建议沉淀的工程规则

### 1. 已核实并故意延后 / 保持现状的项（不作为当前缺陷修改）
- **Wave 7 物理品牌/协议重命名占位**：`window.goallead`、`com.goallead.app`、`GoalLead.app`、`GOALLEAD_*`、`GOALLEAD_BRIDGE_PORT`、`codelead-bridge-keepalive` 均按路线图留至 Wave 7 统一迁移。
- **已拍板待实施波次功能**：`Paraformer` 流式识别、Tier 2 云端语音、`SpeechTranscriber`（macOS 26+）、`ScreenCaptureKit`/`AXUIElement` 静默看屏与桌面操控（Wave 3–4）、`IslandReservedSlots` 占位、`UpcomingCapabilitySection` 预告、本地无签名包 `identity: null`、`ui/switch.tsx` 复用 `@radix-ui/react-checkbox`。

### 2. 建议沉淀进 `CODING_STANDARDS.md` / 机械护栏的新纪律
1. **`await` 前置抢占与双向代际核对原则**（源于 `S01-1, S02-3/S06-5, S04-3, S05-13, S06-1, S06-2, S06-4, S07-1`）：所有异步状态机/互斥操作必须在第一个 `await` 之前同步抢占锁、递增代际并置入过渡态；每个 `await` 返回后须复核 `generation === current && !aborted` 再改写状态或落盘。
2. **统一 Composer 与「按任务隔离模型」契约**（源于 `[X-1], [X-2], S07-2, S07-10+S08-11, S08-2..5`）：4 个输入表面必须共享同一份粘贴/拖放、网页选择、`getTaskSubmission` 对账与 `Home` 解析实现；按任务切模型禁止顺带覆盖全局 `data/pi/settings.json`。
3. **灵动岛透明画布与卸载对称纪律**（源于 `S07-4, S07-5, S09-1, S09-11`）：伴侣窗全部错误兜底、弹窗与气泡必须留在 `.companion-root` 体系内、遵守透明背景与 `--island-safe-top` 约束，并在卸载/数据源消失时无条件复位 `draftDirty` 与弹层 `open` 标记。
4. **子进程最小权限与真原生装包门禁**（源于 `S10-2..5, S10-9..11`）：分离 `entitlementsInherit` 剥夺渲染器麦克风与 W^X 豁免；要求 `package:smoke`、`voice-e2e` 与 macOS CI 实际触发 `sherpa-onnx-node` + `walla-helper` 启动链路。
5. **架构文档真实性同步**（源于切片 05/06/10）：更新 `docs/architecture.md:L16`（IPC invoke 数量由 `68` 同步为 `69`）与 `docs/architecture.md:L85` / `docs/adr/0004:L31`（CN 镜像说明与代码实际的 `gh-proxy.com` 对齐）。

---

## 五、下一步建议路径

1. **直接进入 `/grill-with-docs`（推荐）**：以本报告的 **47 项 P1** 与 **3 项跨层接缝 `[X-1..X-3]`** 为输入，在一个连续会话里拍板定级（哪些立刻进修复包、哪些降级合并、哪些留给 Wave 3–7），随后在同一上下文流中无缝运行 `/to-spec` → `/to-tickets` → `/implement-spec`。
2. **针对重灾模块补跑架构深化体检（可选）**：本轮暴露出 `IslandDrawer.tsx`（1,113 行）、`HostApp`（1,328 行）、`Workbench`（1,107 行）、`ModelUsageSection.tsx`（782 行）与 4 套重复 Composer 存在显著浅模块与重复债务，可先对这些对象跑一次 `/improve-codebase-architecture` 出图再拆票。
3. **对复杂并发点先建红绿复现环（可选）**：如 `S01-4`（Compaction 后临时图与重试计次）、`S06-1/S06-6/S06-7`（语音状态机与 Swift Helper 音频热插拔）、`S02-3+S06-5`（看屏写盘中途 Abort），修前可单点走 `/diagnosing-bugs` 先锁死可复现失败测试。
