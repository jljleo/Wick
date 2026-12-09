# 02: Chrome 扩展后台化、`WALLA` 标签组与自建临时标签安全清理（`S04-9`）

**What to build:** 将 Chrome MV3 扩展升级为不抢焦点的后台加速通道：支持 `open_tab({ background: true })` 后台建标签并自动归入彩色 `WALLA` 标签组，保留聚焦窗口活跃标签元数据供宿主静默感知，并按会话追踪 `createdTabIds`，仅在任务正常成功且无需核对时清理自建中间临时标签，严守绝不关闭用户标签或浏览器的红线。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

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

- [ ] `S04-9` / `extensions/chromium/manifest.json` 仅新增 `"tabGroups"` 权限，不新增主机权限、不修改扩展核心标识。
- [ ] `S04-9` / `extensions/chromium/background.js` 处理 `open_tab` 时支持 `background`（为 `true` 时调用 `chrome.tabs.create({ url, active: false })` 不抢焦点），并在 `chrome.tabGroups` 可用时将该标签归入同窗口已有或新建的彩色 `WALLA` 标签组（标题 `'WALLA'`、颜色 `'orange'`）；若 `chrome.tabGroups` 不可用或抛错，静默降级为普通后台标签且不失败。
- [ ] `S04-9` / `extensions/chromium/background.js` 支持严格校验后的 `close_tab` 指令（按 `tabId` 关闭单个标签，若标签已不存在则幂等成功）。
- [ ] `src/browser/browser-bridge-contract.ts` 与 `src/pi/pi-browser.ts` 的 `open_tab` schema 严格（`.strict()`）支持可选 `background?: boolean`，向后兼容未传 `background` 的历史调用；`close_tab` **不暴露**为模型可调用工具（仅供宿主安全清理使用）。
- [ ] `src/browser/browser-bridge.ts` 新增 `openTab(..., { background, groupTitle })`、`closeTab(browserId, tabId)` 与 `getActiveForegroundTab()`；`getActiveForegroundTab()` 优先从已连接浏览器的 `focusedWindowId` 选取当前 `active: true` 且为无凭据 `http:`/`https:` 的标签，未连接或无合法网页标签时返回 `null`。
- [ ] `src/browser/browser-peer.ts` 在 `list_tabs` 返回中保留聚焦窗口/活跃状态语义（不再抹平判断前台活跃标签所需信息），`open_tab` 默认按后台模式 `background ?? true` 执行，并按会话记录所有由 `open_tab` 创建及 `click` 衍生 `openedTab` 的 `(browserId, tabId)` 到 `createdTabIds` 集合。
- [ ] `S04-9` / `src/browser/browser-capability.ts` 实现 `cleanupTempTabs(sessionId, { allowCloseTempTabs })`：仅当 `allowCloseTempTabs === true` 时先安全 `detach` 再逐个关闭该会话 `createdTabIds` 中登记的自建标签并清空记录；当 `allowCloseTempTabs === false`（或调用常规 `cleanupSession(sessionId)`：停止/取消/失败/`needs_review`/删除/退出）时**绝不关闭任何标签页**，只释放调试连接；对任何未登记在 `createdTabIds` 中的用户原有标签页绝对不可关闭。
- [ ] `test/browser-bridge.test.ts` 与 `test/browser-peer.test.ts` 覆盖：`manifest.json` 权限断言、后台无焦点打开 + `WALLA` 标签组创建与复用、`chrome.tabGroups` 缺失降级、`getActiveForegroundTab()` 聚焦窗口选择、`open_tab` + `click` 衍生 `openedTab` 追踪、成功清理自建临时标签、以及停止/取消/`needs_review`/用户原有标签零误关不变式。
- [ ] Verification commands pass: `npm run check && node --test test/browser-bridge.test.ts test/browser-peer.test.ts`。

> 完票前在文末追加 `Owned file / Item ID → automated test / verification evidence` 证据表并单独提交本切片，再进入下游票据。
