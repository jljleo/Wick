# 06: Track 3 — 共享 Composer 抽取、`app-store` 与灵动岛修复

**What to build:** 抽取 4 处 Composer 共享层（`useImagePasteDrop`、`useBrowserChoices`、`task-submission.ts`、`formatRelativeTime`）与 `IslandTaskList` 并清理 `'escape-hint'`/`handleCompanionEscape`/`clearVoiceDraft` 与 4 组死 CSS；修复 `app-store.ts` 并发乱序回写、`inspectedArchivedId` 误清、`submitted` 对账、404 僵尸芯片清理与 `lastErrorScope`/截图缓存淘汰；修复 `IslandDrawer`、`IslandQuickLook`、`CompanionRoot`、伴侣 `startupError` 与 `ErrorBoundary` 透明画布、穿透复位、`ImageContextBar` 透明弹窗遮罩、胶囊模式 8px 高度裁剪、`IslandLiveWings`/`IslandVoiceListening`/`IslandDropZone`/`IslandHoverPeek`/`IslandApprovalCard` 一致性与 `WallaBuddySvg` 隐藏态空跑和眨眼原点偏移。

**Blocked by:** 05

**Status:** done

**Item IDs covered:** `[S07-10+S08-11]` (共享层抽取与死代码清理), `S07-1`, `S07-2`, `S07-3`, `[S07-4+S09-11]`, `[S07-5+S09-7(unmount)]`, `S07-6`, `S07-7`, `S07-8`, `S07-9`

**Scope & file ownership:**
- **Owned files/dirs:** `src/renderer/hooks/use-image-paste-drop.ts` (新增), `src/renderer/hooks/use-browser-choices.ts` (新增), `src/renderer/lib/task-submission.ts` (新增), `src/renderer/lib/format-time.ts` (新增), `src/renderer/companion/IslandTaskList.tsx` (新增), `src/renderer/hooks/use-copy-feedback.ts`, `src/renderer/store/app-store.ts`, `src/renderer/lib/screenshot-cache.ts`, `src/renderer/App.tsx`, `src/renderer/components/ErrorBoundary.tsx`, `src/renderer/components/QuickLookView.tsx` (仅 unmount dirty cleanup 与 S09-7 对齐留给 Ticket 08 补字数), `src/renderer/companion/*`, `src/electron/window-topology.ts` (`handleCompanionEscape` 死代码清理) + `test/window-topology.test.ts`, `test/ui/app-store.test.tsx`, `test/ui/app.test.tsx`, `test/ui/companion.test.tsx`, `test/ui/island-drawer.test.tsx`, `test/ui/island-cards.test.tsx`, `test/ui/voice-companion.test.tsx`, `test/ui/screenshot-cache.test.tsx`
- **Untouched areas:** `src/renderer/workbench/*` 对共享 hook 的接入（Ticket 07）；`src/renderer/settings/*`（Ticket 08）

**Acceptance criteria:**
- `[S07-10+S08-11]`：共享 `useImagePasteDrop`、`useBrowserChoices`、`task-submission.ts`（`HOME_TITLE = 'WALLA · 专属对话'`）与 `formatRelativeTime` 可直接供抽屉与工作台消费；`IslandDrawer.tsx` 拆出 `IslandTaskList.tsx` 并移除 `'escape-hint'`；`window-topology.ts` 移除 `handleCompanionEscape`/`lastDirtyEscapeAt`/`escape-hint`；`app-store.ts` 移除 `clearVoiceDraft`；移除 `.command-model`、`.island-voice-bars`、`.island-target-identity`、`.island-drawer-hint`。
- `S07-1` & `S07-6`：`reloadAll` 与 `refreshTask` 具备代际守卫，前者同步触发 `reconcileImageSubmissions`，`runScopeSync('workspace')` 合并前核对任务存在；普通任务刷新不清 `inspectedArchivedId`；`reconcileImageSubmissions` 清理已删任务并按 `runId` 匹配清除 `submitted`；`lastError`/`lastErrorScope` 成对同步清除（含 `'voice'` scope）；`taskDetails` 有限额 LRU 淘汰；删除任务调用 `evictTaskScreenshots(taskId)`。
- `S07-2`, `S07-3`, `S07-7`, `S07-8`, `S07-9`：`IslandDrawer` 卸载清零 `draftDirty`、区分可编辑暂存图与 `submitted`、`discardStagedImage` 遇 `GOALLEAD_404` 同步移除失效芯片；语音草稿按首个有效任务消费不队头阻塞；`staleTarget` 在有其他标签时仍可见；409 覆盖 `homeTask` 且只按 `status === 'running'` 归因；`blurTimer` 读最新 `dirtyRef`；`App.tsx` `resetTask` 关闭 QuickLook、`Esc` 关闭任意语音错误、弹窗打开时拦截 `Cmd+1/2/\`；`useCopyFeedback` 具备卸载守卫；`IslandLiveWings`/`IslandVoiceListening`/`IslandDropZone`/`IslandHoverPeek`/`IslandApprovalCard`/`WallaBuddySvg` 全数按规格修复。
- `[S07-4+S09-11]` & `[S07-5+S09-7(unmount)]`：伴侣窗 `startupError` 与 `ErrorBoundary` 保留 `.companion-root.island-root` + 顶部紧凑 `.island-shell` 与 `data-island-hit="true"` 并释放穿透；`companion.css` 统一 `html:has(.companion-root) [role="dialog"]` 透明遮罩与 `--island-safe-top`；`CompanionRoot` 表面迁移清 `hoveringRef`/`overIslandRef`；`IslandQuickLook` `!valid` 与 `QuickLookView` 卸载均复位 `draftDirty` 且允许单次 `Esc` 收起；`.island-quicklook-body` 为 flex 列布局不裁剪输入框；pill 模式 `.island-drawer` `max-height: calc(100vh - var(--island-safe-top, 0px) - 32px)` 不裁底 8px。

**Verification commands:**
- `npm run test:ui -- test/ui/app-store.test.tsx test/ui/app.test.tsx test/ui/companion.test.tsx test/ui/island-drawer.test.tsx test/ui/island-cards.test.tsx test/ui/voice-companion.test.tsx test/ui/screenshot-cache.test.tsx`
- `node --test test/window-topology.test.ts`
- `npm run check`
