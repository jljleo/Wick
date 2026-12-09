# Slice 09: Renderer Settings & Shared Components
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| src/renderer/settings/BrowserSection.tsx | 282 | 2 findings | `normalizeBrowserUrl` breaks `host:port`; raw clipboard `setTimeout` leak & missing `?.` guard |
| src/renderer/settings/GeneralSection.tsx | 104 | OK | Theme/motion prefs, frozen swatches, and data/logs directory actions aligned |
| src/renderer/settings/HotkeyCompanionSection.tsx | 131 | 1 finding | Voice hotkey `AppSelect` lacks disabled guard when `voiceState` is unavailable |
| src/renderer/settings/ModelUsageSection.tsx | 782 | 4 findings | Secret `reply` retention across auth flows; `testProviderConnection` race; `modelTaskId`/usage preset races; 782-line monolith |
| src/renderer/settings/ScreenSettingsSection.tsx | 124 | 1 finding | `refresh()` lacks mount/sequence guard and `刷新状态` stays enabled while `saving` |
| src/renderer/settings/SettingsView.tsx | 129 | 2 findings | `modelDraft` ignores `modelTaskId` context & stays stale on `disconnectProvider`; drifted `rgba(224,138,26,0.16)` & hardcoded light-unfriendly icon colors |
| src/renderer/settings/UpcomingCapabilitySection.tsx | 45 | OK | Intentional Wave 5 preview surface (`即将推出`) + real `workspace.skills` list |
| src/renderer/settings/VoiceSettingsSection.tsx | 357 | 2 findings | Ignores prerequisite `vad-silero` download/install state; `!settings` no-op & concurrent `saveSettings` overwrite |
| src/renderer/components/ComposerModelPicker.tsx | 247 | 1 finding | Missing unmount `onOpenChange?.(false)` reset for parent overlay tracking (`IslandDrawer`) |
| src/renderer/components/ErrorBoundary.tsx | 34 | 1 finding | Opaque `bg-[var(--bg-app)]` full-canvas fallback breaks transparent `companion` panel overlay |
| src/renderer/components/ImageContextBar.tsx | 253 | 1 finding | `onPreviewOpenChange(false)` / `onWindowPickerOpenChange(false)` leak when images clear or component unmounts |
| src/renderer/components/QuickLookView.tsx | 211 | 2 findings | Missing `4000`/`20000` length guard & unmount `onDraftDirtyChange(false)` cleanup; `workspaceBusy` W6 handoff trap |
| src/renderer/components/SafeMarkdown.tsx | 184 | 1 finding | XSS/scheme filtering & `z-[95]` Popover inside Dialog are solid; `navigator.clipboard.writeText` lacks `?.` guard |
| src/renderer/components/VoiceInputButton.tsx | 77 | 1 finding | Swallows IPC errors (`503`/`404`/`400`) silently with `.catch(() => {})` |
| src/renderer/components/ai-elements/code-block.tsx | 45 | OK | Named `group/code-block` isolation and `useCopyFeedback()` lifecycle clean |
| src/renderer/components/ai-elements/message.tsx | 78 | 1 finding | Ignores `failed` clipboard feedback and renders active copy button on empty user message |
| src/renderer/components/ai-elements/prompt-input.tsx | 192 | 1 finding | `BrowserContextPicker` option buttons lack `focus-visible` ring styling |
| src/renderer/components/ai-elements/task-status.ts | 22 | OK | Covers all 8 task statuses plus `needsBrowserOutcomeReview` |
| src/renderer/components/ui/alert-dialog.tsx | 66 | 1 finding | Unused exports (`AlertDialogPortal`, `AlertDialogOverlay`) |
| src/renderer/components/ui/alert.tsx | 29 | 1 finding | Inconsistent radius (`rounded-xl` warning vs `rounded-lg`), missing `--danger-border`, unused `info` variant |
| src/renderer/components/ui/badge.tsx | 30 | OK | Semantic tokens and `rounded-full` match `DESIGN.md` |
| src/renderer/components/ui/button.tsx | 53 | OK | React 19 `ref` forwarding, variants, and `focus-visible` ring aligned |
| src/renderer/components/ui/dialog.tsx | 63 | 1 finding | Unused exports (`DialogTrigger`, `DialogHeader`, `DialogFooter`); `base`/`nested` z-layers sound |
| src/renderer/components/ui/input.tsx | 34 | OK | `Input` & `Textarea` forward `ref` with frozen control tokens |
| src/renderer/components/ui/popover.tsx | 54 | 1 finding | Unused exports (`PopoverClose`, `PopoverPortal`); defaults to `z-50` (callers inside Dialog must override) |
| src/renderer/components/ui/progress.tsx | 43 | 1 finding | `aria-valuemax` / `aria-valuenow` not clamped like visual `percent` |
| src/renderer/components/ui/segmented-control.tsx | 55 | OK | Accessible `role="group"` + `aria-pressed` with obsidian/light tokens |
| src/renderer/components/ui/select.tsx | 128 | OK | Radix Select wrapper + `AppSelect` clean (note `EMPTY = '__none__'` sentinel) |
| src/renderer/components/ui/setting-row.tsx | 62 | OK | Clean flat hierarchy matching `DESIGN.md` |
| src/renderer/components/ui/switch.tsx | 42 | OK | Accessible Space/click checkbox primitive (note no `ref` prop in `SwitchProps`) |
| src/renderer/components/ui/tabs.tsx | 33 | 1 finding | Unused exports (`TabsContent`, `TabsList`, `TabsTrigger`) |
| src/renderer/components/ui/tooltip.tsx | 51 | 1 finding | Unused exports (`Tooltip`, `TooltipTrigger`, `TooltipPortal`, `TooltipContent`) |

## Findings
### [S09-1] [P1] [Lifecycle & Layering] Stale overlay open flags in `ImageContextBar` and `ComposerModelPicker` permanently lock `Esc` in `IslandDrawer`
- **Location**: `src/renderer/components/ImageContextBar.tsx:L55-L76, L219-L249`, `src/renderer/components/ComposerModelPicker.tsx:L40, L64-L71` (verified-static)
- **Evidence**:
  ```tsx
  const preview = images.find(image => image.id === previewId);
  ...
  <Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null); }}>
  ```
- **Impact**: When `images` is cleared externally (e.g. voice auto-send or image discard while previewing) or when `ImageContextBar` / `ComposerModelPicker` unmounts while open (e.g. switching `IslandDrawer` tabs from `chat` to `tasks`), Radix closes/unmounts without firing `onOpenChange(false)`. `previewId` stays stale and `IslandDrawer` (`src/renderer/companion/IslandDrawer.tsx:L565`) keeps `previewOpen` / `windowPickerOpen` / `modelPickerOpen` stuck `true`, permanently blocking `Esc` from collapsing the Dynamic Island drawer.
- **Recommendation**: Add `useEffect` cleanup in both components to invoke `onPreviewOpenChange?.(false)` / `onWindowPickerOpenChange?.(false)` / `onOpenChange?.(false)` on unmount, and clear `previewId` + notify `onPreviewOpenChange?.(false)` whenever `previewId !== null && !preview`.

### [S09-2] [P1] [Security & Privacy] `ModelUsageSection` retains plaintext `reply` secret in React state across auth cancellation, failures, and provider switches
- **Location**: `src/renderer/settings/ModelUsageSection.tsx:L66, L233-L297, L385-L396` (verified-static)
- **Evidence**:
  ```tsx
  const [reply, setReply] = useState('');
  ...
  await getDesktopApi().replyProviderAuth(reply);
  setReply('');
  ```
- **Impact**: `reply` is only cleared after `replyProviderAuth` resolves (`L240`). If a user enters an API key (`prompt.type === 'secret'`) and clicks "取消认证" (`L281`), encounters a timeout/error, dismisses auth (`L293`), or initiates auth on another provider (`L392`), the secret remains in `reply` and pre-fills the next auth prompt—rendering in plaintext `<Input type="text">` if the next prompt is `text` or `manual_code`. Additionally `disabled={busy || !reply}` (`L271`) permits submitting whitespace-only strings that backend `pi-host.ts:L239` rejects.
- **Recommendation**: Clear `reply` in a `useEffect` whenever `agent.auth.state`, `agent.authProvider`, or `agent.auth.prompt?.type` / `message` changes, and guard non-select submit with `!reply.trim()`.

### [S09-3] [P1] [Capability & Lifecycle] `VoiceSettingsSection` ignores prerequisite `vad-silero` download and install state for local STT
- **Location**: `src/renderer/settings/VoiceSettingsSection.tsx:L42-L55, L96, L168-L180, L199-L277` (verified-static)
- **Evidence**:
  ```tsx
  const localModel = voice?.models['stt-sensevoice-int8'];
  ...
  const runtime = voice?.models[model.id];
  const status = runtime?.status ?? 'not_installed';
  ```
- **Impact**: `VoiceService.downloadModel('stt-sensevoice-int8')` (`src/voice/voice-service.ts:L372-L374`) downloads `'vad-silero'` first before `'stt-sensevoice-int8'`, and `#localSttReady()` (`src/voice/voice-service.ts:L530`) requires both installed. While `'vad-silero'` is downloading/verifying or in error, the `本地语音识别包` UI stays stuck at `未安装` with an enabled `下载模型` button (re-clicking triggers `409 该模型正在下载中。`), shows no progress bar or `取消下载` button, and `needsLocalBypass` (`L168`) reports `本地模型已安装` even if `vad-silero` is missing.
- **Recommendation**: Derive the `stt-sensevoice-int8` card's effective `status`, `installed`, `progress`, `bytesDownloaded`, `bytesTotal`, and `error` from both `voice?.models['vad-silero']` and `voice?.models['stt-sensevoice-int8']` (calling `cancelVoiceModelDownload({ modelId: 'vad-silero' })` when VAD is the active download).

### [S09-4] [P1] [Capability & Validation] `normalizeBrowserUrl` rejects `localhost:port` and `host:port` URLs before prepending `https://`
- **Location**: `src/renderer/settings/BrowserSection.tsx:L11-L19` (verified-static)
- **Evidence**:
  ```ts
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}([/:?#]|$)/.test(trimmed) || /^localhost(:\d+)?([/:?#]|$)/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  ```
- **Impact**: Inputs such as `localhost:3000` or `example.com:8080` match `/^[a-zA-Z][a-zA-Z0-9+.-]*:/` on `L14` (`localhost:` / `example.com:`) and return early without `https://`, bypassing `L15`'s `^localhost(:\d+)?` branch and failing host `validateHttpUrl` (`src/browser/browser-bridge-contract.ts:L180`).
- **Recommendation**: Check explicit `^https?:\/\/` or bare host/port (`^localhost(:\d+)?([/:?#]|$)` and `^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(:\d+)?([/:?#]|$)`) before checking arbitrary scheme prefixes.

### [S09-5] [P2] [State & UX] `SettingsView` / `ModelUsageSection` ignore task-specific model context (`modelTaskId`) and retain disconnected providers when dirty
- **Location**: `src/renderer/settings/SettingsView.tsx:L51-L60, L103-L111`, `src/renderer/settings/ModelUsageSection.tsx:L48-L58, L442-L488, L617-L620` (verified-static)
- **Evidence**:
  ```tsx
  const [modelDraft, setModelDraft] = useState<ModelDraftState | null>(() =>
    agent ? toDraftState(agent.settings) : null,
  );
  ...
  setModelDraft(current => (!current || !current.dirty ? toDraftState(agent.settings) : current));
  ```
- **Impact**: (1) When entering `ModelUsageSection` from a specific task (`modelTaskId` via `ComposerModelPicker` or `ImageContextBar`), `SettingsView` initializes the form from global `agent.settings` rather than that task's participant model, renders `"默认模型"` with no indication that saving targets that task, and overwrites both global and task models on save (`src/electron/ipc-actions.ts:L159-L162`). (2) If `modelDraft.dirty` is `true` and the user clicks `断开连接` on the currently selected provider (`pi-host.ts:L264-L267` clears `agent.settings.agent`), `SettingsView:L59` skips syncing, leaving the disconnected provider selected so clicking Save re-persists it. (3) Unlisted stale provider/model IDs cause `AppSelect` (`L453`, `L465`) to render blank triggers.
- **Recommendation**: Display an explicit scope banner when `modelTaskId` is set (and initialize `agent` selection from the target task if still active); on `agent.settings.agent` clearing from disconnect, reset `modelDraft.settings.agent` even when `dirty` is true; map unlisted values to `''` or show a fallback option.

### [S09-6] [P2] [Lifecycle & Architecture] `ModelUsageSection` probe/usage async races and 782-line monolith
- **Location**: `src/renderer/settings/ModelUsageSection.tsx:L68-L70, L109-L125, L301-L316, L633-L661` (verified-static)
- **Evidence**:
  ```tsx
  void getDesktopApi()
    .testProviderConnection({ provider: settings.agent.provider, model: settings.agent.model })
    .then(result => setTestResult(result))
    ...
  ```
- **Impact**: (1) `testProviderConnection` does not set `busy` and `PiHost.testConnection` (`src/pi/pi-host.ts:L151`) sets `#mutating = true` without emitting sync until `finally`, so Save/Refresh/Connect/Disconnect stay enabled during the up-to-55s probe and fail with `409`; changing provider/model mid-probe still lets the stale `.then` write `testResult` for the old model. (2) Quick date preset buttons (`L657-L660`) lack `disabled={busy}`, so clicking during `busy` updates `from`/`to` inputs while `run()` drops `loadUsage`, desyncing filters from displayed totals; `loadUsage` also lacks sequence/unmount guards. (3) The 782-line file mixes provider auth, model config, and usage reporting.
- **Recommendation**: Guard `testProviderConnection` with `busy`/request-epoch checks, add `disabled={busy}` on preset buttons plus request-sequence cancellation in `loadUsage`, and split `ModelUsageSection.tsx` into `ProviderCatalogSection`, `DefaultModelSection`, and `UsageRecordsSection`.

### [S09-7] [P2] [Validation & Lifecycle] `QuickLookView` lacks message length checks and unmount dirty-state cleanup
- **Location**: `src/renderer/components/QuickLookView.tsx:L42-L48, L86-L104, L196-L203` (verified-static)
- **Evidence**:
  ```tsx
  useEffect(() => {
    setDraft('');
    ...
    dirtyCallback.current?.(false);
  }, [taskId, resetCopy]);
  ...
  <Input aria-label="继续微调" placeholder="继续微调…" value={draft} ... />
  ```
- **Impact**: Unlike `TaskComposer`, `IslandDrawer`, and `PermanentChatView`, `QuickLookView` omits `maxLength` and pre-submit validation (`4000` for paused `interveneTask`, `20000` for `sendTaskMessage`), pushing oversized input to fail at IPC. Additionally, if `QuickLookView` unmounts while dirty (e.g. `IslandQuickLook` switches to its fallback view when a task is archived/deleted at `IslandQuickLook.tsx:L61`), `dirtyCallback.current?.(false)` is not called on unmount, leaving `previewDraftDirty` in `CompanionRoot` and `draftDirty` in `DualWindowController` stuck `true`.
- **Recommendation**: Enforce `maxLength` and client-side validation (`task.status === 'paused' ? 4000 : 20000`) and call `dirtyCallback.current?.(false)` in a `useEffect` unmount cleanup.

### [S09-8] [P2] [State & Error Handling] Voice controls lack `!voiceState` disabled state, concurrency safety, and error surfacing
- **Location**: `src/renderer/settings/VoiceSettingsSection.tsx:L98-L101, L187-L196, L283-L348`, `src/renderer/settings/HotkeyCompanionSection.tsx:L83-L95`, `src/renderer/components/VoiceInputButton.tsx:L36-L52` (verified-static)
- **Evidence**:
  ```tsx
  const saveSettings = (patch: Partial<VoiceSettings>) => {
    if (!settings) return;
    void run(() => getDesktopApi().setVoiceSettings({ ...settings, ...patch }));
  };
  ```
- **Impact**: When `voiceState` is `null` (not yet loaded or voice service unavailable), selects/switches/segmented controls in `VoiceSettingsSection` and `HotkeyCompanionSection` stay enabled and silently revert on interaction. Rapidly toggling two controls in `VoiceSettingsSection` spreads stale closure `settings` and overwrites the first update. In `VoiceInputButton`, `.catch(() => {})` silently swallows synchronous IPC errors (`503` voice not ready, `404` closed browser tab, `400`).
- **Recommendation**: Disable voice controls when `!settings`, read latest `useAppStore.getState().voiceState?.settings` or serialize updates in `saveSettings`, and expose an `onError` callback (or store error banner) on `VoiceInputButton`.

### [S09-9] [P2] [Lifecycle] `ScreenSettingsSection` async `refresh` can update unmounted state or race `setEphemeral`
- **Location**: `src/renderer/settings/ScreenSettingsSection.tsx:L26-L63, L114` (verified-static)
- **Evidence**:
  ```tsx
  const refresh = async () => {
    setLoading(true);
    ...
    setSettings(settingsResult.value);
    ...
  };
  ```
- **Impact**: Switching settings tabs while `refresh()` is pending updates state on an unmounted component, and clicking `刷新状态` (`disabled={loading}`, ignoring `saving`) during `setEphemeral` can overwrite the saved preference with a stale snapshot.
- **Recommendation**: Track a monotonic request ID + mounted ref in `refresh()` and include `saving` in the `刷新状态` button's `disabled` condition.

### [S09-10] [P2] [Reliability & UX] Clipboard unavailability handling in `SafeMarkdown` / `BrowserSection` and silent copy failure in `Message`
- **Location**: `src/renderer/components/SafeMarkdown.tsx:L106-L110`, `src/renderer/settings/BrowserSection.tsx:L125-L133`, `src/renderer/components/ai-elements/message.tsx:L17, L28-L37` (verified-static)
- **Evidence**:
  ```tsx
  void navigator.clipboard.writeText(href).then(...) // SafeMarkdown: lacks `?.`
  void navigator.clipboard?.writeText(info.extensionPath).then(...) // BrowserSection: `undefined.then` TypeError if missing + raw setTimeout
  const { copied, copy } = useCopyFeedback(); // Message: ignores `failed`
  ```
- **Impact**: If `navigator.clipboard` is undefined, `SafeMarkdown` and `BrowserSection` throw a synchronous `TypeError`; `BrowserSection` also leaks an untracked `setTimeout` on unmount or rapid clicks; `Message` gives no feedback when clipboard write fails and renders an enabled copy button on empty user messages (`content.trim() === ''`).
- **Recommendation**: Migrate `BrowserSection` and `SafeMarkdown` copy actions to `useCopyFeedback()` (or guard `if (!navigator.clipboard?.writeText)`), surface `failed` feedback in `Message`, and hide/disable the user-message copy button when `!content.trim()`.

### [S09-11] [P2] [Dual-Window Topology] `ErrorBoundary` renders an opaque full-canvas slab when mounted in the transparent `companion` window
- **Location**: `src/renderer/components/ErrorBoundary.tsx:L16` (verified-static)
- **Evidence**:
  ```tsx
  <main role="alert" className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[var(--bg-app)] p-6 text-center text-[var(--text-primary)]">
  ```
- **Impact**: `App.tsx:L392` wraps both `main` and `companion` windows in `ErrorBoundary`. Unlike `App.tsx:L161-L170` (`startupError`), `ErrorBoundary` paints an opaque `#171719` `bg-[var(--bg-app)]` block across the `alwaysOnTop` transparent companion canvas and lacks `data-island-hit="true"` / passthrough recovery, risking either a huge opaque rectangle at the top of the screen or unclickable recovery buttons.
- **Recommendation**: Detect `resolveWindowRole(window.location.search) === 'companion'` inside `ErrorBoundary` and render a compact transparent-background pill with `data-island-hit="true"` (matching `island-bootstrap`).

### [S09-12] [P2] [Design & Theme] `SettingsView` uses drifted `#E08A1A` RGBA and hardcoded low-contrast light-theme icon colors
- **Location**: `src/renderer/settings/SettingsView.tsx:L25-L27, L34, L36` (verified-static)
- **Evidence**:
  ```tsx
  { id: 'model-usage', label: '模型与用量', Icon: Box, colorClass: 'bg-[rgba(224,138,26,0.16)] text-[var(--accent-text)]' },
  { id: 'general', label: '通用', Icon: Settings, colorClass: 'bg-[rgba(132,146,166,0.16)] text-[#8A9BB0]' },
  { id: 'hotkey-companion', label: '灵动岛与快捷键', Icon: Keyboard, colorClass: 'bg-[rgba(77,130,197,0.16)] text-[#5B93D6]' },
  ```
- **Impact**: `rgba(224,138,26,0.16)` is the drifted v1 `#E08A1A` accent (evading `check-ui-guardrails.mjs` hex regex while line 35 uses frozen `#D98416` RGB `rgba(217,132,22,0.16)` / `--accent-soft`). Hardcoded `#8A9BB0` and `#5B93D6` have poor contrast against warm paper `--bg-sidebar` (`#F2EEE6`) in light theme (`~2.4:1` for `#8A9BB0`).
- **Recommendation**: Replace `rgba(224,138,26,0.16)` with `bg-[var(--accent-soft)]` and introduce theme-aware CSS variables (or `[data-theme="light"]` overrides) for the muted-slate and blue icon badge foregrounds.

### [S09-13] [P2] [UI Primitive Hygiene & A11y] Dead exports in `ui/*`, inconsistent `Alert`, unclamped `Progress` ARIA, and missing `focus-visible` ring in `BrowserContextPicker`
- **Location**: `src/renderer/components/ui/dialog.tsx:L6, L39, L43`, `src/renderer/components/ui/tabs.tsx:L6, L32-L33`, `src/renderer/components/ui/popover.tsx:L8-L9`, `src/renderer/components/ui/alert-dialog.tsx:L7, L11`, `src/renderer/components/ui/tooltip.tsx:L6-L10`, `src/renderer/components/ui/alert.tsx:L12-L14`, `src/renderer/components/ui/progress.tsx:L27-L28`, `src/renderer/components/ai-elements/prompt-input.tsx:L129` (verified-static)
- **Evidence**:
  ```tsx
  danger: 'rounded-lg bg-[var(--danger-soft)] px-4 py-2 text-[12px] text-[var(--status-red)]',
  warning: 'rounded-xl bg-[var(--accent-soft)] px-4 py-2 text-[12px] text-[var(--status-amber)]',
  ```
- **Impact**: (1) `DialogTrigger`/`DialogHeader`/`DialogFooter`, `TabsContent`/`TabsList`/`TabsTrigger`, `PopoverClose`/`PopoverPortal`, `AlertDialogPortal`/`AlertDialogOverlay`, `Tooltip`/`TooltipTrigger`/`TooltipPortal`/`TooltipContent`, and `Alert` `variant="info"` have zero callers in `src/` or `test/`. (2) `Alert` uses mismatched radii (`rounded-lg` vs `rounded-xl`) and omits `border-[var(--danger-border)]` on `danger`. (3) `Progress` passes raw `max`/`value` to `aria-valuemax`/`aria-valuenow` even if `max <= 0` or `value` is out of range. (4) `BrowserContextPicker` `<button role="option">` lacks `focus-visible` ring classes.
- **Recommendation**: Remove or document unused UI wrapper exports, align `Alert` radius/border tokens, clamp `aria-valuemax={Math.max(1, max)}` and `aria-valuenow` in `Progress`, and add `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60` to `BrowserContextPicker` option buttons.

### [S09-14] [W3+] [Wave 3–6 Handoff] `ModelUsageSection` and `QuickLookView` encode single-task concurrency and `Home`-as-`Task` assumptions
- **Location**: `src/renderer/settings/ModelUsageSection.tsx:L153-L155, L617-L620, L679`, `src/renderer/components/QuickLookView.tsx:L31, L75-L77` (verified-static)
- **Evidence**:
  ```tsx
  : workspaceBusy
    ? '当前有其他任务正在执行，请稍后再试。'
  ```
- **Impact**: (1) `QuickLookView` disables follow-up whenever `workspace?.busy` is true; Wave 6 unlimited concurrency must remove this gate or concurrent background tasks will still block QuickLook follow-up. (2) `ModelUsageSection` lists `homeTask` inside `workspace.tasks` (`L679`) and routes `modelTaskId` through global+task `selectModel`, which will require explicit `Home` vs `Task` separation in Wave 3 and per-task model scoping without clobbering global `settings.json` in Wave 6.
- **Recommendation**: Track both touchpoints in the Wave 3 (`Home` decoupling) and Wave 6 (concurrency removal) implementation checklists.

## Clean Areas / Notes
- **SafeMarkdown XSS & Portal Layering**: `SafeMarkdown` (`skipHtml`, `urlTransform`, `^https?://` link guard, `img` placeholder, `rehypeHighlight` plainText fallback, `z-[95]` on `PopoverContent`) properly blocks raw HTML, `javascript:`/`data:`/`file:` URLs, and external image network leaks (`connect-src 'none'`). Checked against `@radix-ui/react-popper` / `@radix-ui/react-focus-scope` / `@radix-ui/react-dismissable-layer`: Popper copies `z-[95]` onto `[data-radix-popper-content-wrapper]`, `FocusScopeBranchProvider` keeps link Popover focusable inside `QuickLook` Dialog, and `ISLAND_OVERLAY_SELECTOR` matches `[data-radix-popper-content-wrapper]` in the companion window.
- **Settings Range & Copy Alignment**: `ModelUsageSection` bounds (`timeoutMinutes` `1..30`, `maxTurns` `2..40`) align with `src/pi/pi-contract.ts`; `HotkeyCompanionSection` hotkeys align with `window-topology.ts` and `voice-contract.ts`; `GeneralSection`, `HotkeyCompanionSection`, `ScreenSettingsSection`, and `VoiceSettingsSection` copy aligns with WALLA terminology and `DESIGN.md` factual troubleshooting guidance.
- **Companion Obsidian Isolation on Radix Portals**: `src/renderer/styles/app.css` (`html[data-theme="light"]:has(.companion-root)`) overrides all theme CSS variables on `<html>` with higher specificity than `[data-theme="light"]`, so `document.body`-portaled `PopoverContent`, `SelectContent`, `DialogContent`, and `TooltipContent` stay obsidian when the main app uses light theme.
- **React 19 `ref` Forwarding**: All `ui/*` primitives wrapped by Radix `asChild` (`Button`, `Input`, `Textarea`, `PopoverMenuItem`) accept and spread `ref` cleanly under React 19 (`^19.3.1`).
