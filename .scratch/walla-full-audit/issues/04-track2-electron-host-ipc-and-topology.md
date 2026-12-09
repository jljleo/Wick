# 04: Track 2 — Electron 宿主、第 70 IPC `[X-1]` 后端与拓扑修复

**What to build:** 落地 `[X-1]` 后端隔离（新增第 70 个 invoke 通道 `selectTaskModel` 并将 `selectModel` 收窄为纯全局配置，消除 `S05-9`）；修复 `HostApp.#closeResources()` 在可重试关闭失败前就销毁 Helper/托盘/热键/语音的不可逆破坏；实现 `S05-2` 双态迟滞拖拽唤醒区与 `setVoiceListeningActive(false)` 穿透恢复；修复 `startVoiceCapture` 并发覆盖与参数解析前改状态、`MacosHelperSupervisor` 剥离错误监听引发崩溃与 `playPcm` 代际竞态、`followCursor` 遵守 `reduceMotion`、多入口陈旧状态清理、窗口 `loadURL` 失败/崩溃恢复与冷启动不抢焦点、空 `GOALLEAD_DEV_CSP_NONCE`、节流 `syncWorkspace` 以及 `[X-3]` 宿主 `Escape` 覆盖。

**Blocked by:** 03

**Status:** done

**Item IDs covered:** `[X-1]` (后端 + 最小编译对齐), `S05-1`, `S05-2`, `S05-3`, `S05-4`, `S05-5`, `S05-6`, `S05-7`, `S05-9` (随 `[X-1]` 消解), `S05-10`, `S05-11`, `S05-13`, `[X-3]` (宿主侧)

**Scope & file ownership:**
- **Owned files/dirs:** `src/pi/pi-host.ts` (`normalizeModelSelection`), `src/electron/contract.ts`, `src/electron/ipc-manifest.ts`, `src/electron/ipc-actions.ts`, `src/electron/host-app.ts`, `src/electron/island-machine.ts`, `src/electron/window-topology.ts`, `src/electron/macos-helper.ts`, `src/renderer/components/ComposerModelPicker.tsx` (仅 Track 2 编译对齐调用 `selectTaskModel`), `src/renderer/settings/ModelUsageSection.tsx` (同上最小编译对齐), `test/ui/helpers/fake-bridge.ts`, `test/electron-ipc-channels.test.ts`, `test/electron-ipc.test.ts`, `test/window-topology.test.ts`, `test/macos-helper.test.ts`, `test/companion-window.test.ts`
- **Untouched areas:** `src/electron/csp.mjs`; 保留 `S05-12` 大拆分与 `reclampToDisplay`/`getStagedImages`（P2-C）及 `S05-8`（P2-C）；`handleCompanionEscape` 死代码清理留给 Track 3 Ticket 06（随 `S07-10`）

**Canonical contracts:**

```ts
// src/electron/ipc-manifest.ts (69 -> 70 invoke methods)
selectModel: { channel: 'agent:model', packArgs: 'single', syncScope: 'agent' },
selectTaskModel: { channel: 'tasks:model', packArgs: 'single', syncScope: 'workspace' },

// src/electron/contract.ts
selectModel(input: AgentModelSettings): Promise<AgentState>;
selectTaskModel(input: PiModelSelection & { taskId: string }): Promise<TaskSummary>;

// src/electron/island-machine.ts (Q9 ①)
// 未唤醒：ISLAND_DRAG_WAKE_HEIGHT = 48
// dragInWakeZone = true：当前活跃屏扩展至 Math.max(136, Math.round(safeAreaTop) + 100)
```

**Acceptance criteria:**
- `[X-1]` & `S05-9`：`IPC_MANIFEST` 共 70 个唯一 invoke 通道，`selectTaskModel` 严格校验 `taskId` 与非空模型且仅更新目标 `Task`/`agents`/`task_participants`，绝不写盘 `data/pi/settings.json`、不受其他运行中任务或 `configurationLocked` 阻塞；`selectModel` 不再接受 `taskId`。
- `S05-1`：`HostApp.#closeResources()` 先运行可失败/可重试的静默收尾（`lead.shutdown`、`agentRuntime.shutdown`、`browserBridge.close`、`store.close`），仅在全部成功后才销毁 `voice`/`voiceModelManager`/`helper`/`companion`/`tray`/热键/OS 监听；返回 `409` 后宿主全部功能仍完整存活。
- `S05-2` & `S05-3`：拖拽进入唤醒区后活跃屏唤醒区扩至覆盖投放卡片，离区/松手立即缩回 `48px`；`setVoiceListeningActive(false)` 且 `!drawerOpen` 时主动置 `passthroughRequested = true` 并同步 `applyMousePassthrough()`。
- `S05-4` & `[X-3]`(宿主)：`startVoiceCapture` 按每次调用元信息传递 `senderIsMain`（不在 `schema.parse` 前改共享字段），并在 `voice.isCapturing()` 为真时拒绝覆写 `#pendingVoiceContext`/`#pendingVoiceOrigin`/`#voiceActiveRunId`；`#syncVoiceEscapeShortcut` 在 `transcribing` 与非主窗聚焦时的语音 `error` 态保持 `Escape` 取消路径。
- `S05-5`, `S05-6`, `S05-7`, `S05-10`, `S05-11`, `S05-13`：`#detachChild` 为进程与流保留无害 `'error'` sink；`followCursor` 遵守 `reduceMotion`、`setVoiceListeningActive(true)` 迁移到光标所在屏；切入各表面对称清理陈旧 `hovering`/`commandTaskId`/`drawerOpen`；`loadURL` 失败与 `render-process-gone` 清理指针并恢复穿透；冷启动 `focusMain` 为 false 时走 `showInactive()`；`GOALLEAD_DEV_CSP_NONCE=""` 回退随机 UUID；`syncWorkspace(false)` 采用尾随节流而非无限防抖；`playPcm` 在 `await #requireReady()` 前推进 `#playbackGeneration` 且消除重复下发语音热键。

**Verification commands:**
- `node --test test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/window-topology.test.ts test/macos-helper.test.ts test/companion-window.test.ts`
- `npm run check`
