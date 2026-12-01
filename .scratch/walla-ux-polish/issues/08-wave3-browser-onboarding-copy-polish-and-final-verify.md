# 08: 浏览器安装向导、核心错误话术人话化、全端去黑话收口与全量实机门禁

**Wave:** Wave 3  
**Covers:** `UX-33`, `UX-35`, `UX-36` + Wave 1–3 完整实机回归验收  
**Blocked by:** 06, 07  
**Status:** ready-for-agent

**What to build:** Finish the final layer of product polish across browser extension onboarding, host error ergonomics, copy quality, and complete end-to-end verification:
1. **Browser Onboarding, Live Status Clarity & URL Normalization (`UX-33`)**:
   - In `BrowserSection.tsx`, add a clean 3-step guide (`1. 打开 chrome://extensions` -> `2. 开启「开发者模式」` -> `3. 点击「加载已解压的扩展程序」并选择路径`) displaying `info.extensionPath` alongside a one-click `"复制路径"` button + `"打开扩展目录"`.
   - Separate WS server state vs actual browser pairing state (`桥接服务就绪 · 等待浏览器连接` vs `已连接 N 个浏览器`) instead of displaying misleading green `● 已运行` when 0 browsers are paired.
   - Normalize bare domains (`example.com` -> `https://example.com`) cleanly before `openBrowserTab` validation, update placeholder to `输入网址，如 example.com 或 https://...`, and clear `urls[browserId]` after successful `openBrowserTab`.
   - Show a live 60s countdown on pending pairing cards (`expiresAt`) and recovery guidance if the extension popup is in rejected/expired cooldown.
2. **Humanized Core Errors & Accurate Abort vs Timeout Distinction (`UX-35`)**:
   - Separate user-initiated abort vs execution timeout in `src/core/workbench.ts` (avoid merging both signals opaquely so timeout says `"执行超时（已超过 X 分钟上限），可尝试拆小任务后重试。"` while user cancel says `"任务已停止。"`).
   - Rewrite internal jargon across `src/core/workbench.ts` and `src/pi/pi-host.ts` (`"SDK 目录"` -> `"模型目录"`, `"空闲 Agent"` -> `"后台运行中的任务"`, `"操作标识/请求标识冲突"` -> `"操作状态已变化，请刷新后重试"`, `"Agent 进程退出状态尚未确认"` -> `"上一次任务仍在收尾退出中，请稍候几秒再试"`).
3. **UI Copy De-Jargonization Sweep (`UX-36`)**:
   - Replace developer jargon across UI & update tests explicitly:
     - `交付物（Artifact）` (`ArtifactGallery.tsx`) -> `任务截图`
     - `新建任务 Todo` (`PermanentChatView.tsx`) -> `作为独立任务`
     - `停止后台驻留` (`TaskDetail.tsx`) -> `释放后台会话`
     - `Phase 2 即将上线` (`UpcomingCapabilitySection.tsx`) -> `即将推出`
   - Update affected UI test assertions in `test/ui/workbench.test.tsx`, `test/ui/quick-look.test.tsx`, and `test/ui/settings.test.tsx` cleanly to match the polished user-facing copy (no assertions removed—only updated to assert the new canonical strings).

**Scope & file ownership:**
- **Owned files:**
  - `src/core/workbench.ts`
  - `src/pi/pi-host.ts`
  - `src/browser/browser-bridge-contract.ts` (optional domain-normalization helper or UI-side normalization before `openBrowserTab`)
  - `src/renderer/settings/BrowserSection.tsx`
  - `src/renderer/settings/UpcomingCapabilitySection.tsx`
  - `src/renderer/workbench/ArtifactGallery.tsx`
  - `src/renderer/workbench/PermanentChatView.tsx`
  - `src/renderer/workbench/TaskDetail.tsx`
  - `test/workspace.test.ts` (update/add assertions for timeout vs cancel copy & humanized errors)
  - `test/pi-host.test.ts`
  - `test/browser-bridge.test.ts`
  - `test/ui/workbench.test.tsx`
  - `test/ui/quick-look.test.tsx`
  - `test/ui/settings.test.tsx`
- **Untouched areas:** `src/electron/ipc-channels.ts` (remains 48 invoke channels), `src/storage/*`, `src/renderer/companion/*`.

**Requirements & edge cases:**
- **URL normalization boundary**: Only prepend `https://` when input contains no scheme (`!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)`) and looks like a host/domain; still strictly reject `javascript:`, `file:`, `data:`, `chrome://`, and invalid URLs via `browser-bridge-contract.ts`.
- **Timeout vs cancel signal tracking**: Track `let timedOut = false` cleanly inside `workbench.ts` when the timeout timer triggers `controller.abort()`, distinguishing timeout from explicit `cancelTask` / `pauseTask` / `archiveTask` / `deleteTask` aborts.
- **Keep core engineering redlines**: Preserve all 48 IPC channel contracts, Zod `.strict()`, zero `app.hide()`, zero closing user Chrome windows/tabs, and `data/pi/settings.json` / `auth.json` isolation.

**Acceptance criteria:**
- Zero occurrences of `"SDK 目录"`, `"空闲 Agent"`, `"交付物（Artifact）"`, `"Phase 2 即将上线"`, `"CodeLead"`, or `"GoalLead"` in any visible user-facing UI string or extension UI.
- Typing `example.com` in `BrowserSection` -> `打开网页` normalizes cleanly to `https://example.com` and clears the input on resolve.
- Full verification gate passes cleanly with zero skips/failures and live Electron walkthrough confirms all 36 audited issues (`UX-01`–`UX-36`) resolved.

**Verification commands:**
- `npm run check && npm run build`
- `npm test` (full `test:ui` + `test/*.test.ts` + `test/*.test.js`)
- `npm run package:smoke` (verify packaged artifact smoke passes)
- Comprehensive live Electron walkthrough covering Wave 1 + Wave 2 + Wave 3 journeys (Dark & Light, `1220×780` & `960×640`, zero console/page errors, screenshots reviewed).
