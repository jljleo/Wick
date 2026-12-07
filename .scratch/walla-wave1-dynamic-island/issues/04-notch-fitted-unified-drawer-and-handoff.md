# 04: 刘海贴合 [对话 | 任务 N] 统一抽屉、三段式底栏与跨窗多模态交接

**What to build:** 用全新的刘海贴合 `[对话 | 任务 N]` 顶部统一抽屉替换 `IslandDrawer.tsx` 的旧版过渡包装，在固定透明画布内交付零 OS 窗口缩放的完整交互闭环：顶部分段切换「对话（连接 `Home` 专属对话并支持附着追问指定 `Task` 或新建独立 `Task`）」与「任务 `N`（实时活跃工作 `Task` 进度、暂停/取消、追问、岛内预览与跳转主工作台）」；落地冻结三段式底栏（`[麦克风槽位] + [+ Context | 无内框自适应输入框 | ComposerModelPicker | 语音播报槽位 | ↑ 发送] + [⤢ 展开工作台]`），补齐 Wave 2 麦克风/播报按钮诚实提示、Phase 2A 看屏/选窗/粘贴/拖图与网页标签 `Context`、非视觉模型阻断、`handoffId` + `handoff-ack` 原子交接，以及 `blur` / 内层 Radix 弹层 `Esc` / 1.8 秒双击 `Esc` / IME 组合态保护。

**Blocked by:** 03: 顶部灵动岛双形态壳体、环境活态（静息 / 悬停 / 两翼 / 拖拽投喂舱 / 预留槽位）与点击穿透交互

**Status:** done

**Spec & references:** [spec.md](../spec.md) · [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md) · [GLOSSARY.md](../../../GLOSSARY.md) · [DESIGN.md](../../../DESIGN.md) · [CODING_STANDARDS.md](../../../CODING_STANDARDS.md)

## Scope & File Ownership

- **Create**:
  - `src/renderer/companion/island-drawer.css`（`[对话 | 任务 N]` 抽屉、三段式底栏与任务清单样式）
  - `test/ui/island-drawer.test.tsx`（抽屉分段切换、`Home` 懒创建与发送/追问/新建、任务控制、三段式底栏、Wave 2 槽位提示、多模态/模型选择器、`handoff-ack` 与 `Esc`/IME/`blur` 边界测试）
- **Modify**:
  - `src/renderer/companion/IslandDrawer.tsx`（实现票据 `03` 固定的 `IslandDrawerProps`，移除对 `CommandBar` 的包装依赖）
  - `test/ui/screen-context.test.tsx`（将伴侣端多模态弹层/交接测试从旧 `CommandBar` + `resizeCompanion` 断言迁移至固定画布 `IslandDrawer`，断言零 `resizeCompanion` 调用）
- **Untouched**:
  - `src/renderer/companion/CompanionRoot.tsx`、`src/renderer/companion/IslandApprovalCard.tsx`、`src/renderer/companion/IslandDeliveryCard.tsx`、`src/renderer/companion/IslandQuickLook.tsx`、`src/renderer/companion/CommandBar.tsx`（留待票据 `06` 统一删除）、`src/renderer/settings/*`、`src/electron/*`

## Canonical Contracts

### 1. 槽位契约与顶部分段切换

- 实现票据 `03` 锁定的 `IslandDrawerProps`：
  ```ts
  {
    draft: string;
    setDraft: Dispatch<SetStateAction<string>>;
    target: BrowserTarget | undefined;
    setTarget: Dispatch<SetStateAction<BrowserTarget | undefined>>;
    request: RefObject<DrawerRequestRef>;
    dropNotice: string | null;
    onClearDropNotice: () => void;
  }
  ```
- 顶部通过 `src/renderer/components/ui/segmented-control.tsx` 或 `src/renderer/components/ui/tabs.tsx` 渲染 `[对话 | 任务 N]`：
  - `N` 为当前未归档工作 `Task` 数量（`selectWorkTasks(workspace?.tasks ?? [], homeTaskId).filter(task => task.archivedAt === null).length`，严格排除 `homeTaskId` 与已归档任务）；
  - 切换标签调用 `setCompanionSurface({ action: 'open_drawer', tab, focus: true })` 与宿主权威状态 `companionState.drawerTab` 保持同步；
  - `notch` 形态下内容顶部预留 `>= var(--island-safe-top)` 安全距，**严禁调用 `resizeCompanion`**。

### 2. 「对话」标签页路由与发送边界

- 支持三类目标切换（默认 `'home'`；当 `companionState.commandTaskId` 指定有效未归档工作 `Task` 时默认切至 `'task'`）：
  1. `Home` 专属对话（默认）：绑定 `companionState.homeTaskId`；若 `homeTaskId` 为空或已归档，发送首条消息时先经 `createTask({ title: 'WALLA · 专属对话', operationId })` 懒创建并调用 `setAppPreferences({ homeTaskId })` 持久化，展示最近紧凑 `Home` 消息与明确上下文标识（Wave 1 不提前实现 Wave 3 Agent 自动拆任务）；
  2. 附着追问指定 `Task`：对 paused 状态调用 `interveneTask`，其余可发送态调用 `sendTaskMessage`；
  3. 新建独立 `Task`：经 `createTask` + `sendTaskMessage` 发起独立工作任务。
- 完整延续既有发送保障：
  - `request` Ref 持有 `operationId` / `requestId` 幂等键（修改暂存图集合时重建 `requestId`），支持仅图片发送、在 `INTERNAL_ERROR` 时经 `getTaskSubmission` 对账恢复、`trackImageSubmission('companion', ...)`、非视觉模型阻断（提示并保留暂存图）以及失效网页标签前置拦截；
  - 展示来自 `drop_zone` 传入的 `dropNotice`（非图片文件跳过提示）且允许用户显式关闭（`onClearDropNotice`）。

### 3. 「任务 N」标签页实时清单与操作

- 展示未归档工作 `Task` 的状态徽标（复用 `getTaskStatusMeta`）、最新步骤摘要（`action` / 失败原因 / 待办提示）与最近更新时间；
- 支持就地操作：对 `running` 任务触发 `pauseTask` / `cancelTask`、点击「追问」切至 `'chat'` 并锁定该 `Task`、点击「预览」调用 `setCompanionSurface({ action: 'open_preview', taskId, focus: true })`、点击「在工作台展开」调用 `openMainWindow({ view: 'workbench', taskId })`。

### 4. 三段式底栏与焦点 / 交接 / `Esc` 保护

- 底栏结构：`[麦克风槽位] + [+ Context | 无内框自适应输入框 | ComposerModelPicker | 语音播报槽位 | ↑ 发送] + [⤢ 展开工作台]`：
  - 麦克风按钮（`aria-label="语音输入"`）与播报槽位按钮（`aria-label="语音播报"`）点击展示非破坏性诚实轻提示（如「语音交互将在 Wave 2 接入」/「语音播报将在 Wave 2 接入」），不改动草稿或抛出错误；
  - `+ Context` 集成 Phase 2A `ImageContextBar`（光标所在屏、选择特定窗口、粘贴、拖入、预览大图、移除暂存图与清空看屏报错）与网页标签选择器（经 `components/ui/select.tsx` 或 `popover.tsx` 包装，无直接 `@radix-ui/*` 导入）；
  - `<textarea data-testid="companion-command-input">` 随内容自适应增高并在固定画布内滚动，严格忽略 `event.nativeEvent.isComposing` 下的 `Enter`/`Esc`；
  - 嵌入 `ComposerModelPicker`（`side="bottom"`，传递目标 `taskId`，切换思考强度与视觉模型保护）；
  - 发送按钮在未配置模型或含图但当前模型不支持视觉时降级为 `secondary`。
- `⤢` 按钮触发 `openMainWindow({ view: 'workbench', ...(targetTaskId ? { taskId: targetTaskId } : {}), ...(hasHandoff ? { handoff: { text: draft, taskId: targetTaskId ?? null, handoffId, target, stagedImageIds } } : {}) })`：
  - 仅在收到匹配的 `handoff-ack` 且 `ok !== false` 时清理已交接的文本、`target`、`attachedTaskId` 与 `companion` 暂存图；失败或超时（10s）保留全部原草稿与暂存图并提示重试。
- `setCompanionDraftDirty({ dirty })` 在存在未发文本、暂存图片或已选网页 `Context` 时同步为 `true`；内层 Radix 弹层（`[data-radix-popper-content-wrapper], [role="dialog"], [role="listbox"]`）优先消费首次 `Esc`；无弹层时，空草稿单按 `Esc` 调用 `setCompanionSurface({ action: 'collapse' })`，脏草稿在 1.8 秒内双按 `Esc` 收起（首按提示再按收起）。

## Acceptance Criteria

- [x] 顶部 `[对话 | 任务 N]` 分段切换正确计数未归档工作 `Task`（排除 `homeTaskId` 与已归档任务）并与 `setCompanionSurface` 双向同步；在 `notch` 形态下保留安全顶距；全交互周期（输入换行、暂存 6 张图、打开窗口列表/模型选择器/图片预览弹窗）对 `resizeCompanion` 调用次数严格为 **0**。
- [x] `对话` 页默认连接 `Home`（`homeTaskId` 为空时懒创建并调用 `setAppPreferences({ homeTaskId })` 持久化），同时支持切换至具体 `Task` 追问（paused 走 `interveneTask`）及新建独立 `Task`；支持仅图片发送、失败保图重试与 `INTERNAL_ERROR` 对账恢复。
- [x] `任务 N` 页实时列出未归档工作 `Task`，可触发暂停/取消、`open_preview` 岛内预览、切回 `对话` 追问与跳转主工作台；无工作任务时呈现清晰空态而非报错。
- [x] 三段式底栏布局完整，点击麦克风或语音播报槽位显示清晰的 Wave 2 排期提示且不破坏现有草稿；来自 `drop_zone` 的 `dropNotice` 正确显示并可关闭。
- [x] Phase 2A 看屏/选窗/粘贴/拖图、网页标签附加/失效提示、`ComposerModelPicker` 就地切换与非视觉模型发送阻断全部正常工作；`test/ui/screen-context.test.tsx` 伴侣场景全绿。
- [x] `handoffId` + `handoff-ack` 原子交接在 `openMainWindow` 报错或 `handoff-ack { ok: false }` 时保留原草稿/图片/网页标签，仅在 `handoff-ack { ok: true }` 后精确清理。
- [x] 内层 Radix 弹层打开时 `Esc` 仅关弹层不收拢抽屉；无弹层时，空抽屉单按 `Esc` 触发 `setCompanionSurface({ action: 'collapse' })`，脏草稿首次 `Esc` 显示 1.8s 提示、再次 `Esc` 收拢，IME `isComposing: true` 下的 `Enter`/`Esc` 被忽略。
- [x] 字号（`12/14/16/20/24px`）、圆角（无 `5/6/7px` / `rounded-md` / `rounded-2xl`）、仅经 `components/ui/` 导入 `@radix-ui/*` 等护栏全部通过 `npm run check:ui`。
- [x] Verification commands pass: `npm run check && npm run test:ui -- test/ui/island-drawer.test.tsx test/ui/screen-context.test.tsx && npm test`.
