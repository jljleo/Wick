# 04: Swift Helper 原生看屏与桌面操控协议（`ScreenCaptureKit` + `AXUIElement` + `CGEvent` + `.defaultTap`）

**What to build:**
1. 扩展共用签名 Swift Helper（`native/macos-helper/main.swift`），在保留现有刘海几何、拖拽监测与语音采集/播放完全不变的前提下，新增原生看屏与桌面操控能力：
   - macOS 14+ `ScreenCaptureKit` 零闪烁单帧纯内存抓屏（`SCScreenshotManager.captureImage` + `SCContentFilter` 排除 WALLA 自身 PID / 支持指定 Window ID，缩放长边 ≤1920px 编码 JPEG/PNG 经内存 stdio 返回，零临时文件落盘）；
   - `NSWorkspace` 零权限追踪「上一个非 WALLA 前台应用」+ `AXUIElement`（自动设置 `AXManualAccessibility`/`AXEnhancedUserInterface` 唤醒 Chromium/Electron、必设 `AXUIElementSetMessagingTimeout`、剪枝导出紧凑可交互元素树与短 ID `e1..eN`、按 ID 执行 `press`/`set_value`/`focus`/`select`）；
   - `CGEvent`（`CGEventSource(.privateState)` + 随机 64-bit `eventSourceUserData` 私有标签）点击/双击/右键/快捷键/滚动，以及中文/多字节「备份剪贴板 → 瞬态粘贴 `Cmd+V` → 还原剪贴板」输入；
   - 操控期按需 `.defaultTap` 物理接管哨兵（复用辅助功能权限，绝不使用 `.listenOnly` 触发 Input Monitoring 弹窗；忽略带私有标签事件，遇到真实点击、按键或 `>16pt` 鼠标移动即 `<10ms` 本地清空待发队列、关闭 tap 并上报 `user_takeover`）；
   - `ready.capabilities` 在对应系统 API 可用时宣告 `screen_capture` 与 `desktop_control`，并支持实时探测屏幕录制与辅助功能权限状态。
2. 扩展 `macos-helper-contract.ts` 与 `MacosHelperSupervisor`，将 `response` 单行上限放宽至 `8 MiB`（支撑纯内存单帧抓屏），保持严格 Zod `.strict()` 协议校验；更新 `scripts/build-macos-helper.mjs` 链接 `ScreenCaptureKit`（weak/avail 保护）与 `ApplicationServices`。
3. 新增宿主纯函数坐标换算模块 `src/desktop/coordinates.ts`（缩放图 → 逻辑点 → Retina `scaleFactor` → 多屏负坐标 → Quartz/AppKit Y 轴翻转）与抽象端口 `src/desktop/desktop-os-port.ts`（`DesktopOsPort` + 基于 `MacosHelperSupervisor` 的真实适配实现）。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files**:
  - `native/macos-helper/main.swift`
  - `native/macos-helper/Info.plist`（如需补充 `NSScreenCaptureUsageDescription` 并同步 `scripts/build-macos-helper.mjs` 检查列表）
  - `scripts/build-macos-helper.mjs`
  - `src/electron/macos-helper-contract.ts`
  - `src/electron/macos-helper.ts`
  - `src/desktop/desktop-contract.ts`（新增）
  - `src/desktop/coordinates.ts`（新增）
  - `src/desktop/desktop-os-port.ts`（新增）
  - `test/macos-helper.test.ts`、`test/desktop-coordinates.test.ts`（新增）
- **Untouched areas (owned by parallel Tickets 01 / 02)**:
  - `src/pi/*`、`src/screen/*`、`src/core/*`（Ticket 01 / 03）
  - `src/electron/host-app.ts`、`window-shell.ts`、`hotkey-arbiter.ts`、`window-topology.ts`（Ticket 02）
  - `src/renderer/*`、`src/electron/csp.mjs`、`build/entitlements*.plist`

**Canonical contracts:**
```ts
// src/electron/macos-helper-contract.ts
export const HELPER_MAX_EVENT_LINE_BYTES = 256 * 1024;
export const HELPER_MAX_RESPONSE_LINE_BYTES = 8 * 1024 * 1024;

// New helper commands (added to helperRequestSchema discriminatedUnion on `cmd`):
// - { cmd: 'get_desktop_permissions' } -> { screenRecording: PermissionState, accessibility: PermissionState }
// - { cmd: 'get_frontmost_context', includeSelectedText?: boolean } -> FrontmostAppContext | null
// - { cmd: 'capture_screen', target: 'frontmost_window' | 'cursor_display' | 'window', windowId?: number, excludePid?: number, maxLongEdge?: number, format?: 'jpeg' | 'png' }
//     -> { mimeType: 'image/jpeg' | 'image/png', dataBase64: string, imageWidth: number, imageHeight: number, logicalBounds: Rect, scaleFactor: number, appName: string, bundleId: string | null, windowTitle: string | null, windowId: number | null }
// - { cmd: 'observe_ax', pid?: number, windowId?: number, maxDepth?: number, maxNodes?: number, timeoutMs?: number }
//     -> { appName: string, bundleId: string | null, pid: number, windowTitle: string | null, logicalBounds: Rect, elements: DesktopAxElement[] }
// - { cmd: 'desktop_open', appName?: string, bundleId?: string, url?: string } -> { opened: boolean, appName?: string }
// - { cmd: 'desktop_ax_action', pid: number, ref: string, action: 'press' | 'set_value' | 'focus' | 'select', value?: string } -> { performed: boolean }
// - { cmd: 'desktop_click', x: number, y: number, button: 'left' | 'right', clickCount: 1 | 2 } -> { performed: boolean }
// - { cmd: 'desktop_type', text?: string, key?: string, modifiers?: ('command'|'shift'|'option'|'control')[] } -> { performed: boolean, method: 'cgevent' | 'clipboard_paste' }
// - { cmd: 'desktop_scroll', x: number, y: number, deltaX: number, deltaY: number } -> { performed: boolean }
// - { cmd: 'set_takeover_sentinel', active: boolean, moveThresholdPt?: number } -> { active: boolean }
// - { cmd: 'abort_desktop_control' } -> { flushed: number }
//
// New helper event (added to helperInboundMessageSchema):
// - { v: 1, type: 'event', event: 'user_takeover', data: { reason: 'mouse_move' | 'mouse_down' | 'key_down', ts: number } }

// src/desktop/coordinates.ts
export type Rect = { x: number; y: number; width: number; height: number };
export type CaptureCoordinateFrame = {
  imageWidth: number;
  imageHeight: number;
  /** Logical display/window rect in Quartz top-left global coordinate space (points). */
  logicalBounds: Rect;
  scaleFactor: number;
};
export function mapImagePointToQuartz(frame: CaptureCoordinateFrame, imageX: number, imageY: number): { x: number; y: number };
export function appKitRectToQuartz(rect: Rect, primaryScreenHeight: number): Rect;

// src/desktop/desktop-os-port.ts
export interface DesktopOsPort {
  getPermissions(): Promise<{ screenRecording: PermissionState; accessibility: PermissionState }>;
  openAccessibilitySettings(): Promise<void>;
  getFrontmostContext(options?: { includeSelectedText?: boolean }): Promise<FrontmostAppContext | null>;
  captureScreen(input: DesktopCaptureRequest): Promise<DesktopCaptureResult>;
  observeAx(input: { pid?: number; windowId?: number }): Promise<DesktopAxObservation>;
  openTarget(input: { appName?: string; bundleId?: string; url?: string }): Promise<{ opened: boolean; appName?: string }>;
  performAxAction(input: { pid: number; ref: string; action: 'press' | 'set_value' | 'focus' | 'select'; value?: string }): Promise<void>;
  click(input: { x: number; y: number; button: 'left' | 'right'; clickCount: 1 | 2 }): Promise<void>;
  type(input: { text?: string; key?: string; modifiers?: ('command' | 'shift' | 'option' | 'control')[] }): Promise<{ method: 'cgevent' | 'clipboard_paste' }>;
  scroll(input: { x: number; y: number; deltaX: number; deltaY: number }): Promise<void>;
  setTakeoverSentinel(active: boolean): Promise<void>;
  abortControl(): Promise<void>;
  onUserTakeover(listener: (event: { reason: 'mouse_move' | 'mouse_down' | 'key_down'; ts: number }) => void): () => void;
}
```

## Acceptance Criteria

- [x] `native/macos-helper/main.swift` 与 `scripts/build-macos-helper.mjs`：在 macOS 上成功编译 `dist/native/walla-helper`（使用 `@available(macOS 14.0, *)` 保护 `ScreenCaptureKit`）；静态与运行态校验 `ready.capabilities` 包含 `screen_capture` 与 `desktop_control`（macOS 14+），且保留原有 `display_geometry`、`drag_monitor`、`native_speech` 全绿。
- [x] `native/macos-helper/main.swift`：`capture_screen` 使用 `SCScreenshotManager.captureImage` 排除 `excludePid` 并纯内存编码返回（零磁盘临时文件）；`AXUIElement` 调用均配置 `AXUIElementSetMessagingTimeout` 并尝试设置 `AXManualAccessibility` / `AXEnhancedUserInterface`；所有合成 `CGEvent` 使用 `CGEventSource(.privateState)` 与随机 64-bit `eventSourceUserData`；中文/非 ASCII 文本输入先快照通用剪贴板再粘贴并还原；物理接管哨兵使用 `.defaultTap`（禁用 `.listenOnly`），检测到非私有标签点击/按键/`>16pt` 移动即本地清空待发队列、关闭 tap 并发送 `user_takeover`。
- [x] `src/electron/macos-helper-contract.ts` 与 `src/electron/macos-helper.ts`：所有新增指令与 `user_takeover` 事件经 Zod `.strict()` 校验；`response` 帧放宽至 `8 MiB`（超限返回协议错误而非崩溃进程），非响应事件行仍受 `256 KiB` 保护。
- [x] `src/desktop/desktop-contract.ts`：定义 `FrontmostAppContext`、`DesktopAxElement`、`DesktopAxObservation`、`DesktopCaptureResult` 等全部跨票共享 Zod 契约。
- [x] `src/desktop/coordinates.ts` 与 `test/desktop-coordinates.test.ts`：覆盖 `1x` / Retina `2x`、缩放图（如 `3456×2234 -> 1920×1241`）、左侧/上方外接屏负坐标偏移、AppKit 左下角原点到 Quartz 左上角原点转换，以及越界坐标钳位/校验边界。
- [x] `src/desktop/desktop-os-port.ts`：封装 `MacosHelperDesktopOsPort` 实现 `DesktopOsPort`，Helper 离线或返回错误码时规范映射为可判定的 `UserError`（含权限缺失码与 macOS <14 不支持 `ScreenCaptureKit` 判定码供 Ticket 05 回退）。
- [x] `test/macos-helper.test.ts`：新增 Swift 静态安全断言（`.defaultTap`、禁止 `.listenOnly`、`CGEventSource(.privateState)`、`AXUIElementSetMessagingTimeout`、`SCScreenshotManager`）以及编译后 `walla-helper` 真实 `ready → ping → get_desktop_permissions → shutdown` 握手断言。
- [x] Verification commands pass:
  - `npm run check`
  - `GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`
  - `node --test test/macos-helper.test.ts test/desktop-coordinates.test.ts`

## Evidence

| AC | 证据 |
| --- | --- |
| AC1 编译与 capabilities | `SWIFTC=/tmp/swiftc-compat.sh GOALLEAD_FORCE_HELPER_BUILD=1 npm run build` → `Built .../dist/native/walla-helper`（`scripts/build-macos-helper.mjs` 现全量编译 `DesktopControl.swift` 并链接 `ScreenCaptureKit`/`ApplicationServices`）；`test/macos-helper.test.ts:575-576` 真实握手断言 `ready.capabilities` 含 `desktop_control` 与 `screen_capture`（本机 macOS 27.0.1），既有 `display_geometry`/`drag_monitor`/`native_speech` 断言未改全绿 |
| AC2 抓屏/AX/CGEvent/剪贴板/接管哨兵 | `native/macos-helper/DesktopControl.swift`：`SCScreenshotManager.captureImage` + `SCContentFilter(desktopIndependentWindow:)` + `excludePid`，纯内存编码返回；`AXUIElementSetMessagingTimeout` 每调用设置并尝试 `AXManualAccessibility`；`CGEventSource(stateID: .privateState)` + 随机 64-bit `sentinelUserData` 过滤；非 ASCII 走 `snapshotPasteboard`→`Cmd+V`→`restorePasteboard`；`startSentinel()` 用 `.defaultTap`（无 `.listenOnly`），`>16pt` 移动/非私有事件 `stopSentinel()` 后 `emitAsync(user_takeover)`。`test/macos-helper.test.ts`「desktop Swift code keeps takeover-shutoff, private input tagging and single-frame capture」静态断言上述全部源码事实 |
| AC3 协议放宽与严格校验 | `src/electron/macos-helper-contract.ts`：`HELPER_MAX_RESPONSE_LINE_BYTES = 8*1024*1024`、`HELPER_MAX_EVENT_LINE_BYTES = 256*1024`；11 条 desktop 指令全部 Zod `.strict()`（capture 额外 `.refine` 要求 `windowId`），`helperUserTakeoverEventSchema` 在 inbound union 内；测试「desktop control contract rejects unknown keys…」与「supervisor routes desktop requests and rejects oversized helper responses」（>8 MiB 返回 `oversized_response` 不崩进程） |
| AC4 共享契约 | `src/desktop/desktop-contract.ts` 定义并导出 `FrontmostAppContext`、`DesktopAxElement`、`DesktopAxObservation`、`DesktopCaptureRequest/Result`、`DesktopPermissions`、`DesktopTypeRequest`、`desktopTakeoverReasonSchema` 等全部跨票契约 |
| AC5 坐标换算 | `src/desktop/coordinates.ts` + `test/desktop-coordinates.test.ts` 7/7：1x/2x、`3456×2234 → 1920×1250` 缩放、负偏移外接屏、AppKit→Quartz Y 翻转、越界钳位与非法帧校验 |
| AC6 端口与错误映射 | `src/desktop/desktop-os-port.ts`：`DesktopPortErrorCode = helper_unavailable\|unsupported_os\|permission_denied\|desktop_failed`（403/501/502/503）；`mapDesktopError` 把 helper `code:` 前缀（`screen_recording_denied`/`accessibility_denied` → `permission_denied`；`screen_capture_unavailable`/`unsupported_os` → `unsupported_os`）规范为 `UserError` 子类；`MacosHelperDesktopOsPort` 经 `requestDesktop` 走完整信封 |
| AC7 真实握手与静态安全断言 | `test/macos-helper.test.ts` 26/26：真实 `walla-helper` `ready → ping → get_desktop_permissions → shutdown`；静态测试断言 `.defaultTap`/`.listenOnly` 缺席/`privateState`/`AXUIElementSetMessagingTimeout`/`SCScreenshotManager` |
| AC8 验证命令 | `npm run check` ✅（tsc ×2 + `check:pi-sdk` 1.6.0 + `check:ui`）；`GOALLEAD_FORCE_HELPER_BUILD=1 npm run build` ✅（原生编译 + 渲染层构建）；`node --test test/macos-helper.test.ts test/desktop-coordinates.test.ts` ✅ 33/33 |

红线核对：`src/electron/csp.mjs`、`electron-builder.yml`、`src/storage/store.ts`（`SCHEMA_VERSION = 8`）、`data/pi/*`、`pi-session-worker`/`check-pi-sdk` 白名单零改动；无关闭用户浏览器/标签路径。
工具链限制：本机仅 Command Line Tools，`swiftc` 26.1.2 存在 `SwiftBridging` 重复 modulemap，仓库新增 `/tmp/swiftc-compat.sh`（拷 Swift include、删 `bridging.modulemap`、`-resource-dir` 指向 symlink lib）作为 `SWIFTC` 覆盖后编译成功；该 workaround 不入库，完整 Xcode 环境无需它。
未覆盖：真实屏幕录制/点击/键盘合成未纳入自动化（需系统权限与真实显示器），由票据 07 的 `smoke:desktop` 烟测覆盖。
