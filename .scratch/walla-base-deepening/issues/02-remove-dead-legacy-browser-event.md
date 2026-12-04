# 02: 清除零生产者旧 event.browser 死分支

**What to build:** 移除 `domain.ts` 中已无任何生产者的历史 `browserEventSchema` 与 `event.browser` 字段，以及横跨协调层、存储层、渲染层与旧测试夹具中的全部残留分支，统一以规范 `event.browserAction` 作为唯一的浏览器执行事件来源（同时安全兼容读取历史库中可能残留的旧字段）。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/storage/domain.ts`, `src/storage/agent-store.ts`, `src/core/workbench.ts`, `src/browser/browser-outcome.ts`, `src/renderer/companion/GlanceBubble.tsx`, `src/renderer/workbench/ArtifactGallery.tsx`, `src/renderer/workbench/ExecutionTimeline.tsx`, `scripts/ui-smoke.mjs`, `test/electron-ipc.test.ts`, `test/workspace.test.ts`, `test/ui/companion.test.tsx`, `test/ui/task-detail.test.tsx`, `test/ui/workbench.test.tsx`
- Untouched: `GoalLeadApi` 外部方法签名、`src/electron/ipc-actions.ts`、`src/pi/`、`src/storage/store.ts`（SQLite v8 表结构不变）

**Canonical contracts:**
- `eventSchema`（`src/storage/domain.ts`）：移除 `browser?: ...` 可选字段及 `browserEventSchema` 导出，保留 `browserAction`、`plan`、`interaction`、`usage`、`usageHistorical` 且保持 `.strict()` 校验（新写入事件含未知 `browser` 键时按 Zod `.strict()` 拒绝）。
- 历史 SQLite `agent_events` 行兼容（`src/storage/agent-store.ts`）：读取持久化 JSON 时，若行数据仅含历史遗留 `browser` 键，解析阶段需安全忽略或归一化剥离该旧键而不抛出 Zod 校验崩溃。

- [ ] 全仓 `src/` 检索不再存在 `browserEventSchema` 或 `event.browser` 读取/分支逻辑；Renderer 组件中 `GlanceBubble.tsx`、`ArtifactGallery.tsx`、`ExecutionTimeline.tsx` 统一从 `event.browserAction` 读取动作与截图。
- [ ] 写入新事件传入 `{ kind: 'status', text: 'x', exitCode: null, browser: ... }` 时被 `eventSchema`（`.strict()`）拒绝。
- [ ] `test/agent-store.test.ts` 或 `test/workspace.test.ts` 新增边界测试：从 SQLite 读取带历史 `browser` 字段的旧 `agent_events` 记录时不会崩溃且可正常列出。
- [ ] `scripts/ui-smoke.mjs`、`test/electron-ipc.test.ts`、`test/workspace.test.ts`、`test/ui/companion.test.tsx`、`test/ui/task-detail.test.tsx`、`test/ui/workbench.test.tsx` 中所有夹具改用规范 `browserAction` 字段并全部通过。
- [ ] Verification commands pass: `npm run check && npm run build && npm test`
