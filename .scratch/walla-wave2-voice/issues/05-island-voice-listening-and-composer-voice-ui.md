# 05: 灵动岛 `voice_listening` 活态与全入口麦克风/播报打断交互

**What to build:** 将灵动岛的语音占位替换为真实的 `voice_listening` 活态（双形态物理刘海避让、实时音量琥珀声波、`↑` 提前提交、`×`/`Esc` 取消、播报静音打断），并同步接通灵动岛悬停轻控台、抽屉三段式底栏以及主工作台 `Home` / `Task` 详情输入框旁的麦克风与「识别后先核对」草稿回填，实现全入口一致的语音交互体验。

**Blocked by:** `04: HostApp / IPC_MANIFEST / DualWindowController 全链路接线与 Store 状态订阅`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files/dirs:** `src/renderer/companion/IslandVoiceListening.tsx`, `src/renderer/companion/IslandReservedSlots.tsx`, `src/renderer/companion/CompanionRoot.tsx`, `src/renderer/companion/IslandHoverPeek.tsx`, `src/renderer/companion/IslandDrawer.tsx`, `src/renderer/companion/companion.css`, `src/renderer/components/VoiceInputButton.tsx`, `src/renderer/workbench/PermanentChatView.tsx`, `src/renderer/workbench/TaskComposer.tsx`, `test/ui/voice-companion.test.tsx`, `test/ui/companion.test.tsx`
- **Untouched areas:** `src/renderer/settings/*`, `src/electron/*`, `src/voice/*`, `native/*`, `electron-builder.yml`, `scripts/*`

**Canonical contracts:**
- Consumes `useAppStore(s => s.voiceState)` and `getDesktopApi()` voice methods from Ticket 04 (`startVoiceCapture`, `stopVoiceCapture`, `cancelVoiceCapture`, `stopVoicePlayback`, `openVoicePermissionSettings`, `openMainWindow({ view: 'settings', section: 'voice' })`).
- Subscribes to `voice:transcript-draft` via `useAppStore` so `target.kind === 'home'` populates the active `Home` composer (Island chat tab or Main Workbench `Home`) and `target.kind === 'task'` populates the matching `Task` composer without overwriting unrelated tasks.
- Target routing rule enforced by UI entrypoints:
  - `IslandHoverPeek` mic button → `{ target: { kind: 'home' }, triggerMode: 'hands_free' }`
  - `IslandDrawer` bottom-bar mic button → `{ target: attachedTask ? { kind: 'task', taskId: attachedTask.id } : { kind: 'home' }, triggerMode: 'hands_free' }`
  - `PermanentChatView` (`Home`) mic button → `{ target: { kind: 'home' }, triggerMode: 'hands_free' }`
  - `TaskComposer` (`Task` detail) mic button → `{ target: { kind: 'task', taskId }, triggerMode: 'hands_free' }`

- [ ] 新增 `IslandVoiceListening` 替换 `IslandReservedSlots` 的 `voice_listening` 占位（保留 `desktop_control` Wave 4 占位）；在 `notch` 形态下严格避让居中硬件刘海黑区（左右两翼对称排布），在 `pill` 形态下呈顶边紧凑胶囊；左侧显示角色微像 + 随 `audioLevel (0..1)` 实时律动的琥珀声波与状态/转写微字，右侧提供 `↑`（调用 `stopVoiceCapture`）与 `×`（调用 `cancelVoiceCapture`）按钮
- [ ] 在 `voice_listening` 表面按 `Esc` 立即调用 `cancelVoiceCapture()` 取消录音；存在未配置权限/离线包错误时展示单行错误提示与精确引导按钮（`open_mic_settings` / `open_speech_settings` / `open_voice_settings`）；`reduceMotion` 为 `true` 时声波退化为静态电平条无连续闪烁动画
- [ ] `IslandDrawer` 移除 Wave 1 的「语音交互将在 Wave 2 接入」占位提示；三段式底栏麦克风按钮点击触发语音采集（录音中再次点击即提交、支持按当前 `Home` 或附着 `Task` 目标路由），播报按钮在 `phase === 'speaking'` 时切换为高亮静音打断按钮（点击调用 `stopVoicePlayback()`），空闲时切换 `ttsEnabled`（经 `setVoiceSettings`）
- [ ] 主工作台 `PermanentChatView`（`Home`）与 `TaskComposer`（`Task` 详情）统一接入共享 `VoiceInputButton`，在聆听/转写/播报态提供一致视觉反馈与点击停止/静音打断，且不破坏现有图片/网页 `Context` 芯片、`ComposerModelPicker` 与运行中禁用状态
- [ ] 收到 `voice:transcript-draft`（`reason: 'review' | 'send_failed'`）时，准确将转写文本填入对应 `Home` 或 `Task` 输入框并聚焦，展示轻提示且绝不串填到其他任务或覆盖已有未关联草稿（合并追加或按空草稿直填并标记脏草稿保护）
- [ ] 遵守视觉与工程护栏：全组件严守冻结五档字号（`12/14/16/20/24px`）、冻结圆角、浅色模式黑曜岛隔离、零直接 `@radix-ui/*` 导入、零裸 `useEffect` 缺依赖数组
- [ ] Verification commands pass: `npm run check && npm run test:ui -- test/ui/voice-companion.test.tsx test/ui/companion.test.tsx`
