# Slice 04: Browser & Extension
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| `src/browser/browser-bridge-contract.ts` | 220 | 2 findings | `openBrowserTabInputSchema` lacks `safeUrl` refine; W3+ tab-group/background flags absent |
| `src/browser/browser-bridge.ts` | 713 | 4 findings | Multi-`pair_request` socket leak, `respondPairing` write race, `Origin` bypass, W3/W6 lease/tab-ownership gaps |
| `src/browser/browser-capability.ts` | 207 | 1 finding | `resolveArtifactPath` skips `lstat`/filename/`agentId` checks; `targetSchema` uses `.passthrough()` |
| `src/browser/browser-driver.ts` | 147 | OK | Single-tab Playwright wrapper; `relay.close()` always precedes `browser.close()` |
| `src/browser/browser-peer.ts` | 300 | 1 finding | `saveScreenshot` omits `mkdir` and PNG magic verification before write |
| `src/browser/cdp-relay.ts` | 211 | 1 finding | `runtimeEnabling` leaks on cancelled queued commands; `Target.disposeBrowserContext` not blocked |
| `src/browser/loopback-ws.ts` | 451 | 3 findings | `fail()`/close frame cancels `destroyTimer` & leaks socket; `origin === undefined` default; late continuation limit check |
| `extensions/chromium/background.js` | 541 | 3 findings | Cold-start `browserId` race, `manualDisconnect` alarm resurrection, `debugger_attach` race, silent port fallback, W3/W7 traps |
| `extensions/chromium/manifest.json` | 15 | OK | MV3 minimal permissions (`tabs`, `debugger`, `storage`, `alarms`), no `host_permissions` |
| `extensions/chromium/popup.html` | 147 | OK | Static HTML + external `popup.js`; zero inline JS/handlers; WALLA branding |
| `extensions/chromium/popup.js` | 75 | 1 finding | Invalid port inputs silently coerced to `37219` without error feedback while focused |

## Findings
### [S04-1] [P1] [信任边界、隐私与安全] Single connection can queue multiple `pair_request`s, leaking `pendingPairings` and aliasing sessions
- **Location**: `src/browser/browser-bridge.ts:L519, L534-L537, L563-L606` (verified-static)
- **Evidence**:
  ```ts
  let pendingRequestId: string | null = null;
  ...
  const previous = [...this.pendingPairings.values()].find(item => item.browserId === message.browserId);
  ```
- **Impact**: An unauthenticated loopback socket can send 5 `pair_request` messages with distinct `browserId`s, saturating `pendingPairings` (limit 5 -> `4008` busy DoS for legitimate browsers). On disconnect, `onClose` only clears the last `pendingRequestId`, leaving up to 4 orphaned requests in the UI for 60s; if two are approved, both `BrowserSession`s share the same `conn`, so `onClose` (`find(item => item.conn === conn)`) leaves a ghost browser connected.
- **Recommendation**: Clear any existing entry in `this.pendingPairings` matching `item.conn === conn` (or `pendingRequestId`) before accepting a new `pair_request` on that socket.

### [S04-2] [P1] [编码与生命周期] `LoopbackWsServer` `fail()` and client Close frames cancel `destroyTimer`, leaking sockets and hanging `close()`
- **Location**: `src/browser/loopback-ws.ts:L172-L176, L247-L279, L343-L360` (verified-static)
- **Evidence**:
  ```ts
  const fail = (code: number, reason: string) => {
    sendClose(code, reason);
    emitClose(code, reason); // calls clearTimeout(destroyTimer) and connections.delete(tracker)
  };
  ```
- **Impact**: `sendClose()` half-closes via `socket.end()` and arms a 200 ms `destroyTimer` to force-destroy stalled peers, but `fail()` and `opcode === 0x8` immediately call `emitClose()`, which clears `destroyTimer` and removes `tracker` from `this.connections`. A peer that leaves its TCP write half open leaks the socket fd and can hang `server.close(() => resolve())` indefinitely during `HostApp.shutdown()`.
- **Recommendation**: Do not cancel `destroyTimer` or drop destroy-tracking in `emitClose()` before the TCP `'close'` event fires (keep a separate cleanup set or let `destroyTimer` clear only on TCP `'close'`).

### [S04-3] [P1] [编码与生命周期] `respondPairing` commits token to `data/bridge.json` even if pairing expires, is denied, or disconnects during async write
- **Location**: `src/browser/browser-bridge.ts:L238-L283` (verified-static)
- **Evidence**:
  ```ts
  await this.updateConfig(current => {
    if (this.pendingPairings.get(pending.requestId) !== pending) throw new UserError(...);
    return { version: 2, browsers: { ...current.browsers, [pending.browserId]: { ... } } };
  });
  if (this.closingPromise || this.pendingPairings.get(pending.requestId) !== pending) return;
  ```
- **Impact**: `updateConfig` captures `next` synchronously and awaits `writeBridgeConfig` on disk. If `pairTimeoutMs` expires, a concurrent `respondPairing(id, false)` denies it, the extension disconnects, or `bridge.close()` begins while `writeBridgeConfig` is in flight, `this.config = next` still commits the credential to `data/bridge.json` and `pairedBrowsers`, while L275 silently returns without sending `pair_approved` or throwing.
- **Recommendation**: Remove/claim `pending` from `pendingPairings` before `updateConfig` (or guard state transitions against an in-flight approval) and roll back or reject if the socket closes or server shuts down before delivery.

### [S04-4] [P2] [信任边界、隐私与安全] `extensionOrigin` check bypassed when `Origin` is omitted; no `pair_request` throttling on expiry/replacement
- **Location**: `src/browser/browser-bridge.ts:L269, L565-L616` and `src/browser/loopback-ws.ts:L81-L83` (verified-static)
- **Evidence**:
  ```ts
  if (!credential || !tokensMatch(credential.token, message.pairingToken)
    || (conn.origin !== undefined && conn.origin !== credential.extensionOrigin))
  ```
- **Impact**: Any local process omitting the `Origin` header (`conn.origin === undefined`) bypasses `credential.extensionOrigin` pinning if it acquires a token, and `rejectedUntil` only throttles explicit user denials (`respondPairing(..., false)`), allowing rapid `pair_request` spam immediately after `4004` expiry or `4000` replacement.
- **Recommendation**: Enforce `conn.origin !== credential.extensionOrigin` on `hello` (which still supports originless test fixtures paired without `Origin` while protecting extension-bound credentials), and apply cooldown/rate-limiting per `browserId` on `4004`/`4000`.

### [S04-5] [P2] [编码与生命周期] MV3 `background.js` keepalive resurrection on manual disconnect, cold-start `browserId` race, and `debugger_attach` race
- **Location**: `extensions/chromium/background.js:L52-L59, L154-L177, L268-L275, L540-L541` (verified-static)
- **Evidence**:
  - Top-level L540 runs `ensureKeepAliveAlarm()` unconditionally before `loadConfig()` checks `stored.manualDisconnect === true`.
  - `loadConfig()` lacks a shared in-flight promise when `connect()` (L541) and popup `getStatus()` (L396) run concurrently on first install, risking two different `crypto.randomUUID()` `browserId`s.
  - `debugger_attach` (L270-L271) awaits `chrome.debugger.attach` and adds `cmd.tabId` to `attachedTabs` without checking whether `closeActiveSocket()`/`onClose` ran meanwhile.
- **Impact**: Manual disconnect's cleared alarm is re-armed whenever any browser event wakes the service worker; concurrent cold boot + popup open can mismatch the paired vs stored `browserId`; disconnecting mid-`attach` leaves Chrome's debugger infobar stuck attached to the user's tab.
- **Recommendation**: Guard `ensureKeepAliveAlarm()` behind `!manualDisconnect && !pairingBlocked`; single-flight `loadConfig()`; and detach immediately after `await chrome.debugger.attach` if `!authenticated || ws !== socket`.

### [S04-6] [P2] [编码与生命周期 / 信任边界] `CdpRelay` leaks `runtimeEnabling` on cancelled queued commands and omits `Target.disposeBrowserContext`
- **Location**: `src/browser/cdp-relay.ts:L145-L151, L159-L179, L206-L209` (verified-static)
- **Evidence**:
  ```ts
  if (command.method === 'Runtime.enable') this.runtimeEnabling += 1;
  ...
  if (!this.pending.has(id)) return; // skips try/finally decrement on L207
  ```
- **Impact**: If `closeConnection()` clears a queued `Runtime.enable` before `handleMessage()` runs, `runtimeEnabling` never decrements; if a new connection attaches while `this.attached` is still true, all `Runtime.*` commands serialize unnecessarily. Also, `CdpRelay`'s single-tab command blocklist (L177) omits `Target.disposeBrowserContext`.
- **Recommendation**: Decrement `runtimeEnabling` in `closeConnection()` when cancelling queued `Runtime.enable` entries (or before returning on `!this.pending.has(id)`), and block `Target.disposeBrowserContext` at L177.

### [S04-7] [P2] [信任边界、隐私与安全] Late continuation frame size check in `LoopbackWsServer`; `BrowserCapability` / `BrowserPeerSession` screenshot & target schema gaps
- **Location**: `src/browser/loopback-ws.ts:L329-L331, L382-L384`; `src/browser/browser-peer.ts:L228-L233`; `src/browser/browser-capability.ts:L54-L57, L155-L174` (verified-static)
- **Evidence**:
  - `loopback-ws.ts` L382-L383 checks `fragmentTotal > this.maxPayloadBytes` only after buffering the entire continuation frame payload in `chunks`.
  - `BrowserPeerSession.saveScreenshot` writes without `mkdir(..., { recursive: true, mode: 0o700 })` or PNG magic verification; `BrowserCapability.resolveArtifactPath` uses `realpath` without `lstat` symlink rejection, `agentId` ownership check, or `^browser-<uuid>\.png$` pattern validation, and `targetSchema` uses `.passthrough()`.
- **Impact**: Fragmented frames up to `2 * 16 MiB` temporarily allocate extra buffers before rejecting `1009`; standalone `BrowserPeerSession` fails with `ENOENT` if `directory` wasn't pre-created; internal symlinks inside `session.directory` pass `resolveArtifactPath`.
- **Recommendation**: Reject `inFragment && opcode === 0x0 && fragmentTotal + len > this.maxPayloadBytes` at header parsing (before L331); add `mkdir` + PNG magic check in `saveScreenshot`; tighten `targetSchema` with `.strict()` and align `BrowserCapability.resolveArtifactPath` with `ScreenCapability`.

### [S04-8] [P2] [编码与生命周期] `popup.js` silently coerces invalid ports to `37219` without feedback; `openBrowserTabInputSchema` defers URL validation
- **Location**: `extensions/chromium/popup.js:L29, L67-L69`; `extensions/chromium/background.js:L34-L37`; `src/browser/browser-bridge-contract.ts:L71-L74` (verified-static)
- **Evidence**: `popup.js` sends `Number(portInput.value) || 37219`, `background.js` `normalizePort` silently maps invalid numbers (`0`, `70000`, `1.5`) to `37219`, and `render()` skips updating `portInput.value` while focused; `openBrowserTabInputSchema` uses `z.string().trim().min(1).max(2048)` without `safeUrl` refine.
- **Impact**: Users entering an invalid port silently connect to `37219` while the focused input continues displaying the invalid value; `openBrowserTab` IPC rejects unsafe URLs inside `openTab()` rather than at the Zod boundary.
- **Recommendation**: Validate integer `1..65535` ports explicitly in `popup.js` and `save_port` with visible error text, and use `safeUrl` in `openBrowserTabInputSchema`.

### [S04-9] [W3+] [设计与坏味道] Missing `(browserId, tabId)` lease, WALLA-owned tab tracking, and background tab-group options block Wave 3 & Wave 6 isolation
- **Location**: `src/browser/browser-bridge.ts:L314-L338`; `src/browser/browser-bridge-contract.ts:L71-L74, L148, L195`; `extensions/chromium/background.js:L2, L258` (verified-static)
- **Evidence**: `background.js:L258` hardcodes `chrome.tabs.create({ url: cmd.url, active: true })`; `BrowserBridgeServer` tracks `attachedTabs` as an unowned `Set<number>` (no-oping on duplicate `attachDebugger` at L326) and tracks no `wallaCreatedTabIds` set distinguishing WALLA-created tabs from user tabs; `ALARM_NAME` is still `'codelead-bridge-keepalive'`.
- **Impact**: Wave 3 background execution (`WALLA` Tab Group + closing only WALLA-created temporary tabs) and Wave 6 concurrent tasks (`(browserId, tabId)` exclusive lease) cannot avoid focus stealing, cross-task `detachDebugger` interference, or user-tab confusion without protocol/ownership changes; Wave 7 renaming `ALARM_NAME` without clearing `'codelead-bridge-keepalive'` on `onInstalled` will leave an orphaned periodic alarm in existing extension installs.
- **Recommendation**: Introduce lease tokens on `attachDebugger`/`detachDebugger`, optional `active`/tab-group options on `open_tab`, explicit `createdTabIds` ownership tracking for temporary-tab cleanup, and explicit legacy alarm cleanup on `onInstalled` in Wave 7.

## Clean Areas / Notes
- **User browser safety invariant holds**: No disconnect, stop, cancel, archive, delete, timeout, error, or shutdown path closes the user's browser or existing tabs (`chrome.tabs.remove` / `chrome.windows.remove` absent; `HostCommand` and `CdpRelay` block close operations; `BrowserDriver.close()` closes `relay` before `browser.close()`).
- **Credential & file isolation**: `data/bridge.json` uses `0o600` exclusive temp-file (`flag: 'wx'`) + atomic `rename`, preserves corrupt files instead of overwriting, and cleanly migrates legacy v1 configs (`browser-bridge.ts:L88-L124`).
- **URL & metadata sanitization**: `validateHttpUrl` / `isAllowedHttpUrl` allow only credential-free `http:`/`https:`, blocking `javascript:`, `file:`, `chrome:`, `data:`, and embedded credentials; `formatBrowserTargetPrompt` sanitizes control characters and escapes `</` inside `<untrusted_browser_target_metadata>`.
- **CDP ordering & click tab tracking**: `CdpRelay` serializes `Page.getFrameTree` before `Runtime.enable` without head-of-line blocking unrelated commands, and `BrowserPeerSession.executeClick` cleans up `abortWaits` and `onTabUpserted` listeners cleanly on completion or cancellation.
- **Deferred Wave 7 identifiers**: `GOALLEAD_BRIDGE_PORT` (`loopback-ws.ts:L129`) and `codelead-bridge-keepalive` (`background.js:L2`) are pinned by current tests and intentionally deferred to Wave 7 physical rename.
