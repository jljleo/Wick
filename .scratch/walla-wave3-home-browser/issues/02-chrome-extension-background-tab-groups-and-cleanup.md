# 02: Chrome 扩展后台化、`WALLA` 标签组与自建临时标签安全清理（`S04-9`）

**What to build:** 将 Chrome MV3 扩展升级为不抢焦点的后台加速通道：支持 `open_tab({ background: true })` 后台建标签并自动归入彩色 `WALLA` 标签组，保留聚焦窗口活跃标签元数据供宿主静默感知，并按会话追踪 `createdTabIds`，仅在任务正常成功且无需核对时清理自建中间临时标签，严守绝不关闭用户标签或浏览器的红线。

**Blocked by:** None (can start immediately)

**Status:** done

**Scope & file ownership:**
- Owned files:
  - `extensions/chromium/manifest.json`
  - `extensions/chromium/background.js`
  - `src/browser/browser-bridge-contract.ts`
  - `src/browser/browser-bridge.ts`
  - `src/browser/browser-peer.ts`
  - `src/browser/browser-capability.ts`
  - `src/pi/pi-browser.ts`（仅扩展 `open_tab` schema 的可选 `background` 参数）
  - `test/browser-bridge.test.ts`
  - `test/browser-peer.test.ts`
- Untouched areas: `src/core/workbench.ts`、`src/electron/*`、`src/renderer/*`、`src/pi/pi-session.ts`（调用清理与静默上下文装配归 Ticket 04）。

**Canonical contracts:**

```ts
// src/browser/browser-bridge-contract.ts
// open_tab action extends with optional background (defaults true in background execution)
// browserActionSchema open_tab variant:
z.object({
  name: z.literal('open_tab'),
  browserId: browserIdSchema,
  url: safeHttpUrlSchema,
  background: z.boolean().optional(),
}).strict()

// Active foreground tab summary exposed by BrowserBridgeServer:
export type ActiveBrowserTabContext = {
  browserId: string;
  browserName: string;
  tabId: number;
  title: string;
  url: string;
};
```

```ts
// src/browser/browser-bridge.ts
export class BrowserBridgeServer {
  openTab(browserId: string, url: string, options?: { background?: boolean; groupTitle?: string }): Promise<{ tabId: number }>;
  closeTab(browserId: string, tabId: number): Promise<void>;
  getActiveForegroundTab(): ActiveBrowserTabContext | null;
}
```

```ts
// src/browser/browser-capability.ts
export class BrowserCapability implements CapabilityAdapter {
  /** Close only WALLA-created temporary tabs for a session; never touches user-owned tabs. */
  cleanupTempTabs(sessionId: string, options: { allowCloseTempTabs: boolean }): Promise<void>;
  /** Snapshot currently tracked created tab IDs for a session (for tests/diagnostics). */
  getCreatedTabs(sessionId: string): Array<{ browserId: string; tabId: number }>;
}
```

## Acceptance criteria

- [x] `S04-9` / `extensions/chromium/manifest.json` 仅新增 `"tabGroups"` 权限，不新增主机权限、不修改扩展核心标识。
- [x] `S04-9` / `extensions/chromium/background.js` 处理 `open_tab` 时支持 `background`（为 `true` 时调用 `chrome.tabs.create({ url, active: false })` 不抢焦点），并在 `chrome.tabGroups` 可用时将该标签归入同窗口已有或新建的彩色 `WALLA` 标签组（标题 `'WALLA'`、颜色 `'orange'`）；若 `chrome.tabGroups` 不可用或抛错，静默降级为普通后台标签且不失败。
- [x] `S04-9` / `extensions/chromium/background.js` 支持严格校验后的 `close_tab` 指令（按 `tabId` 关闭单个标签，若标签已不存在则幂等成功）。
- [x] `src/browser/browser-bridge-contract.ts` 与 `src/pi/pi-browser.ts` 的 `open_tab` schema 严格（`.strict()`）支持可选 `background?: boolean`，向后兼容未传 `background` 的历史调用；`close_tab` **不暴露**为模型可调用工具（仅供宿主安全清理使用）。
- [x] `src/browser/browser-bridge.ts` 新增 `openTab(..., { background, groupTitle })`、`closeTab(browserId, tabId)` 与 `getActiveForegroundTab()`；`getActiveForegroundTab()` 优先从已连接浏览器的 `focusedWindowId` 选取当前 `active: true` 且为无凭据 `http:`/`https:` 的标签，未连接或无合法网页标签时返回 `null`。
- [x] `src/browser/browser-peer.ts` 在 `list_tabs` 返回中保留聚焦窗口/活跃状态语义（不再抹平判断前台活跃标签所需信息），`open_tab` 默认按后台模式 `background ?? true` 执行，并按会话记录所有由 `open_tab` 创建及 `click` 衍生 `openedTab` 的 `(browserId, tabId)` 到 `createdTabIds` 集合。
- [x] `S04-9` / `src/browser/browser-capability.ts` 实现 `cleanupTempTabs(sessionId, { allowCloseTempTabs })`：仅当 `allowCloseTempTabs === true` 时先安全 `detach` 再逐个关闭该会话 `createdTabIds` 中登记的自建标签并清空记录；当 `allowCloseTempTabs === false`（或调用常规 `cleanupSession(sessionId)`：停止/取消/失败/`needs_review`/删除/退出）时**绝不关闭任何标签页**，只释放调试连接；对任何未登记在 `createdTabIds` 中的用户原有标签页绝对不可关闭。
- [x] `test/browser-bridge.test.ts` 与 `test/browser-peer.test.ts` 覆盖：`manifest.json` 权限断言、后台无焦点打开 + `WALLA` 标签组创建与复用、`chrome.tabGroups` 缺失降级、`getActiveForegroundTab()` 聚焦窗口选择、`open_tab` + `click` 衍生 `openedTab` 追踪、成功清理自建临时标签、以及停止/取消/`needs_review`/用户原有标签零误关不变式。
- [x] Verification commands pass: `npm run check && node --test test/browser-bridge.test.ts test/browser-peer.test.ts`。

> 完票前在文末追加 `Owned file / Item ID → automated test / verification evidence` 证据表并单独提交本切片，再进入下游票据。

## Evidence

| Owned file / Item ID | Automated test / verification evidence |
| --- | --- |
| `extensions/chromium/manifest.json`: only adds `tabGroups`, no host permissions/identity change | `test/browser-bridge.test.ts` — "MV3 扩展 Manifest 与静态安全边界校验…" asserts permissions `['alarms','debugger','storage','tabGroups','tabs']`, `host_permissions` undefined, service worker/popup unchanged |
| `extensions/chromium/background.js`: `open_tab` background (`active:false`), `WALLA` orange tab group create/reuse, silent degrade | "真实 MV3 background.js …回环集成…" asserts `calls.tabCreates.at(-1)?.active === false`, group `{id:1,title:'WALLA',color:'orange'}`, second tab reuses group 1, deleting `chrome.tabGroups` still opens background tab without failure |
| `extensions/chromium/background.js`: strict `close_tab`, idempotent when tab absent | Same integration test closes each temp tab twice, asserts extension still succeeds and `tabs.remove` only targets tracked ids; static manifest test allows exactly one `tabs.remove` inside `close_tab` and forbids `windows.remove` |
| `browser-bridge-contract.ts` + `pi-browser.ts`: strict optional `background`, `close_tab` not a model action | `test/browser-peer.test.ts` — "浏览器 peer 只接受固定动作…" rejects extra fields; schema test; `open_tab` tool forwards `background`; `browserActionSchema` has no `close_tab` |
| `browser-bridge.ts`: `openTab({background,groupTitle})`, `closeTab`, `getActiveForegroundTab` | `test/browser-bridge.test.ts` — "BrowserBridgeServer focusTab 与 openTab …" asserts forwarded `background/groupTitle`, `close_tab` command, invalid tabId 400 / unknown browser 404, foreground picks focused-window active tab and rejects credential URL |
| `browser-peer.ts`: `list_tabs` keeps `focusedWindowId`, `open_tab` default `background ?? true`, `createdTabIds` tracks open_tab + click `openedTab` | `test/browser-peer.test.ts` — "list_tabs 只向模型返回…" now requires `"focusedWindowId":1`; "S04-9：open_tab 默认后台创建…" asserts `[{background:true},{background:false}]` and tracked ids; Playwright click test asserts `peer.createdTabs()` includes opened tabs 2 and 3 |
| `browser-capability.ts`: `cleanupTempTabs` only with `allowCloseTempTabs:true`; false/`cleanupSession` close zero tabs, only release debug connection | "S04-9：cleanupTempTabs 仅在允许时关闭自建标签…" asserts false/`cleanupSession` produce `closed: []` while peer closes; true closes only tracked 77 |
| Never close user-owned/unregistered tabs or browser | Integration test asserts tabs 101/102 never appear in `calls.tabRemoves`; cleanup only iterates `createdTabIds`; `cleanupSession` never calls `closeTab` |
| Verification commands | `npm run check` ✅; `node --test test/browser-bridge.test.ts test/browser-peer.test.ts` ✅ 48/48 pass |
