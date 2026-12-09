# 07: Track 3 — 工作台、`Home` 止血与统一 Composer 接入

**What to build:** 完成工作台侧全部 P1/P2 修复：`PermanentChatView` 挂载 `<InterventionPanel>`、活跃 Run 停止/暂停控件与 `<ExecutionTimeline>` 彻底消除 `Home` 永久死锁（`S08-1`），并修复 `[X-2]` 语音目标路由与 `S08-10` 统一 `'WALLA · 专属对话'`/`'待处理事项'`；将 `PermanentChatView`、`TaskComposer`、`WorkbenchView`（含 `localDraft`）全面接入共享 Composer hooks 与提交对账（`S08-2`、`S08-3`、`S08-4`、`S08-5`）；修复 `PermanentChatView` `@` 空列表误发送/`onBlur` 定时器/`onCompositionEnd`/自动滚动、`ExecutionTimeline` 等待/失败态图标与空文本事件、`TaskDetail` 滚屏/异步删除弹窗/改名 IME，以及 `InterventionPanel` `paused`/归档守卫、选项+输入分离、4000 字与 IME 守卫。

**Blocked by:** 06

**Status:** done

**Item IDs covered:** `[X-2]`, `S08-1`, `S08-2`, `S08-3`, `S08-4`, `S08-5`, `S08-7`, `S08-8`, `S08-9`, `S08-10` (+ 工作台侧 `[S07-10+S08-11]` 接入)

**Scope & file ownership:**
- **Owned files/dirs:** `src/renderer/workbench/PermanentChatView.tsx`, `src/renderer/workbench/TaskComposer.tsx`, `src/renderer/workbench/WorkbenchView.tsx`, `src/renderer/workbench/ExecutionTimeline.tsx`, `src/renderer/workbench/TaskDetail.tsx`, `src/renderer/workbench/InterventionPanel.tsx`, `src/renderer/workbench/TaskSidebar.tsx` (仅复用 `formatRelativeTime` 及删任务清理暂存图/截图缓存), `src/electron/host-app.ts` (第 964 行 `'新对话' → 'WALLA · 专属对话'`), `test/ui/workbench.test.tsx`, `test/ui/task-detail.test.tsx`, `test/ui/screen-context.test.tsx`, `test/electron-ipc.test.ts` (如断言 `'WALLA · 专属对话'`)
- **Untouched areas:** `S08-6` (`TaskSidebar` 键盘分组排序/FIFO/归档搜索/限流等属 `P2-C` 债务池，不扩改)；`S08-12` (`W3+`)

**Acceptance criteria:**
- `S08-1`：`PermanentChatView` 在 `home` 存在时渲染 `<InterventionPanel task={home} />`、停止/暂停按钮（与 `<ExecutionTimeline>`），用户可直接回答待办、核对浏览器结果或停止卡住的 `Home` Run；`targetBlocked` 纳入 `home` 阻塞态并降级发送按钮。
- `[X-2]` & `S08-10`：`PermanentChatView` `<VoiceInputButton>` 按 `activeDestination` 动态传 `VoiceTarget`（选中 `@task` 时传 `{ kind: 'task', taskId }`，在 `独立任务` 模式明确禁用提示而不劫持 `Home`），草稿回填保持所选目的地不变；所有 `Home` 创建路径统一使用 `'WALLA · 专属对话'`，UI 文案统一 `'待处理事项'`。
- `S08-2`, `S08-3`, `S08-4`, `S08-5`：`TaskComposer` 消费语音草稿与 `WorkbenchView` 接手伴侣交接均清理 `submissions.current[taskId]`；`WorkbenchView` 新建草稿接入共享 `reconcileTaskSubmission`、`<VoiceInputButton>`、不先清草稿就 `refresh()`、切网页旋转 `requestId`、并妥善处理 `operationId` 重试；`workspace.busy` 时按 `Enter` 不再静默吞掉，给出明确提示/恢复条；切网页/取消独立任务保留已创建的 `pending.taskId` 并剥离 `/task ` 前缀；切换/重置/删除任务时同步清理 `'draft'` / `'task:${taskId}'` 暂存图与 `screenshotCache`；粘贴/拖放统一用 `useImagePasteDrop` 仅在含 `Files` 时拦截且受禁用/运行态约束。
- `S08-7`, `S08-8`, `S08-9`：`@` 菜单打开时 `Enter` 不在空列表跌落发送、清理 120ms `blur` 定时器、补齐 `onCompositionEnd`、流区域自动滚动到底、传入准确 `messageCursor`；`ExecutionTimeline` 在 `waiting` 停转进度条、失败/中止/中断不显示绿勾、兼容无正文截图/ephemeral 事件；`TaskDetail` 跟踪流事件滚屏、删除弹框等待异步完成后再关、改名守卫 `isComposing`；`InterventionPanel` 补齐 `paused`/归档守卫、区分 `input` 与 `choice`（支持反选选项胶囊）、`maxLength={4000}` 与 `isComposing` 守卫、允许关闭滞留错误且无待办时自动清除。

**Verification commands:**
- `npm run test:ui -- test/ui/workbench.test.tsx test/ui/task-detail.test.tsx test/ui/screen-context.test.tsx`
- `npm run check`
