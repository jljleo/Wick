# Slice 10: Scripts, Build, Packaging & CI
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| scripts/build-macos-helper.mjs | 51 | 1 finding | Single-arch `swiftc` build (`W3+` universal/x64 packaging trap) |
| scripts/check-pi-sdk.mjs | 260 | 2 findings | Single-hash regex match; import/SessionEntry blind spots |
| scripts/check-ui-guardrails.mjs | 741 | 1 finding | Regex bypasses (`export *`, `./../`, `sherpa-onnx-*`, pre-build `dist/` skip) |
| scripts/doctor.mjs | 583 | 2 findings | Hardcodes `GoalLead` userData dir; omits `platform`; zero secret/audio leaks |
| scripts/install-oauth-page.mjs | 19 | 1 finding | Whitelists old hashes; blocks editing `oauth-page.mjs` unless updated |
| scripts/oauth-page.mjs | 48 | 1 finding | User-facing `CodeLead` brand drift & unguarded `value.replaceAll` |
| scripts/package-smoke.mjs | 117 | 2 findings | False-green voice/helper packaging checks; no console/pageerror hooks |
| scripts/run-headless-tests.mjs | 95 | 1 finding | Skips `preload.cjs` freshness check; non-recursive `test/` scan |
| scripts/ui-smoke.mjs | 866 | 2 findings | `finally` leaks Electron app; inner `.settings-content` overflow unchecked |
| scripts/voice-e2e.mjs | 433 | 2 findings | No `dist/` freshness check; S13 skips `sherpa-onnx-node`; S11/S13 leak |
| package.json | 79 | 1 finding | Unused `@tanstack/react-query`; unpinned `playwright`; stale description |
| electron-builder.yml | 34 | 3 findings | Overbroad `entitlementsInherit`; `dist/native` inside `app.asar`; W7 traps |
| electron.vite.config.ts | 51 | OK | Clean main/workers/preload/renderer build & dev CSP nonce injection |
| tsconfig.json | 19 | 1 finding | `scripts/**/*.ts` matches 0 files; `.mjs`/`.js` scripts & tests unchecked |
| vitest.config.ts | 15 | OK | Clean jsdom + `setup.ts` + `@` alias configuration |
| components.json | 21 | OK | Consistent with `src/renderer/components/ui`, `reicon`, Tailwind v4 |
| build/entitlements.mac.plist | 14 | 1 finding | Overbroad entitlements inherited by sandboxed Renderer & child processes |
| .github/workflows/ci.yml | 44 | 1 finding | `macos-latest` skips `check`, `build`, `voice-worker`, `companion-window`, packaging |
| .githooks/pre-commit | 4 | OK | Executable (`0755`); runs `npm run check` |

## Findings

### [S10-1] [P1] [生命周期缺陷 / 路径偏移] `scripts/doctor.mjs` defaults to legacy `GoalLead` userData path instead of `WALLA`
- **Location**: `scripts/doctor.mjs:L29-L35`, `scripts/doctor.mjs:L408` (verified-static; compare `src/electron/host-app.ts:L298-L303`, `src/electron/profile-paths.ts:L21-L26`)
- **Evidence**:
  ```js
  if (platform === 'darwin') return { path: join(home, 'Library', 'Application Support', 'GoalLead'), source: 'default' };
  if (platform === 'win32') return { path: join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'GoalLead'), source: 'default' };
  ```
  Meanwhile `host-app.ts:L300-L303` calls `app.setName('WALLA')` whenever `resolveLegacyUserDataDir()` finds no existing `GoalLead` profile data. Also `L408` calls `resolveUserDataDir(env)` without passing the `platform` argument.
- **Impact**: On any clean WALLA install without pre-existing `GoalLead` profile data, `npm run doctor` inspects an empty/missing `GoalLead` directory and reports false-missing auth, settings, voice models, and logs while actual user state lives in `WALLA`.
- **Recommendation**: Reuse the `resolveLegacyUserDataDir` logic from `src/electron/profile-paths.ts` (falling back to `WALLA` when legacy `GoalLead` data is absent), pass `platform` to `resolveUserDataDir(env, platform)`, and add a unit test in `test/doctor.test.js`.

### [S10-2] [P1] [信任边界 / 隐私与安全] Overbroad Hardened Runtime entitlements inherited by all Electron subprocesses including sandboxed Renderer
- **Location**: `build/entitlements.mac.plist:L1-L14`, `electron-builder.yml:L29-L31` (verified-static; confirmed against `node_modules/app-builder-lib/out/mac/MacTargetHelper.js:L143-L188` and `node_modules/@electron/osx-sign/dist/cjs/util.js:L150-L181`)
- **Evidence**:
  ```xml
  <key>com.apple.security.device.audio-input</key><true/>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
  ```
  `electron-builder.yml:L30-L31` sets both `entitlements` and `entitlementsInherit` to `build/entitlements.mac.plist`.
- **Impact**: In signed macOS builds (`-c.mac.identity=...`), `@electron/osx-sign` signs every nested app helper (`GoalLead Helper (Renderer).app`, `GPU`, `Plugin`) and `Contents/Resources/native/walla-helper` with `entitlementsInherit`, granting the untrusted sandboxed Renderer microphone access (`device.audio-input`), W^X bypass (`allow-unsigned-executable-memory`), and library validation bypass (`disable-library-validation`), violating WALLA's host-only audio & sandbox boundaries.
- **Recommendation**: Introduce a minimal `build/entitlements.mac.inherit.plist` (retaining only `allow-jit`, plus `disable-library-validation` only if `sherpa-onnx` `.dylib`/`.node` in `utilityProcess` still needs it after re-signing) so sandboxed Renderer helpers never inherit `device.audio-input` or `allow-unsigned-executable-memory`.

### [S10-3] [P1] [假绿验证] `scripts/package-smoke.mjs` does not verify packaged `voice-worker` native loading or host-launched `walla-helper`
- **Location**: `scripts/package-smoke.mjs:L12`, `scripts/package-smoke.mjs:L90-L113` (verified-static)
- **Evidence**:
  `const voice = await page.evaluate(() => window.goallead.getVoiceState());` (L104) only asserts snapshot keys where `VoiceWorkerClient` lazily initializes `workerStatus: 'idle'` without forking `dist/electron/voice-worker.mjs`; it never asserts `voice.helperSpeechAvailable === true` or `getCompanionState().helperStatus === 'ready'`, attaches no `console`/`pageerror` listeners, and hardcodes `release/mac-arm64/GoalLead.app` (L12).
- **Impact**: Packaged builds can pass `npm run package:smoke` even if `app.asar.unpacked` (`*.node`/`*.dylib`/`sherpa-onnx-*`) fails `dlopen` inside `voice-worker.mjs`, the packaged `.app` fails to launch `Contents/Resources/native/walla-helper` under `hardenedRuntime`, or renderer logs runtime errors.
- **Recommendation**: Assert `companionState.helperStatus === 'ready'` and `voice.helperSpeechAvailable === true` inside the launched `.app`, attach `console`/`pageerror` fail-fast listeners on both windows, add a packaged native-load check for `sherpa-onnx-node`, and derive default `mac-arm64` vs `mac` bundle path from `process.arch`.

### [S10-4] [P1] [假绿验证 / 生命周期] `scripts/voice-e2e.mjs` lacks `dist/` freshness check, S13 never loads `sherpa-onnx-node`, and S11/S13 leak child processes on failure
- **Location**: `scripts/voice-e2e.mjs:L63-L68`, `L229-L241`, `L276-L328`, `L378-L433` (verified-static; verified against `src/voice/voice-worker.ts:L216-L223`)
- **Evidence**:
  - L401–410: `worker.send({ id: missingId, type: 'init_stt', vadModelPath: ..., sttModelDir: join(userData, 'nonexistent-stt'), ... })` hits `if (!vadModel || !sttModel || !tokens) throw new WorkerFailure('model_missing', ...)` (`src/voice/voice-worker.ts:L220`) *before* `loadRuntime()` (`requireNative('sherpa-onnx-node')`) is ever invoked.
  - L63–68: launches `electron` on `rootDir` with no `dist/` existence/mtime check.
  - L276 (`spawn(helperBin)`), L380 (`fork(workerPath)`), L430–433 (`finally` cleans only `app` and `userData`).
- **Impact**: `npm run smoke:voice` silently tests stale `dist/` artifacts after edits; Scenario 13 never exercises `sherpa-onnx-node` or `silero_vad.onnx` native loading; Scenario 8 only checks textarea content rather than `send_failed` state; failed S11/S13 assertions leak child processes.
- **Recommendation**: Add a `dist/` + `walla-helper` freshness guard matching `run-headless-tests.mjs`, wrap S11 `helper` and S13 `worker` in `try/finally` kills, verify real `vad-silero` / `sherpa-onnx-node` runtime invocation in S13, and assert the S8 error indicator.

### [S10-5] [P1] [CI 验证缺口] `.github/workflows/ci.yml` never builds, packages, or runs Electron/Voice/Companion tests on macOS
- **Location**: `.github/workflows/ci.yml:L13-L44`, `scripts/run-headless-tests.mjs:L70-L75` (verified-static)
- **Evidence**:
  `verify` (`ubuntu-latest`) runs `test:headless` (excluding `companion-window.test.ts`, `browser-driver.test.ts`, `browser-peer.test.ts`, `cdp-relay.test.ts`), while `macos-helper` (`macos-latest`, L34–44) runs only `node scripts/build-macos-helper.mjs` and `node --test test/macos-helper.test.ts`.
- **Impact**: CI never executes `npm run check`, `npm run build`, `test/voice-worker.test.ts`, `test/companion-window.test.ts` (`CGWindowLayer === 25` & dual-window Electron checks), or `npm run package:dir && npm run package:smoke` on macOS, allowing macOS bundle/Electron/voice regressions to merge undetected.
- **Recommendation**: Extend the `macos-latest` CI job to run `npm run check && npm run build && npm run check:ui`, execute `test/voice-worker.test.ts` and `test/companion-window.test.ts`, and run `npm run package:dir && npm run package:smoke`.

### [S10-6] [P2] [打包冗余] `electron-builder.yml` packs a duplicate `dist/native/walla-helper` inside `app.asar`
- **Location**: `electron-builder.yml:L7-L22` (verified-static)
- **Evidence**:
  ```yaml
  files:
    - dist/**/*
  ...
  extraResources:
    - from: dist/native
      to: native
  ```
- **Impact**: `dist/native/walla-helper` (and any `dist/.DS_Store`) is packed into `Contents/Resources/app.asar` in addition to `Contents/Resources/native/walla-helper`, inflating the archive and embedding an unreferenced Mach-O binary inside `app.asar`.
- **Recommendation**: Add `- "!dist/native/**"` and `- "!**/.DS_Store"` under `files:` in `electron-builder.yml`.

### [S10-7] [P2] [MVP 遗留 / 依赖卫生] Unused dependency `@tanstack/react-query`, unpinned `playwright` vs `playwright-core`, and stale description in `package.json`
- **Location**: `package.json:L8`, `L42`, `L46`, `L73` (verified-static; verified via `rg` across `src/`, `test/`, `scripts/`)
- **Evidence**:
  - `L42`: `"@tanstack/react-query": "^5.105.3"` in `dependencies` — 0 references in `src/`, `test/`, `scripts/`.
  - `L46` vs `L73`: `"playwright-core": "1.64.1"` (exact) vs `"playwright": "^1.64.1"` (caret).
  - `L8`: `"description": "A local-first supervised Browser Agent workspace."` (pre-WALLA L2/v2 positioning).
- **Impact**: `electron-builder` packages unused `@tanstack/react-query` into production `app.asar`; caret-ranged `playwright` can diverge from pinned `playwright-core` on fresh installs; metadata misstates product scope. (Also note `src/renderer/components/ui/switch.tsx:L2` wraps `@radix-ui/react-checkbox` instead of `@radix-ui/react-switch`, though that package is actively used.)
- **Recommendation**: Remove `@tanstack/react-query` from `package.json`, pin `"playwright": "1.64.1"`, and update `description` for WALLA (keeping `name`/`author` until Wave 7).

### [S10-8] [P2] [MVP 遗留 / 健壮性] `scripts/oauth-page.mjs` displays retired `CodeLead` brand and lacks `escapeHtml` coercion; `check-pi-sdk.mjs` drops second hash
- **Location**: `scripts/oauth-page.mjs:L3-L6`, `L17`, `L38`; `scripts/install-oauth-page.mjs:L14-L16`; `scripts/check-pi-sdk.mjs:L93-L107` (verified-static)
- **Evidence**:
  - `scripts/oauth-page.mjs:L17,L38`: `<title>${heading} · CodeLead</title>` and `请返回 CodeLead 查看连接结果。` (locked by `test/oauth-page.test.js:L42`).
  - `scripts/oauth-page.mjs:L3-L4`: `function escapeHtml(value) { return value.replaceAll(...); }` throws `TypeError` if `oauthErrorHtml` receives `undefined` or a non-string.
  - `scripts/check-pi-sdk.mjs:L93`: `installer.match(/hash\s*!==\s*['"]([a-f0-9]{64})['"]/)?.[1]` matches only the first of the two approved SHA-256 hashes in `scripts/install-oauth-page.mjs:L14-L15`.
- **Impact**: Users authorizing OAuth in the browser see retired `CodeLead` copy (older than `GoalLead`); an undefined error message crashes the callback handler with a 500; updating `oauth-page.mjs` requires whitelisting its current hash (`0118dc19...`) in `install-oauth-page.mjs`; `check-pi-sdk.mjs` misreports the second approved hash as unreviewed upstream code.
- **Recommendation**: Coerce `String(value ?? '')` in `escapeHtml`, extract all approved hashes via `matchAll` in `check-pi-sdk.mjs`, and update `oauth-page.mjs` + `test/oauth-page.test.js` to `WALLA` (with `0118dc19...` added to `install-oauth-page.mjs` if smooth local upgrades are needed).

### [S10-9] [P2] [护栏盲区] Static guardrails in `check-ui-guardrails.mjs` and `check-pi-sdk.mjs` have regex bypasses and silent pre-build skips
- **Location**: `scripts/check-ui-guardrails.mjs:L34-L44`, `L458`, `L548-L570`, `L694-L703`; `scripts/check-pi-sdk.mjs:L19`, `L168-L182` (verified-static)
- **Evidence**:
  - `check-ui-guardrails.mjs:L34,L38`: `CROSS_LAYER_DIR_RE` (`^(?:\.\.\/)+...`) misses `./../core/...`, and `STATIC_FROM_RE` misses `export * from '../../storage/store.ts'`; `SHERPA_SPECIFIER_RE` (L36) ignores direct `sherpa-onnx-darwin-*` / `sherpa-onnx-*` imports; `stripCommentsPreservingStrings` (L37, L42) is broken by regex literals containing quotes (unlike `maskJsLikeSource`); `Rule 19` skips `dist/electron/` when `dist/` does not yet exist during `npm run check`; `Rule 4` (`/<ol\b[^>]*>/g`) breaks on `=>` inside JSX props; `Rule 11` (`smokeSource.includes(...)`) passes if a label string appears anywhere in `ui-smoke.mjs`.
  - `check-pi-sdk.mjs:L19,L168-L182`: `PI_IMPORT_RE` misses template-literal dynamic imports or `import(/* ... */ '...')`; `checkSessionEntrySchemaCoverage` only checks `!expectedTypes.length` (L177), silently ignoring individual `SessionEntry` members whose `.d.ts` declaration uses a type alias or puts `{...}` before `type:`.
- **Impact**: Out-of-boundary imports (`export *`, `./../`, direct `sherpa-onnx-*` native packages) and unparsed `SessionEntry` variants can slip past `npm run check` silently.
- **Recommendation**: Normalize leading `./`, match `export \*`, expand `SHERPA_SPECIFIER_RE` to `sherpa-onnx-(?:node|darwin|linux|win)`, replace `stripCommentsPreservingStrings` with `maskJsLikeSource`, and assert `expectedTypes.length === memberNames.length` in `check-pi-sdk.mjs`.

### [S10-10] [P2] [假绿验证 / 生命周期] `scripts/ui-smoke.mjs` leaks Electron on failure and masks inner horizontal overflow in 6 settings tabs
- **Location**: `scripts/ui-smoke.mjs:L225-L228`, `L748-L751`, `L831-L844`, `L854`, `L864-L866` (verified-static; compare `src/renderer/settings/SettingsView.tsx:L63,L101`)
- **Evidence**:
  - `L854,L864-L866`: `await app.close()` runs before `finally`, so `finally` only executes `rm(workRoot, ...)`.
  - `L831-L844`: `document.documentElement.scrollWidth > document.documentElement.clientWidth` passes even when `.settings-content` (`overflow-y-auto` inside `.settings-layout.overflow-hidden`) overflows horizontally, while `.settings-content.scrollWidth > clientWidth + 1` is asserted only when `slug === 'settings-voice'`.
  - `L748-L751`: replaces `ipcMain.handle('tasks:send', ...)` mid-theme-loop without restoring it.
- **Impact**: Any failed assertion in `smoke:ui` leaves live Electron/`walla-helper`/`pi-control-worker` processes running while deleting their backing profile dir; horizontal overflow regressions in 6 of 7 settings panels pass `smoke:ui` green.
- **Recommendation**: Move `await app?.close().catch(() => {})` into `finally`, assert `.settings-content` (and active workbench scroll containers) `scrollWidth <= clientWidth + 1` on every tab, and restore `tasks:send` or isolate that stub to the end of the run.

### [S10-11] [P2] [配置缺口] `tsconfig.json` `scripts/**/*.ts` matches zero files, leaving all `.mjs` scripts and `.js` tests untypechecked
- **Location**: `tsconfig.json:L18`, `package.json:L29`, `scripts/run-headless-tests.mjs:L77-L80` (verified-static)
- **Evidence**:
  `"include": ["src/**/*.ts", "src/**/*.tsx", "test/**/*.ts", "test/**/*.tsx", "scripts/**/*.ts"]` — `scripts/` holds 10 `.mjs` files and 0 `.ts` files, `test/` has 5 `.js` test files and 3 `.mjs` fixtures, and `allowJs`/`checkJs` are not enabled. Additionally `package.json:L29` and `run-headless-tests.mjs:L77-L80` scan only top-level `test/*.test.{ts,js}` non-recursively.
- **Impact**: `npm run check` (`tsc --noEmit`) performs zero type/signature verification on `scripts/*` (allowing mismatches like `resolveUserDataDir(env)` vs `platform` in `doctor.mjs` or `escapeHtml` in `oauth-page.mjs`).
- **Recommendation**: Enable `checkJs` (or migrate key verification/diagnostic scripts to `.ts` under Node 24 native type stripping) so `npm run check` covers `scripts/`.

### [S10-12] [W3+] [跨架构 / Wave 7 迁移陷阱] `build-macos-helper.mjs` single-arch output, host-only `sherpa-onnx-*` deps, and `GoalLead` bundle coupling
- **Location**: `scripts/build-macos-helper.mjs:L35-L47`, `electron-builder.yml:L1-L3`, `L14-L24`, `L28`; `scripts/package-smoke.mjs:L12`, `L74`, `L83-L96`; `scripts/doctor.mjs:L32-L34`, `L474` (verified-static)
- **Evidence**:
  `scripts/build-macos-helper.mjs:L35-L47` invokes `swiftc -O ... -o dist/native/walla-helper` without `-target` or `lipo`, and `npm ci` on arm64 installs only `sherpa-onnx-darwin-arm64`; `electron-builder.yml:L24` sets `category: public.app-category.developer-tools` while `L1-L3` keep `com.goallead.app` / `GoalLead`.
- **Impact**:
  1. Building macOS `x64` or `universal` distributions on an Apple Silicon host will embed an `arm64`-only `walla-helper` and omit `sherpa-onnx-darwin-x64`.
  2. Wave 7's physical rename (`GoalLead` -> `WALLA`, `goallead://` -> `walla://`, `window.goallead`) touches `electron-builder.yml`, `native/macos-helper/Info.plist`, and all 4 smoke/doctor scripts (`package-smoke.mjs`, `ui-smoke.mjs`, `voice-e2e.mjs`, `doctor.mjs`) simultaneously.
- **Recommendation**: Build universal (`arm64` + `x86_64`) `walla-helper` or run native-arch CI packaging per target, update `category` (`public.app-category.productivity`) when rebranding, and include all 4 scripts in the Wave 7 rename checklist.

## Clean Areas / Notes
- **Preload / CSP / Vite pipeline (`electron.vite.config.ts`)**: `dist/electron/preload.cjs` bundles `ipc-manifest.ts` cleanly with zero non-`electron` external `require()` calls, matching `sandbox: true`; dev CSP nonce injection via `GOALLEAD_DEV_CSP_NONCE` matches `host-app.ts` and `src/renderer/main.tsx` (`get-nonce`).
- **`doctor.mjs` redaction & privacy**: `auth.json` emits only presence/expiry metadata; `voice-settings.json` uses a strict 9-key allowlist; `data/models/voice/` emits only dir names/file counts/byte totals; `recentLogs` (`main.log`, `pi-worker.log`, `voice-worker.log`) sit behind Pino redaction plus `redactSecrets()`. Raw audio, transcripts, API keys, and OAuth tokens are never surfaced (minor defense-in-depth note: `redactSecrets()` does not match `rt_...` refresh tokens or URL query parameters if ever logged in raw error strings).
- **`oauth-page.mjs` & `install-oauth-page.mjs` XSS/integrity**: `escapeHtml` escapes `& < > " '`, `oauthSuccessHtml` discards `_message`, `<meta http-equiv="Content-Security-Policy">` enforces `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`, and `install-oauth-page.mjs` checks exact `pi-ai@1.6.0` + SHA-256 before patching.
- **`vitest.config.ts`, `components.json`, `.githooks/pre-commit`**: Properly aligned with `test/ui/` (`setup.ts` fails on unexpected `console.error`), `src/renderer/components/ui`, and `npm run check`.
- **Note on `run-headless-tests.mjs`**: `preload.cjs` and `dist/renderer/` are excluded from `REQUIRED_DIST_ENTRIES` / `latestSourceMtime` (safe for Node-only tests, though deleting `preload.cjs` manually would not be caught before `test:headless`).
