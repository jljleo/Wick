# 03: Workbench 消费编排、IPC 注册与 Electron 屏幕适配

**What to build:** 将 `ScreenCapability` 与 `ScreenOsPort` 接入 `Workbench`、`HostApp`、`IPC_MANIFEST`、`Preload`（含 `webUtils.getPathForFile` 本地图片读取边界）及 Electron `main.ts`（`desktopCapturer`、光标屏捕捉与自身窗口避让），完成主进程到渲染层接口的完整闭环。

**Blocked by:** 01, 02

**Status:** done

**Scope & file ownership:**
- Owned: `src/core/workbench.ts`, `src/electron/contract.ts`, `src/electron/ipc-manifest.ts`, `src/electron/ipc-actions.ts`, `src/electron/preload.ts`, `src/electron/host-app.ts`, `src/electron/main.ts`, `test/workspace.test.ts`, `test/electron-ipc.test.ts`, `test/electron-ipc-channels.test.ts`
- Untouched: `src/renderer/`（留给 04/05 消费）, `src/browser/`, `src/storage/store.ts`, SQLite v8 schema

**Canonical contracts:**
- `src/electron/contract.ts` & `src/electron/ipc-manifest.ts`（新增至 `GoalLeadApi` 与 `IPC_MANIFEST`）：
  - `getScreenSettings(): Promise<ScreenSettings>`（`screen:get-settings`）
  - `setScreenSettings(input: ScreenSettings): Promise<ScreenSettings>`（`screen:set-settings`，`syncScope: 'workspace'`）
  - `getScreenPermission(): Promise<ScreenPermissionStatus>`（`screen:get-permission`）
  - `openScreenPermissionSettings(): Promise<void>`（`screen:open-permission`）
  - `listScreenWindows(): Promise<ScreenWindowSource[]>`（`screen:list-windows`）
  - `captureScreen(input: CaptureScreenInput): Promise<StagedImageView>`（`screen:capture`）
  - `stageImageAttachment(input: StageImageAttachmentInput): Promise<StagedImageView>`（`screen:stage-image`，支持粘贴/拖入：`{ source: 'paste' | 'drop', label, mimeType, dataBase64 }` 或 `{ source: 'drop', filePath }`，其中 `filePath` 由宿主校验普通文件非符号链接、扩展名/魔数合法后读取，Renderer 永不自造任意系统路径绕过）
  - `discardStagedImage(input: { id: string }): Promise<void>`（`screen:discard-image`）
  - `sendTaskMessage` 与 `interveneTask` 入参新增可选 `stagedImageIds?: string[]`（`.strict()`），当 `stagedImageIds.length > 0` 且 `text.trim()` 为空时允许发送（`Workbench` 自动填充用户轮次默认文本 `'请结合附带的图片回答。'`）；`stagedImageIds` 为空时仍要求非空 `text`。
- `src/electron/preload.ts`:
  - 除机械展开 `IPC_MANIFEST` 外，在 `goallead` API（或辅助 `getPathForFile(file: File): string`）安全暴露 Electron `webUtils.getPathForFile(file)`，让 Renderer 拖拽本地图片文件时可取真实路径或走安全校验读取。
- `src/core/workbench.ts`:
  - 构造函数注入 `screen?: ScreenCapability`（或经 `CapabilityHub` + `ScreenCapability` 接入）。
  - 在 `sendMessage` / `intervene` 启动 Run 前：
    1. 若传入 `stagedImageIds?.length`：先检查当前有效模型（由 `PiHost` 快照/目录解析当前所选 `provider/model`）的 `supportsImage`；若为 `false`，**在消费 `stagedImageIds` 之前**直接抛 `new UserError('当前所选模型不支持图片输入，请先切换支持视觉的模型。', 400)`，确保暂存图片完好保留；
    2. 校验通过且确定能创建 Run 后，通过 `ScreenCapability` 消费 `stagedImageIds`（按当前 `ScreenPreferences.ephemeral` 决定是否落盘），记录 `screenAttachments` 事件，并将 `images` 与 `ephemeralImages` 传入 `AgentProcess.run(...)`；若 `AgentProcess.run` 启动即刻同步失败且未实际进入执行，已落盘或暂存处理遵循原子不泄漏原则；
    3. `deleteTask` 删除任务目录时同步物理清除其全部 `screen-*` 截图文件，**绝不触碰** `data/pi/` 与 `usage_records`。
- `src/electron/main.ts` & `src/electron/host-app.ts`:
  - `HostOs` 新增 `screen: ScreenOsPort` seam（`createHostApp` 接收注入，`test/electron-ipc.test.ts` 保持无 Electron/无 esbuild 纯内存测试）。
  - `main.ts` 实现真实 `ScreenOsPort`：
    - `getPermissionStatus` 调用 `systemPreferences.getMediaAccessStatus('screen')`（非 darwin 平台优雅返回 `'unknown'`）；`openPermissionSettings` 打开 macOS 隐私屏幕录制设置页；
    - `captureCursorDisplay`：暂存伴侣窗与主工作台可见状态并瞬时隐藏避让（约 150ms），再通过 `desktopCapturer.getSources({ types: ['screen'], thumbnailSize })` 精确匹配 `screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id` 导出 PNG，finally 中恢复原窗口可见态；
    - `listWindows`：通过 `desktopCapturer.getSources({ types: ['window'], thumbnailSize, fetchWindowIcons: false })` 获取窗口列表，过滤 WALLA 自身窗口（按标题/进程窗口 ID 排除）。

**Acceptance criteria:**
- [x] 所有新增 IPC 方法均在 `IPC_MANIFEST`、`GoalLeadApi` 与 `registerIpcActions` 中受 Zod `.strict()` 校验，未知键一律拒错。
- [x] `Workbench` 发送带 `stagedImageIds` 的消息或介入时：非视觉模型返回 `400` 且 `stagedImageIds` 仍可继续消费（未丢失）；仅传图片不传文字可正常触发 Run；传纯文字仍拒绝空文本。
- [x] `deleteTask` 后任务目录下的 `screen-*.png` 被彻底物理删除，`data/pi/` 配置与 `usage_records` 历史用量保持 100% 完整。
- [x] `HostApp` 通过内存注入 fake `ScreenOsPort` 完成全部新 IPC 回归，不依赖真实桌面权限弹窗或测试期 esbuild 打包。
- [x] Verification commands pass: `npm run check && npm run build && node --test test/workspace.test.ts test/electron-ipc.test.ts test/electron-ipc-channels.test.ts`
