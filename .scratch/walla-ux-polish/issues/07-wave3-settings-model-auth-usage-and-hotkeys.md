# 07: 模型连接引导、防丢防呆、时区对齐用量统计与快捷键/通用页完善

**Wave:** Wave 3  
**Covers:** `UX-30`, `UX-31`, `UX-32`, `UX-34`  
**Blocked by:** 02, 06  
**Status:** ready-for-agent

**What to build:** Make Settings intuitive, forgiving, and diagnostics-ready across Model & Usage, Hotkey & Companion, and General:
1. **Intuitive Model & Provider Onboarding + Live Connection Test (`UX-30`, `UX-31`)**:
   - Reorder `ModelUsageSection` so **供应商连接** comes *first* (putting popular & connected providers at the top, separating `已连接` from `可连接`, and never hiding unconfigured providers just because `configured >= 6`), followed by **默认模型** (collapsing `超时（分钟）` and `最大轮次` inside an expandable `高级参数` disclosure).
   - Protect unsaved edits: track `isDirty` (never blindly overwrite local `settings` on `刷新` or provider connects when dirty), show `"有未保存更改"` badge + `"放弃更改"`, or lift draft settings to parent `SettingsView` so switching Settings sections never wipes unsaved edits.
   - Fix `NaN` trap on `<input type="number">` (`超时（分钟）` / `最大轮次`): store numeric edit drafts as controlled strings validated/parsed cleanly, never emitting `NaN`.
   - Fix provider auth card placement & states: render the active auth card inline next to its provider (displaying `agent.authProvider` name), handle `cancelling` with spinner + label, and give clear callback-paste guidance for `prompt.type === 'manual_code'`.
   - Add `testProviderConnection` IPC (`providers:test`, 46 -> 47 invoke channels) and a `"测试连接"` button on the Default Model card so users can confirm credentials work before running tasks.
2. **Timezone-Accurate Usage Analytics (`UX-32`)**:
   - Always pass `timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone` to `getUsage(filter)` and send exclusive next-day local midnight for `to` so late-night/early-morning usage never drifts into the wrong calendar day or drops the last millisecond.
   - Add segmented quick presets (`今天` / `近 7 天` / `近 30 天` / `全部`) that auto-refresh on click, show inline error text when `from > to`, surface `input` / `output` / `cacheRead` breakdown alongside total tokens, and collapse empty usage into one clean empty state.
3. **Hotkeys & General Polish (`UX-34`)**:
   - Add `revealAppDirectory` IPC (`app:reveal-directory`, 47 -> 48 invoke channels) and show version + `"打开数据目录"` / `"打开日志目录"` in `GeneralSection`.
   - Enhance `HotkeyCompanionSection` conflict banner with the exact conflicted shortcut name, common macOS culprit hint (Spotlight/Input source), and a one-click `"切换为备选快捷键"` fallback button (never displaying an unregistered hotkey as active in tray menus).

**Scope & file ownership:**
- **Owned files:**
  - `src/electron/contract.ts`
  - `src/electron/ipc-channels.ts` (46 -> 48 invoke channels: add `testProviderConnection`, `revealAppDirectory`)
  - `src/electron/ipc-actions.ts`
  - `src/electron/preload.ts`
  - `src/electron/main.ts`
  - `src/pi/pi-host.ts` (implement lightweight `testConnection({ provider, model })` ping or credential+model probe safely without touching stored usage/settings)
  - `src/renderer/settings/SettingsView.tsx`
  - `src/renderer/settings/ModelUsageSection.tsx`
  - `src/renderer/settings/GeneralSection.tsx`
  - `src/renderer/settings/HotkeyCompanionSection.tsx`
  - `test/electron-ipc-channels.test.ts`
  - `test/electron-ipc.test.ts`
  - `test/pi-host.test.ts`
  - `test/ui/settings.test.tsx`
  - `test/ui/helpers/fake-bridge.ts`
- **Untouched areas:** `src/storage/*`, `src/browser/*`, `src/renderer/companion/*`, `src/renderer/workbench/*`.

**Canonical contracts:**
```ts
// src/electron/contract.ts & ipc-actions.ts
export const testProviderConnectionInputSchema = z.object({
  provider: z.string().trim().min(1).max(160),
  model: z.string().trim().min(1).max(200),
}).strict();
export type ConnectionTestResult = { ok: boolean; latencyMs: number; message: string };

export const revealAppDirectoryInputSchema = z.object({
  kind: z.enum(['data', 'logs']),
}).strict();

// ipc-channels.ts additions (total invoke channels = 48):
// testProviderConnection: 'providers:test'
// revealAppDirectory: 'app:reveal-directory'
```

**Requirements & edge cases:**
- **Provider test safety**: `testProviderConnection` must NEVER leak raw SDK secrets/headers in `ConnectionTestResult.message`; map failures via `modelFailure` / `authenticationFailure`. Reject concurrent run if `agentRuntime` is locked.
- **Test invariant check (`test/ui/settings.test.tsx`)**: Keep `.provider-card strong` strictly on provider rows (`item.name`), keep exact labels `'超时（分钟）'`, `'最大轮次'`, `'保存模型设置'`, `'刷新'`, `'搜索供应商'`, `'OAuth 连接'`, `'API Key 连接'`, `'断开连接'`, `'取消认证'`, `'完成'`, `'起始日期'`, `'结束日期'`, `'筛选'`, and `'温润浅色'`.
- **Popular provider ordering**: Sort connected providers first, then curated popular IDs (`anthropic`, `openai`, `google`, `deepseek`, `kimi-coding`, etc.), then alphabetical remaining catalog items.

**Acceptance criteria:**
- Clearing `超时（分钟）` to empty string shows `"—"` or empty input cleanly with inline helper message and zero React `NaN` console warnings.
- Modifying `默认模型` without saving, switching to `通用` and back (or clicking `刷新`), preserves the unsaved draft with an explicit dirty indicator.
- `getUsage()` passes local `timeZone`; clicking `"近 7 天"` triggers immediate filtered refresh.
- Clicking `"测试连接"` returns pass/latency or localized failure message directly inside Settings.

**Verification commands:**
- `npm run check && npm run build`
- `npm run test:ui -- test/ui/settings.test.tsx`
- `node --test test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/pi-host.test.ts`
