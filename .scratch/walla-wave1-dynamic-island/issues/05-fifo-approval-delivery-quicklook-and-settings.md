# 05: 单卡 FIFO 待办、短结果交付、岛内 QuickLook 与「快捷键与伴侣」设置同步

**What to build:** 用全新的单卡 FIFO `Intervention` 交互卡（`IslandApprovalCard`）、短结果交付卡（`IslandDeliveryCard`）与固定画布内 `QuickLookView` 容器（`IslandQuickLook`）替换旧版 `GlanceBubble` / 过渡包装；并同步更新设置页「快捷键与伴侣」，提供「专注/投屏隐身」开关与「唤出灵动岛」入口，移除废弃的「在桌面显示 WALLA 小方盒」与「重置小方盒位置」控件。本票据与票据 `04` 文件边界完全正交，可并行推进。

**Blocked by:** 03: 顶部灵动岛双形态壳体、环境活态（静息 / 悬停 / 两翼 / 拖拽投喂舱 / 预留槽位）与点击穿透交互

**Status:** done

**Spec & references:** [spec.md](../spec.md) · [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md) · [GLOSSARY.md](../../../GLOSSARY.md) · [DESIGN.md](../../../DESIGN.md) · [CODING_STANDARDS.md](../../../CODING_STANDARDS.md)

## Scope & File Ownership

- **Create**:
  - `src/renderer/companion/island-cards.css`（单卡 FIFO 待办卡、短结果交付卡与固定画布内 QuickLook 容器样式）
  - `test/ui/island-cards.test.tsx`（覆盖 FIFO 待办队列、`Plan`/`Input`/`needs_review` 交互与脏表单保护、短结果交付、岛内 QuickLook 嵌套大图 `Esc` 与草稿保护）
- **Modify**:
  - `src/renderer/companion/IslandApprovalCard.tsx`（实现票据 `03` 固定的 `IslandApprovalCardProps`，移除对 `GlanceBubble` 的依赖）
  - `src/renderer/companion/IslandDeliveryCard.tsx`（实现票据 `03` 固定的 `IslandDeliveryCardProps`，移除对 `GlanceBubble` 的依赖）
  - `src/renderer/companion/IslandQuickLook.tsx`（实现票据 `03` 固定的 `IslandQuickLookProps`，在固定透明画布内安全承载 `QuickLookView`）
  - `src/renderer/settings/HotkeyCompanionSection.tsx`（更新为顶部灵动岛设置文案与「专注/投屏隐身」「唤出灵动岛」控件，移除小方盒显隐与位置重置）
  - `test/ui/settings.test.tsx`（同步更新「快捷键与伴侣」设置断言）
- **Untouched**:
  - `src/renderer/companion/CompanionRoot.tsx`、`src/renderer/companion/IslandDrawer.tsx`、`src/renderer/companion/GlanceBubble.tsx`（留待票据 `06` 统一删除）、`src/renderer/components/QuickLookView.tsx`、`src/electron/*`

## Canonical Contracts

### 1. `IslandApprovalCard`（`surface === 'approval'`，实现 `IslandApprovalCardProps`）

- 数据来源：`selectPendingInterventions(workTasks, homeTaskId)`，严格排除 `homeTaskId` 与已归档 `Task`，按 FIFO 队列每次仅展示**单张卡片**（`N > 1` 时显示紧凑 `1 / N` 前后翻页按钮，绝不堆叠多张弹窗）。
- 支持全量 `Intervention` 子型并预留 Wave 4 `Approval` 样式：
  - `plan`：`respondToTaskPlan`（「接受方案」/「暂不采用」）；
  - `input`：`confirmation`（确认/拒绝）、选项按钮、`input` 单行文本回答、`questions` 多问表单（校验必填项后提交 `respondToTaskRequest`，2 题及以上同时提供「在工作台完整填写」）；
  - `needs_review`：`reviewBrowserOutcome`（「确认结果」）。
- 焦点、草稿保护与零缩放纪律：
  - 始终保持 `setCompanionDraftDirty({ dirty: true })` 并同步 `onDraftDirtyChange?.(...)`（避免切换至其他应用失焦丢失待办）；
  - **严禁调用 `resizeCompanion`**（高度受固定画布约束并支持内部滚动画布）；
  - 未填写答案且无开启弹层时按 `Esc` 调用 `setCompanionSurface({ action: 'collapse' })`；已有输入内容时按 `Esc` 保留表单不关闭。

### 2. `IslandDeliveryCard`（`surface === 'delivery'`，实现 `IslandDeliveryCardProps`）

- 选取 `companionState.unreadTaskIds` 对应的最新非 `Home` 未归档 `Task`（或最近已完成交付工作 `Task`），剥离 Markdown 标记展示紧凑摘要与状态标签；若任务最近事件包含浏览器动作截图，经 `getTaskScreenshot` 加载缩略图。
- 动作契约（全部不调用 `resizeCompanion`）：
  - 「直接预览」（Primary）：`setCompanionSurface({ action: 'open_preview', taskId, focus: true, clearUnreadTaskIds })`
  - 「继续追问」：`setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId, focus: true, clearUnreadTaskIds })`
  - 「在工作台展开」：`openMainWindow({ view: 'workbench', taskId })`
  - 「收起」（及 `Esc`）：`setCompanionSurface({ action: 'dismiss_delivery', clearUnreadTaskIds })`

### 3. `IslandQuickLook`（实现 `IslandQuickLookProps`）

- 在固定 `720×560` 透明画布内为 `QuickLookView` 提供带 `notch` 安全顶距与黑曜石墨边界的容器（不调用 `resizeCompanion`）；
- 当 `previewTaskId` 对应有效未归档 `Task` 时渲染 `<QuickLookView taskId={taskId} onClose={onClose} onOpenInWorkbench={onOpenInWorkbench} onDraftDirtyChange={onDraftDirtyChange} />`；任务失效时渲染清晰兜底提示并提供「收起预览」触发 `onClose()`；
- 内层放大图片 `[role="dialog"]` 打开时消费首次 `Esc`（不关闭预览）；预览内存在未发微调草稿时阻止单次 `Esc` 意外退出；草稿为空时 `Esc` 触发 `onClose()`（调用 `setCompanionSurface({ action: 'collapse' })`）。

### 4. 设置页「快捷键与伴侣」（`src/renderer/settings/HotkeyCompanionSection.tsx`）

- 保留「唤出快捷键」分组：`AppSelect` 选项与冲突 `Alert`（含「切换为备选快捷键」一键切换）。
- 将第二个 `SettingSection` 更新为 `title="顶部灵动岛"`：
  - `SettingRow`（`as="label"`）：`label="专注/投屏隐身"`，绑定 `Switch`：`checked={state?.stealth ?? false}`，`onCheckedChange={stealth => void run(() => getDesktopApi().setCompanionStealth({ stealth }))}`；
  - 动作按钮：「唤出灵动岛」→ `getDesktopApi().setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true })`；
  - 彻底移除「在桌面显示 WALLA 小方盒」与「重置小方盒位置」及所有 `setCompanionVisible` / `resetCompanionPosition` / `setCompanionMode` 调用。

## Acceptance Criteria

- [x] `IslandApprovalCard` 每次仅展示单张 FIFO `Intervention`（排除 `homeTaskId` 与已归档任务），多条待办可翻页切换；`plan`、`input`（`confirmation` / `options` / `input` / `questions` 必填校验）与 `needs_review` 均正确调用对应 IPC；填写内容时 `Esc` 不丢表单；零 `resizeCompanion` 调用。
- [x] `IslandDeliveryCard` 展示最新未读交付摘要与可选截图缩略图，点击「直接预览」「继续追问」「在工作台展开」「收起」及 `Esc` 准确触发对应 `setCompanionSurface` / `openMainWindow` 并清理 `unreadTaskIds`，零 `resizeCompanion` 调用。
- [x] `IslandQuickLook` 在固定透明画布内渲染 `QuickLookView`：放大截图 `[role="dialog"]` 消费首次 `Esc`；微调草稿非空时阻止单次 `Esc` 误关；清空草稿后 `Esc` 正常触发 `onClose()`；任务不存在时展示明确恢复操作而不崩溃。
- [x] 设置页「快捷键与伴侣」保留快捷键选择与冲突告警恢复，新增「专注/投屏隐身」开关（调用 `setCompanionStealth`）与「唤出灵动岛」按钮（调用 `setCompanionSurface`），且界面与代码中彻底无「小方盒」「投喂口」「重置小方盒位置」残留。
- [x] 遵守字号 `12/14/16/20/24px`、圆角、语义 `--danger-*`、仅经 `components/ui/` 导入 `@radix-ui/*` 与 `reduceMotion` 护栏（`npm run check:ui` 通过）。
- [x] Verification commands pass: `npm run check && npm run test:ui -- test/ui/island-cards.test.tsx test/ui/settings.test.tsx && npm test`.
