# 05: 「按需看屏」设置页激活与时间轴/画廊产物联动

**What to build:** 将设置页的「按需看屏」从「即将推出」占位升级为真实可用设置面板（系统权限状态引导 + 阅后即焚开关），并在 `ExecutionTimeline` 与 `ArtifactGallery` 中展示已落盘的看屏/图片产物及 `QuickLookView` 放大预览。

**Blocked by:** 03, 04

**Status:** done

**Scope & file ownership:**
- Owned: `src/renderer/settings/ScreenSettingsSection.tsx`, `src/renderer/settings/SettingsView.tsx`, `src/renderer/settings/UpcomingCapabilitySection.tsx`, `src/renderer/workbench/ArtifactGallery.tsx`, `src/renderer/workbench/ExecutionTimeline.tsx`, `test/ui/screen-settings.test.tsx`
- Untouched: `src/core/`, `src/electron/`, `src/screen/`, `src/pi/`

**What to build & UI boundaries:**
- **激活「按需看屏」设置页（`ScreenSettingsSection.tsx`）**：
  - `SettingsView.tsx` 当 `section === 'screen'` 时渲染 `ScreenSettingsSection`；`UpcomingCapabilitySection` 缩窄为 `'local-files' | 'commands-skills-mcp'`；
  - 去掉「即将推出」徽章，保持 `DESIGN.md` 扁平对齐与设置页 4px 栅格视觉纪律：
    1. **隐私与留存**：开关「仅当轮内存发送、不落盘保存」（绑定 `getScreenSettings` / `setScreenSettings`，默认关闭），清晰说明开启后不保存截图文件、关闭后随 `Task` 受管保存并在删除 `Task` 时同步清理；
    2. **系统屏幕录制权限**：展示当前授权状态（已授权 / 未授权 / 未知）、「刷新状态」与「打开系统设置」按钮（`openScreenPermissionSettings()`）；
  - 明确**不提供**第二全局热键与“热键呼出自动附带当前屏”开关。
- **时间轴与画廊联动**：
  - `ExecutionTimeline.tsx` 识别带 `screenAttachments` 的事件：
    - 若 `path !== null`（已落盘），渲染紧凑缩略图条或可点击凭证按钮，调用 `getTaskScreenshot` 在 `QuickLookView` 打开预览；
    - 若 `path === null`（`ephemeral: true`），渲染干净的纯文本状态提示（如 `已仅当轮发送 N 张图片（未落盘）`），绝不渲染破损图标或死链预览框；
  - `ArtifactGallery.tsx` 将本 `Task`（及按 Run 过滤时对应 Run）中 `screenAttachments` 内 `path !== null` 的截图纳入可预览产物集合，复用 `getTaskScreenshot` 与 `QuickLookView`；`ephemeral: true` 条目不进入 `ArtifactGallery`。

**Acceptance criteria:**
- [x] 设置页「按需看屏」不再显示「即将推出」，正确读取和保存 `ephemeral` 开关，并能刷新/跳转系统权限设置；无第二热键或自动截屏开关。
- [x] `ExecutionTimeline` 与 `ArtifactGallery` 正确渲染已落盘的 `screenAttachments` 并支持点击打开 `QuickLookView`；`ephemeral: true` 记录不渲染死图也不进入 `ArtifactGallery`。
- [x] Verification commands pass: `npm run check && npx vitest run test/ui/screen-settings.test.tsx && npm run test:ui`
