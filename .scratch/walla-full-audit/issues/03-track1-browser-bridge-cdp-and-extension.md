# 03: Track 1 — 浏览器桥接、WebSocket、CDP 中继与 Chromium 扩展修复

**What to build:** 关闭浏览器桥接与扩展侧的全部 P1/P2 缺陷：阻断单未认证 socket 多次 `pair_request` 占槽泄漏；修复 `LoopbackWsServer` `fail()`/Close 帧提前取消 `destroyTimer` 导致半关闭 fd 泄漏与 `close()` 挂死；修复 `respondPairing` 写盘期间超时/断连后残留凭证；收紧 `hello` `Origin` 校验、续帧上限前检、CDP `runtimeEnabling` 队列计数与 `Target.disposeBrowserContext` 拦截、`BrowserPeerSession.saveScreenshot` 建目录与 PNG 魔数、`BrowserCapability` 严格契约/符号链接防御、`openBrowserTabInputSchema` `safeUrl` 校验，以及 MV3 扩展冷启动竞态、手动断开闹钟复活、`debugger_attach` 断开残留和 `popup.js` 端口校验提示。

**Blocked by:** 02

**Status:** done

**Item IDs covered:** `S04-1`, `S04-2`, `S04-3`, `S04-4`, `S04-5`, `S04-6`, `S04-7`, `S04-8`

**Scope & file ownership:**
- **Owned files/dirs:** `src/browser/browser-bridge.ts`, `src/browser/loopback-ws.ts`, `src/browser/cdp-relay.ts`, `src/browser/browser-peer.ts`, `src/browser/browser-capability.ts`, `src/browser/browser-bridge-contract.ts`, `extensions/chromium/background.js`, `extensions/chromium/popup.js`, `test/browser-bridge.test.ts`, `test/loopback-ws.test.ts`, `test/cdp-relay.test.ts`, `test/browser-peer.test.ts`, `test/browser-driver.test.ts`, `test/browser-task-first.test.ts`
- **Untouched areas:** 保留 `GOALLEAD_BRIDGE_PORT`、`codelead-bridge-keepalive` 等 Wave 7 重命名占位；不实现 `S04-9`（标签租约/后台标签组）；保持永不关闭用户浏览器与标签页红线

**Acceptance criteria:**
- `S04-1`：同一连接发新 `pair_request` 时先清理该连接此前在 `pendingPairings` 中的待审项及定时器，不能多 `browserId` 占槽或令多个 `BrowserSession` 共享 `conn`。
- `S04-2`：`LoopbackWsServer` 的 `emitClose` 不取消 `destroyTimer`、也不提前从底层销毁跟踪集移除未触发 TCP `'close'` 的 socket，`server.close()` 即使面对半关闭对端也能在有界时间内结束。
- `S04-3`：`respondPairing` 在异步写入 `data/bridge.json` 前原子认领并锁定该 `pending` 项；若写盘期间服务关闭或连接断开，回滚已写入凭证并拒绝，绝不静默留下永久凭证。
- `S04-4`：`hello` 严格校验 `conn.origin !== credential.extensionOrigin`（带扩展 origin 绑定的凭证拒绝无 `Origin` 连接）；对 `4004`/`4000` 补充按 `browserId` 的限流冷却。
- `S04-5` & `S04-8`：`extensions/chromium/background.js` `loadConfig()` 单飞化、`ensureKeepAliveAlarm()` 仅在 `!manualDisconnect && !pairingBlocked` 时注册、`debugger_attach` 在 `attach` 后校验在线归属否则立即 `detach`；`popup.js` 与 `save_port` 严格校验 `1..65535` 整数端口并显式报错；`openBrowserTabInputSchema` 在 Zod 边界应用 `safeUrl`。
- `S04-6` & `S04-7`：`CdpRelay` 在 `closeConnection()` 取消排队命令时正确递减 `runtimeEnabling` 并拦截 `Target.disposeBrowserContext`；`loopback-ws.ts` 在解帧头时提前拒绝超限续帧；`BrowserPeerSession.saveScreenshot` 自动建目录（`0o700`）并校验 PNG 魔数；`BrowserCapability` `targetSchema` 加 `.strict()` 且 `resolveArtifactPath` 校验 `agentId`、`^browser-[0-9a-f-]+\.png$` 与 `lstat` 非符号链接 + `realpath` 越界保护。

**Verification commands:**
- `node --test test/browser-bridge.test.ts test/loopback-ws.test.ts test/cdp-relay.test.ts test/browser-peer.test.ts`
- Track 1 门禁：`npm run check && npm run build && npm test`
