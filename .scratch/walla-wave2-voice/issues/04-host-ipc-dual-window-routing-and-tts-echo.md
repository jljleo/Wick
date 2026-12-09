# 04: `HostApp` / `IPC_MANIFEST` / `DualWindowController` 全链路接线与 Store 状态订阅

**What to build:** 将 `VoiceService`、Swift Helper `native_speech` 端口与 `VoiceWorkerClient` 完整接入 `HostApp`、`DualWindowController`、`Workbench` 与 `IPC_MANIFEST`，打通双热键分离、`voice_listening` 优先级 2 仲裁、全局热键固定发往 `Home` vs 显式按钮定向发往 `Task`、回复完成触发确定性「以声回声」与新交互打断，并接通 Preload、前端 Store 订阅与 `fake-bridge` 测试桩。

**Blocked by:** `01: 语音契约、独立配置持久化与 VoiceService 编排内核`, `02: Swift Helper native_speech 扩展与统一 macOS 音频 I/O`, `03: 隔离 voice-worker（utilityProcess + sherpa-onnx-node 本地推理）`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files/dirs:** `src/electron/ipc-manifest.ts`, `src/electron/ipc-actions.ts`, `src/electron/contract.ts`, `src/electron/preload.ts`, `src/electron/host-app.ts`, `src/electron/main.ts`, `src/electron/window-topology.ts`, `src/electron/island-machine.ts`, `src/core/workbench.ts`, `src/renderer/store/app-store.ts`, `test/ui/helpers/fake-bridge.ts`, `test/electron-ipc.test.ts`, `test/electron-ipc-channels.test.ts`, `test/window-topology.test.ts`
- **Untouched areas:** `src/electron/csp.mjs`, `src/storage/*`, `src/renderer/companion/*`, `src/renderer/workbench/*`, `src/renderer/settings/*`, `electron-builder.yml`

**Canonical contracts:**

```ts
// Declarative IPC additions in IPC_MANIFEST (zero banned words: no cdp/debugger/close/remove)
// Methods:
//   getVoiceState:               { channel: 'voice:get-state',               packArgs: 'none' }
//   setVoiceSettings:            { channel: 'voice:set-settings',            packArgs: 'single' }
//   startVoiceCapture:           { channel: 'voice:start-capture',           packArgs: 'single' }
//   stopVoiceCapture:            { channel: 'voice:stop-capture',            packArgs: 'none' }
//   cancelVoiceCapture:          { channel: 'voice:cancel-capture',          packArgs: 'none' }
//   stopVoicePlayback:           { channel: 'voice:stop-playback',           packArgs: 'none' }
//   downloadVoiceModel:          { channel: 'voice:download-model',          packArgs: 'single' }
//   cancelVoiceModelDownload:    { channel: 'voice:cancel-model-download',   packArgs: 'single' }
//   deleteVoiceModel:            { channel: 'voice:delete-model',            packArgs: 'single' }
//   requestVoicePermission:      { channel: 'voice:request-permission',      packArgs: 'none' }
//   openVoicePermissionSettings: { channel: 'voice:open-permission-settings', packArgs: 'single' }
//
// Push events in IPC_EVENTS:
//   voiceState:          'voice:state'            // payload: VoiceStateSnapshot
//   voiceTranscriptDraft: 'voice:transcript-draft' // payload: { text: string; target: VoiceTarget; reason: 'review' | 'send_failed'; error?: string }

// Extended SETTINGS_SECTIONS in src/electron/window-topology.ts:
//   add 'voice' under WALLA capabilities (between 'screen' and 'local-files')
```

- [ ] `IPC_MANIFEST`、`preload.ts`、`contract.ts` 与 `ipc-actions.ts` 实现新增 11 个语音方法与 2 个推送事件的精确双射；全部入参经 Zod `.strict()` 校验；`test/electron-ipc-channels.test.ts` 保持 100% 双射与禁用词检查全绿
- [ ] `DualWindowController` 与 `island-machine.ts` 接入真实 `voiceListeningActive`（来自 `VoiceService` 处于 `starting`/`listening`/`transcribing`）：`voice_listening` 占据优先级 2（压过 `input`/`approval`/`delivery`/`live_tasks`/`hover_peek`/`idle`，让位给 `desktop_control`），在 `stealth: true` 时按语音热键自动退出隐身展示 `voice_listening`，并在 `voice_listening` 期间保持命中区可交互（`↑`/`×` 可点）
- [ ] 双热键与目标归属集成：`Alt+Space` 保持唤出文字抽屉不变；`voiceHotkey` 为修饰键时同步至 Swift Helper，为组合键时经 `globalShortcut` 注册（含与 `hotkey` 同键冲突拒绝）；全局语音热键一律触发 `target: { kind: 'home' }`；显式 IPC `startVoiceCapture({ target: { kind: 'task', taskId } })` 投递至该 `Task`
- [ ] 语音提交与「以声回声」闭环：识别完成后若 `autoSendAfterTranscription: true`，宿主直接把文本（及已暂存图片/网页 `Context`）发往目标会话并记录该活跃 `Run` 的内存态 `origin: 'voice'`（不修改 SQLite v8）；若发送失败（如未配置模型）或 `autoSendAfterTranscription: false`，推送 `voice:transcript-draft` 回填输入框草稿不丢字；`origin === 'voice'` 的 `Run` 正常完成时自动调用 `VoiceService.speakReply(finalMarkdown)`，文字轮次（`origin === 'text'`）全程静音；新语音触发、调用 `sendTaskMessage` 或 `stopVoicePlayback` 立即打断播报
- [ ] `HostApp.start()` 半途失败回滚与 `HostApp.shutdown()` 对称释放语音采集、播放、`VoiceService` 下载任务与 `voice-worker`；严守 `src/electron/csp.mjs` 零改动、`data/pi/` 与 `usage_records` 零触碰
- [ ] `useAppStore` 接入 `voiceState` 与 `voice:state` / `voice:transcript-draft` 订阅，`test/ui/helpers/fake-bridge.ts` 补齐全部新方法的类型安全默认桩，确保既有 UI 测试全部编译通过且全绿
- [ ] Verification commands pass: `npm run check && npm run build && node --test test/electron-ipc.test.ts test/electron-ipc-channels.test.ts test/window-topology.test.ts && npm run test:ui`
