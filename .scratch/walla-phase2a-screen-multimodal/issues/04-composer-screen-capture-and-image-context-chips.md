# 04: 伴侣与工作台 Composer 看屏交互与图片 Context 芯片

**What to build:** 在工作台 `TaskComposer`、`PermanentChatView` 与桌面伴侣 `CommandBar` 中落地统一的轻量看屏入口（「看屏幕」一键截当前屏 + 下拉「选择特定窗口」）、剪贴板粘贴/拖拽任意数量图片，以及可放大预览、一键 `×` 丢弃且与 `Browser Tab` 并存的图片 `Context` 芯片栏，并补充 TCC 未授权引导与非视觉模型发送前保护。

**Blocked by:** 03

**Status:** done

**Scope & file ownership:**
- Owned: `src/renderer/store/app-store.ts`, `src/renderer/components/ImageContextBar.tsx`, `src/renderer/workbench/TaskComposer.tsx`, `src/renderer/workbench/PermanentChatView.tsx`, `src/renderer/companion/CompanionRoot.tsx`, `src/renderer/components/ai-elements/prompt-input.tsx`（如需适配拖拽/粘贴事件转发）, `test/ui/screen-context.test.tsx`
- Untouched: `src/core/`, `src/electron/`, `src/pi/`, `src/renderer/settings/`（留给 05）

**What to build & UI boundaries:**
- **统一状态管理（`app-store.ts`）**：
  - 按输入上下文范围（例如 `'companion'` 与按 `taskId` / `'draft'`）维护 `stagedImages: StagedImageView[]`、加载与错误信息；
  - 提供 `captureScreen`、`stageImageFiles(files)`、`stagePastedImage(file)`、`discardStagedImage(id)`、`clearStagedImagesForScope(...)` 方法；
  - 成功发送后清空对应草稿槽位的本地展示列表；发送因错误失败（如非视觉模型阻断）时完整保留已暂存图片芯片。
- **看屏与图片入口（三处 Composer 统一）**：
  - 主按钮「看屏幕」（一键调用 `captureScreen({ mode: 'cursor-display' })`）+ 紧邻下拉箭头「选择特定窗口」（Popover 列出 `listScreenWindows()` 缩略图与窗口名，点击即调用 `captureScreen({ mode: 'window', sourceId })`）；
  - 支持输入框内 `onPaste` 粘贴剪贴板图片及容器 `onDragOver`/`onDrop` 拖入任意数量图片文件（通过 `getPathForFile` 或 `FileReader`/base64 调用 `stageImageAttachment`），**不设数量上限提示或阻断**；
  - 严守 `DESIGN.md` 克制纪律：不新增冗余标语、不嵌套多余卡片框、仅在有暂存图片或展开窗格时按意图显隐；通过 `npm run check:ui` 机械护栏。
- **图片 `Context` 芯片与共存**：
  - 新增 `ImageContextBar`：缩略图芯片列表与 `Browser Tab` 芯片共存于同一上下文区域，互不覆盖；
  - 点击芯片打开本地放大预览（复用或对齐 `QuickLookView`/Dialog 语义），点击 `×` 立即调用 `discardStagedImage({ id })` 并移除芯片；
  - 暂存图片时伴侣 `CommandBar` 草稿脏标记同步保持正确，避免窗口失去焦点被误隐藏。
- **权限降级与非视觉模型 Inline Guard**：
  - 当 `captureScreen` / `listScreenWindows` 返回权限未授或系统拒绝时，展示轻量 inline 提示 + 一键「前往系统设置 → 屏幕录制」（`openScreenPermissionSettings()`），不弹窗锁死纯文本、浏览器或粘贴/拖入图片功能；
  - 当已暂存图片且当前选中模型 `supportsImage === false` 时，在发送区显示清晰内联提醒与「切换支持视觉的模型」快捷入口（跳转设置 `model-usage`），点击发送同样触发前置阻断并保留图片芯片。

**Acceptance criteria:**
- [x] 在 `TaskComposer`、`PermanentChatView` 与伴侣 `CommandBar` 均能一键触发「看屏幕」、打开窗口选择下拉、粘贴图片及一次性拖入多张图片（测试覆盖 `>= 5` 张），且可与已选 `Browser Tab` 芯片同时存在并独立移除。
- [x] 点击图片芯片可弹出放大预览，点击 `×` 调用 `discardStagedImage` 并立即从界面移除。
- [x] 非视觉模型下发送带图消息被阻断且图片芯片保持不丢失；显示跳转设置入口。
- [x] macOS 屏幕录制未授权时显示 inline 引导按钮直达系统设置，且不阻碍粘贴图片或浏览器操作。
- [x] `npm run check`（含 `check:ui`）与 `npx vitest run test/ui/screen-context.test.tsx && npm run test:ui` 全通过。
