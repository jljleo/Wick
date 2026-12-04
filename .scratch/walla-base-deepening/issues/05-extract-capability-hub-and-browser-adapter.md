# 05: 建立 CapabilityHub 并将浏览器迁为首个 adapter

**What to build:** 建立宿主机 `CapabilityHub` `seam` 与 `CapabilityAdapter` 协议，将现有日常浏览器工具分发、上下文提示格式化、里程碑截图/`Artifact` 归属读取及外部副作用 `needs_review` 判定收口到首个 `BrowserCapability` `adapter`，彻底解除 `agent-contract.ts`、`pi-session.ts`、`workspace-view.ts` 与 `Workbench` 对浏览器的硬绑定。

**Blocked by:** 02: 清除零生产者旧 event.browser 死分支, 04: 抽出统一 InterventionCoordinator

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/core/capability-hub.ts` (new), `src/browser/browser-capability.ts` (new), `src/browser/browser-outcome.ts`（合入 `browser-capability.ts` 并删除或仅保留内部实现）, `src/core/agent-contract.ts`, `src/core/workbench.ts`, `src/pi/pi-session.ts`, `src/pi/pi-browser.ts`, `src/storage/workspace-contract.ts`, `src/storage/workspace-view.ts`, `test/browser-peer.test.ts`, `test/browser-task-first.test.ts`, `test/workspace.test.ts`
- Untouched: `src/browser/browser-bridge.ts`、`src/browser/cdp-relay.ts`、`src/browser/browser-driver.ts`、`src/electron/`、`src/renderer/`

**Canonical contracts:**
- `CapabilityAdapter` & `CapabilityHub`（`src/core/capability-hub.ts`）：
  - `id: string`（如 `'browser'`）；
  - `execute(sessionId, payload)`：经 Zod `.strict()` 校验后执行能力动作并返还标准化事件与结果；
  - `formatContextPrompt(context)`：把附带的 `Context` 格式化为首段提示文本；
  - `resolveArtifactPath(sessionId, event, relativePath)`：校验事件归属与相对路径并定位允许读取的截图/`Artifact` 目录；
  - `isOutcomeUncertain(run, events): boolean`：评估当前 `Run` 是否存在需要用户复核的未确认外部副作用（取代存储层对 `browser-outcome.ts` 的反向导入）；
  - `cleanupSession(sessionId): Promise<void>`（注销/释放会话租约而不关闭用户浏览器或标签）。
- `peerActionSchema`（`src/core/agent-contract.ts`）：`kind: 'capability'`（含 `capability: string` 与能力载荷）或等效可扩展结构，不再让 `agent-contract.ts` 直接导入 `src/browser/browser-bridge-contract.ts` 中的浏览器私有校验细节（浏览器动作 schema 归位 `src/browser/` 并在 `BrowserCapability` `adapter` 边界校验）。
- `workspace-view.ts`：`taskSummary(store, taskId, options?)` 不再直接导入 `src/browser/browser-outcome.ts`，改为基于通用持久化事件/副作用判定或由调用方注入 `CapabilityHub` 的通用 `isOutcomeUncertain`。

- [ ] `src/core/agent-contract.ts` 不再直接导入 `src/browser/browser-bridge-contract.ts`；`src/storage/workspace-view.ts` 不再直接导入 `src/browser/browser-outcome.ts`。
- [ ] `Workbench` 中原 `formatBrowserTargetPrompt`、`captureMilestoneScreenshot`、`readScreenshot` 路径拼接与 `#peer` 浏览器动作格式化逻辑全部迁入 `CapabilityHub` + `BrowserCapability` `adapter`，`Task` 取消/删除/退出仍 100% 不关闭用户日常浏览器与标签。
- [ ] `src/pi/pi-session.ts` 通过通用能力工具装配接口接入工具与提示，不再硬编码浏览器专属系统指令模板。
- [ ] `test/browser-peer.test.ts` 清理绕过 `seam` 直测内部 helper `summarizeBrowserAction` 的断言，改在 `BrowserCapability` / `BrowserPeerSession` `seam` 验证动作摘要与错误分类；`browser-task-first.test.ts` 与 `workspace.test.ts` 全部通过。
- [ ] Verification commands pass: `npm run check && npm run build && npm test`
