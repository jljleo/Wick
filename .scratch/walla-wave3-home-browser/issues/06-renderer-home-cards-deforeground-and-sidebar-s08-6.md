# 06: 工作台与灵动岛前端切换、彻底去前台化与 `TaskSidebar` 消债（`S07-11` / `S08-12` / `S09-14` / `S08-6`）

**What to build:** 完成主工作台、顶部灵动岛与 Zustand 状态层的 Wave 3 改造：消费独立 `Home` 状态与持久化 `Home ↔ Task` 卡片（含 `queued` 态、暂停/取消、跳转与「改为新任务」），解除 `workspace.busy` 对 `Home` 的全局锁死，彻底移除顶栏浏览器胶囊、四处手动选 Tab 控件及 `Home` 手动「转为任务」开关，补齐登录墙/未连扩展时的一次性温和配对引导，并全量核销 `S08-6`（`TaskSidebar` 列表交互债务）。

**Blocked by:** 05

**Status:** done

**Scope & file ownership:**
- Owned files:
  - `src/renderer/store/app-store.ts`
  - `src/renderer/App.tsx`
  - `src/renderer/components/ai-elements/prompt-input.tsx`
  - `src/renderer/hooks/use-browser-choices.ts`（删除或收缩至仅设置页需要，无残留死代码）
  - `src/renderer/workbench/WorkbenchView.tsx`
  - `src/renderer/workbench/PermanentChatView.tsx`
  - `src/renderer/workbench/TaskComposer.tsx`
  - `src/renderer/workbench/TaskDetailView.tsx`
  - `src/renderer/workbench/TaskSidebar.tsx`
  - `src/renderer/workbench/QuickLookView.tsx`
  - `src/renderer/workbench/HomeTaskRefCard.tsx`（新建：工作台与灵动岛共享的持久化 `Home ↔ Task` 卡片组件）
  - `src/renderer/companion/IslandDrawer.tsx`
  - `src/renderer/companion/IslandTaskList.tsx`
  - `src/renderer/lib/task-status.ts`（或既有状态词典模块，补齐 `'queued'` → 「排队中」）
  - `test/ui/app-store.test.tsx`
  - `test/ui/app.test.tsx`
  - `test/ui/workbench.test.tsx`
  - `test/ui/task-detail.test.tsx`
  - `test/ui/island-drawer.test.tsx`
  - `test/ui/quick-look.test.tsx`
- Untouched areas: `src/renderer/settings/*`（保留「设置 → 浏览器」完整管理能力，仅通过既有 `openSettings('browser')` 跳转）、`src/core/*`、`src/electron/*`、`src/storage/*`。

**Canonical contracts:**

```ts
// src/renderer/store/app-store.ts
// AppStore holds dedicated `homeDetail: HomeDetail | null` alongside `workspace: WorkspaceSnapshot | null` (where workspace.tasks excludes Home).
// Per-scope / per-run image submission tracking replaces single-slot submitted collision:
// submittedByRun: Record<string, { taskId: string; runId: string; imageIds: string[] }>
// Actions:
// - refreshHome(): Promise<void>
// - sendHomeMessage(input: { text: string; requestId?: string; stagedImageIds?: string[] }): Promise<HomeDetail>
// - reassignContinuedTask(dispatchId: string): Promise<{ task: TaskSummary; home: HomeDetail }>
```

```ts
// src/renderer/workbench/HomeTaskRefCard.tsx
export type HomeTaskRefCardProps = {
  item: HomeTaskRef;
  compact?: boolean; // true inside Dynamic Island narrow drawer
  onOpenTask: (taskId: string) => void;
  onPauseTask: (taskId: string) => void;
  onCancelTask: (taskId: string) => void;
  onReassignTask: (dispatchId: string) => void;
};
```

## Acceptance criteria

- [x] `S07-11` / `S09-14` / `src/renderer/store/app-store.ts` 接入独立 `homeDetail`、移除 `selectWorkTasks` 对 `homeTaskId` 的前端过滤拼凑；`Home` 发送不再被后台 `workspace.busy` 阻断；图片提交对账改为按 `runId` / 作用域独立跟踪，多任务先后入队/执行互不覆盖。
- [x] `src/renderer/App.tsx` 移除顶栏常驻「浏览器连接数」胶囊（保留主题切换与任务面板折叠，保留设置入口）；任何 UI 状态文案均遵循 [GLOSSARY.md](../../../GLOSSARY.md)（无 `Browser Agent`、无「待办」混称）。
- [x] 去前台化清理（`src/renderer/components/ai-elements/prompt-input.tsx`、`src/renderer/hooks/use-browser-choices.ts`、`src/renderer/workbench/PermanentChatView.tsx`、`src/renderer/workbench/WorkbenchView.tsx`、`src/renderer/workbench/TaskComposer.tsx`、`src/renderer/companion/IslandDrawer.tsx`）：
  - 移除四处 Composer 的手动「选择浏览器标签页」控件（含 `IslandDrawer` 的 `<Select aria-label="网页标签">`）及无用导出/死代码；
  - 移除 `PermanentChatView` 手动「转为任务」开关与 `/task ` 前缀；
  - 保留侧栏低调的「`+` 新建任务」按钮与 `Cmd/Ctrl+N` 手动兜底，保留全部输入区的看屏、粘贴与拖入图片能力。
- [x] `S08-12` / `src/renderer/workbench/HomeTaskRefCard.tsx`、`PermanentChatView.tsx`、`WorkbenchView.tsx`、`IslandDrawer.tsx`：
  - 删除 `WorkbenchView` 中的纯内存 `taskReferenceIds` React state；
  - 主工作台 `Home` 与灵动岛「对话」页直接从 `homeDetail.taskRefs` 渲染持久化任务卡片，展示实时状态（含 `queued`「排队中」）、一键跳转、暂停/取消（对 `running`/`queued` 可用）及自动续接卡上的「改为新任务」按钮；
  - 后台有任务运行时，主工作台 `Home` 与灵动岛「对话」页输入框仍保持可用且可发送。
- [x] `src/renderer/workbench/TaskDetailView.tsx`、`QuickLookView.tsx`、`IslandTaskList.tsx`：
  - 完整呈现 `'queued'`（排队中）状态徽标与随时取消按钮；
  - 在 `TaskDetailView` / `Home` 中，仅当工具结果或事件标明因登录墙/动态网页需要已连接浏览器扩展且当前未连接扩展时，渲染一次性温和的「前往设置配对浏览器扩展」引导按钮（点击跳 `openSettings('browser')`），平时零提示；
  - `QuickLookView` 与 `TaskComposer` 支持排队态发送/取消提示而不误锁 `Home`。
- [x] `S08-6` / `src/renderer/workbench/TaskSidebar.tsx` 全部 6 项独立修复：
  - 方向键导航严格按视觉分组顺序遍历，且在重命名输入框聚焦时放行方向键不抢焦点；
  - 待处理/排队角标与宿主 FIFO 顺序同步；
  - 归档任务正文搜索补全覆盖，并对并发详情检索加并发上限与代际取消守卫防请求风暴；
  - 组件卸载时清理全部 window 级拖拽/指针监听器；
  - 内联重命名强制 160 字上限并加 IME `isComposing` 组合态守卫（回车选词不误提交）；
  - 删除任务失败报错展示在可见且不被弹窗/底部遮挡的位置。
- [x] UI 测试全通过：`test/ui/app-store.test.tsx`、`test/ui/app.test.tsx`、`test/ui/workbench.test.tsx`、`test/ui/task-detail.test.tsx`、`test/ui/island-drawer.test.tsx`、`test/ui/quick-look.test.tsx` 均补充并覆盖上述新行为与 `S08-6` 回归断言，零未预期 `console.error`。
- [x] Verification commands pass: `npm run check && npm run test:ui`。

> 完票前在文末追加 `Owned file / Item ID → automated test / verification evidence` 证据表并单独提交本切片，再进入 Ticket 07。

## Evidence

| Owned file / item | Automated test / verification evidence |
| --- | --- |
| `src/renderer/store/app-store.ts` (`homeDetail`, `submittedByRun`, Home actions) | `test/ui/app-store.test.tsx` (Home/workspace sync, image reconciliation), `test/ui/screen-context.test.tsx` (Home image sends) |
| `src/renderer/App.tsx` (remove browser pill) | `test/ui/app-store.test.tsx` "顶栏不再展示浏览器连接计数", `test/ui/app.test.tsx` topbar test |
| `prompt-input.tsx` / deleted `use-browser-choices.ts` / `TaskComposer.tsx` de-foreground | `test/ui/workbench.test.tsx`, `test/ui/task-detail.test.tsx`, `test/ui/screen-context.test.tsx` assert no manual tab picker |
| `PermanentChatView.tsx` Home-only flow | `test/ui/workbench.test.tsx` S08-4 Home send during busy, handoff test; `test/ui/screen-context.test.tsx` Home image send |
| `HomeTaskRefCard.tsx` / `WorkbenchView.tsx` / `IslandDrawer.tsx` persistent refs | `test/ui/island-drawer.test.tsx` Home preview/cards; `test/ui/workbench.test.tsx` Home flows; `npm run check:ui` passes |
| `TaskDetail.tsx` / `QuickLookView.tsx` / `IslandTaskList.tsx` queued + pairing hint | `test/ui/task-detail.test.tsx` queued cancel and no manual browser picker; `test/ui/quick-look.test.tsx`; `test/ui/island-drawer.test.tsx` |
| `TaskSidebar.tsx` S08-6 (group order/nav, archived search, listener cleanup, rename IME/160, delete error) | `test/ui/workbench.test.tsx` sidebar search/FIFO/rename/delete; `npm run check:ui` |
| Full verification | `npm run check` ✅; `npm run test:ui` ✅ 15 files / 271 tests |
