# Permission setup

When a macOS capability needs user approval or no default model is configured yet, the Dynamic Island expands into a stepped `permission_setup` readiness card for Accessibility, Screen Recording, Microphone, and Model; the workbench never shows permission banners or cards.

## Sub-features

- `permission-setup-steps` shows the island card with readiness steps in order: Accessibility (single-modifier voice hotkey / desktop control / inactive tap), Screen Recording (auto screen context or a failed capture), Microphone (voice enabled or a failed capture), and Model (no available default model configured); `unknown` permission states never prompt.
- `permission-setup-model` shows `我需要连接一个模型` / `配置模型` as the final step when no default model is ready; clicking `配置模型` opens Settings → Model & Usage (`openMainWindow({ view: 'settings', settingsSection: 'model-usage' })`) and collapses the island out of the way, while keeping `hover_peek`, drawers, and voice hotkeys gated until a model is configured (then flashing `全部准备好了` via `agentRuntime` change / `selectModel`).
- `permission-setup-hotkey-copy` adjusts the title and description for voice-only, desktop-control-only, or combined reasons without exposing a specific key name.
- `permission-setup-waiting` turns the primary action into a waiting spinner with `打开系统开关后自动继续` (and after 4s on Accessibility, reminds the user to remove and re-add Wick with `-` if an existing toggle did not take effect); polling refreshes the step list and stops when the step clears, the card is dismissed, or polling expires.
- `permission-setup-screen-restart` shows `重启 Wick 生效` in place for Screen Recording once the system switch was opened, alongside `重新打开系统设置`; activating it relaunches Wick (blocked while desktop control is active).
- `permission-setup-completion` shows the `全部准备好了` completion flash for 1.2s after the final active step clears, without ending early on redundant empty refreshes.
- `permission-setup-dismiss` hides the card from `稍后设置` or `Esc` into quiet `idle` without bouncing back into hover; while required permissions remain incomplete, hovering, clicking, or hotkey-summoning the island reopens `permission_setup` directly instead of entering `hover_peek` or formal drawer features.
- `permission-setup-priority` keeps `approval > permission_setup > delivery` (priority 5.5, above delivery/offer/live_tasks/hover_peek/idle and below desktop_control/stealth/voice_listening/drop_zone/input).
- `permission-setup-workbench-freeze` keeps the workbench free of permission banners, cards, and prompts; guidance lives only on the island (`AGENTS.md` red line).

## How to get to it (user POV)

- On macOS, launch Wick while a needed capability is missing: the island switches to the `权限设置` card automatically (e.g. a single-modifier voice hotkey without Accessibility, `自动看屏` without Screen Recording, or voice input without Microphone).
- Use the card's primary action to open the matching System Settings pane, request microphone access, or relaunch Wick (`重启 Wick 生效`); while waiting, the button shows a spinner and `打开系统开关后自动继续`.
- Choose `稍后设置` or press `Esc` to collapse the card quietly into `idle` (no immediate bounce-back); while required permissions remain unverified, hovering, clicking, or summoning the island reopens `permission_setup` directly instead of unlocking `hover_peek` or chat/task drawers.
- With no default model, choose `配置模型`. The card closes and `设置 → 模型与用量` opens. Select an available default model and check for the completion flash when all other steps are clear.
- The workbench has no setup banner. Settings still shows permission status and links to System Settings.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `workbench` or `all`, and the run is serial on macOS.
- `smoke:ui` launches with the deterministic mocks (`WICK_DESKTOP_SMOKE_MOCK=1`, `WICK_VOICE_SMOKE_MOCK=1`; mock voice permissions report `granted`), so missing-permission, waiting, restart, and dismiss states are not produced by the smoke preset.

- **Workbench freeze (both themes).** Run `npm run --silent smoke:ui -- --preset workbench --theme both --size 960x640 --out work/verify-evidence/$RUN_ID`. In each theme the harness asserts the visible workbench main view contains none of the permission prompt strings (`开启辅助功能`, `开启录屏权限`, `开启麦克风权限`, `我需要看到你的屏幕`, `我需要听到你的声音`, `我需要监听你的语音快捷键`, `重启 Wick 生效`, `全部准备好了`, `稍后设置`) and captures the paired screenshots.
- **Island card states (not driven by smoke:ui).** Run `npm run test:ui -- test/ui/island-permission-setup.test.tsx`: notch/pill card with progress, `开启辅助功能` → `openAccessibilitySettings`, waiting spinner (`等待开启「辅助功能」…`, `打开系统开关后自动继续`), `重启 Wick 生效` → `relaunchApp` plus `重新打开系统设置`, Microphone `not-determined` request vs `denied` settings open, `completedFlash` (`全部准备好了`), `稍后设置` / `Esc` collapse, and `配置模型` opening `model-usage` while the island collapses.
- **Capability steps and copy.** Run `node --test --test-concurrency=1 test/permission-readiness.test.ts`: step order Accessibility → Screen Recording → Microphone → Model, capability-driven reason copy (no specific key names), `tapActive=false` fallback, `screenRestartRequired` → `重启 Wick 生效`, JIT capture-failure triggers, and no prompt for an `unknown` permission alone.
- **Priority, dismissal lifecycle, completion flash.** Run `node --test --test-concurrency=1 test/island-projector.test.ts test/window-topology.test.ts`: `approval` outranks `permission_setup` (5.5), which outranks delivery/offer/hover; per-kind dismiss filters only dismissed kinds; collapsing a drawer over the card does not dismiss it; collapsing while `permission_setup` is visible dismisses it; the completion flash survives redundant empty refreshes and explicit capability actions clear dismissals.
- **Workbench freeze with denied permissions.** Run `npm run test:ui -- test/ui/app.test.tsx`: with Accessibility and Screen Recording denied the main window renders no `role=alert` and no `开启辅助功能`/`开启录屏权限` copy.
- **Proof.** Smoke evidence is exit code 0, stdout JSON `ok: true` with both-theme shots and empty `consoleErrors`/`pageErrors`. Missing-permission, waiting, restart, and dismiss behavior is proven by the listed tests, not by smoke screenshots.

## Gotchas

- Do not report missing-permission states from `smoke:ui`: the harness uses `WICK_DESKTOP_SMOKE_MOCK=1` and mocked voice permissions (`granted`) and never triggers TCC prompts; use the unit/RTL tests above for those states.
- An `unknown` permission alone must not prompt. A failed screen or microphone capture can trigger its own step. For single-modifier voice hotkeys, `tapActive === false` can trigger Accessibility even when the system reports `granted`.
- `重启 Wick 生效` is only for Screen Recording after System Settings was opened (`restartRequired`); while that flag is set the primary action stays `重启 Wick 生效` instead of switching to the waiting spinner. Relaunch is rejected with 409 during desktop control or when no restart is pending.
- Dismissal is per-kind: `稍后设置`/`Esc` remembers only the visible step kinds; a repeated poll for the same missing kinds stays hidden, a new kind appears alone, and explicit capability actions can clear the dismissal. Do not expect a dismissed card to reappear on a plain poll.
- Priority 5.5: approval (5) still beats permission setup; `desktop_control`, `stealth`, `voice_listening`/`drop_zone`, and an open drawer/input (4) also outrank it. The card can be queued behind another surface without being dismissed.
- Workbench freeze is a repository red line: permission setup stays island-only. Never add or expect a permission banner/card in the workbench.
- The completion flash is transient (1.2s); redundant empty refreshes must not cut it short, but don't add artificial delays before asserting it.
