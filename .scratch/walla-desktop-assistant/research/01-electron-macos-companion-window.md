# WF-01：Electron 44 macOS 桌面在场伴侣窗口与按需看屏能力边界调研

> **调研基准**：Electron `44.9.0`（[package.json#L63](../../../package.json#L63)、[node_modules/electron/package.json#L3](../../../node_modules/electron/package.json#L3)）、内置类型与文档注释 [electron.d.ts](../../../node_modules/electron/electron.d.ts)、Electron 官方文档（`electronjs.org`）及本仓库 [src/electron/](../../../src/electron/) 现有实现。

---

## 一、跨桌面与全屏应用可见性

### 1.1 `setVisibleOnAllWorkspaces` 与 `visibleOnFullScreen` / `skipTransformProcessType`

- **API 签名与平台支持**：`win.setVisibleOnAllWorkspaces(visible, options?)` 仅支持 `darwin` 与 `linux`，在 **Windows 上无任何效果**（`electron.d.ts#L3949-L3955`；`https://electronjs.org/docs/api/browser-window`）。
- **全屏 Space 可见性**：传入 `{ visibleOnFullScreen: true }` 允许窗口在 macOS 其他应用进入原生全屏 Space 时继续保持可见并浮于全屏窗口之上（`electron.d.ts#L24907-L24913`；`https://electronjs.org/docs/api/browser-window`）。
- **关键副作用（进程类型转换闪烁）**：Electron 44 文档明确警告，调用 `setVisibleOnAllWorkspaces` 默认会在 `UIElementApplication` 与 `ForegroundApplication` 之间切换进程类型以确保行为正确，但**每次调用都会短暂隐藏窗口与 Dock 图标**；若应用/窗口已以 UIElement 形态运行，必须传入 `skipTransformProcessType: true` 以跳过该转换（`electron.d.ts#L24914-L24923`）。
- **Mission Control 行为**：如需桌面在场伴侣在触发 Mission Control 时隐藏或保持，可通过构造项 `hiddenInMissionControl` 或 `win.setHiddenInMissionControl(boolean)` 控制（仅 `darwin`，`electron.d.ts#L3707-L3712, L4275-L4279`）。

### 1.2 窗口类型 `type: 'panel'` 与无边框浮窗

- **macOS `NSPanel` 映射**：在 `BaseWindowConstructorOptions` 中设置 `type: 'panel'`（仅 `darwin` 有效，其它平台应按条件省略以免回退差异），底层映射 macOS 非激活面板（`NSWindowStyleMaskNonactivatingPanel` / `NSPanel`）（`electron.d.ts#L4426-L4429`；`https://electronjs.org/docs/api/structures/base-window-options`）。
- **相对普通无边框 `alwaysOnTop` 窗的优势**：
  1. 原生支持浮于全屏应用 Space 之上，且不会把全屏目标应用挤出全屏 Space；
  2. 点击或聚焦面板时仅使面板接收按键输入，不会像普通 `NSWindow` 那样强制切换应用菜单栏或引起标准窗口的进程类型转换副作用；
  3. 仍需配合 `frame: false` 与 `fullscreenable: false` 使用（`electron.d.ts#L4252-L4265`）。
- **无边框 + 透明/阴影注意**：macOS 上透明窗口可能残留阴影伪影，必要时可调用 `win.invalidateShadow()` 重算阴影（`electron.d.ts#L3261-L3265`）；Windows 上 `transparent: true` 仅在 `frame: false` 时生效，且 `roundedCorners: false` 仅在 Windows 11 Build 22000+ 有效（`electron.d.ts#L4355-L4360, L4420-L4425`）。

### 1.3 `alwaysOnTop` 层级选择与双端差异

`win.setAlwaysOnTop(flag, level?, relativeLevel?)` 的 `level` 可选值按层级分为两档（`electron.d.ts#L3527-L3533`；`https://electronjs.org/docs/api/browser-window`）：

| 层级档位 | 可选值 | 与系统 UI 的遮挡关系 | 适用场景与副作用 |
| --- | --- | --- | --- |
| 低于 Dock / 任务栏 | `'floating'`（默认）、`'torn-off-menu'`、`'modal-panel'`、`'main-menu'`、`'status'` | 压在普通应用之上，但**位于 macOS Dock 与 Windows 任务栏之下** | 若桌面伴侣胶囊停靠在屏幕底边，可能被 Dock 或任务栏遮挡 |
| 高于 Dock / 任务栏 | `'pop-up-menu'`、`'screen-saver'` | **高于 macOS Dock、Windows 任务栏**及原生全屏/演示全屏界面 | 适合需要在全屏 Space 与屏幕底部稳定可见的桌面在场伴侣；`'screen-saver'` 最高，但不建议设置高于 `screen-saver` `+1` 的 `relativeLevel`（`relativeLevel` 仅 `darwin` 有效，默认 `0`） |

> **Windows 差异小结**：`setVisibleOnAllWorkspaces` 在 Windows 上无效（`electron.d.ts#L3951`）；跨 Windows 虚拟桌面固定窗口没有 Electron 内置 API，需借助 Win32/COM 原生扩展（`IVirtualDesktopManager`）或在双窗架构中接受仅主/伴侣窗置于当前虚拟桌面。

---

## 二、不抢焦点显示与交互

### 2.1 无焦点展示与首次创建策略

- **`show: false` + `showInactive()`**：创建常驻伴侣窗时应设置 `show: false`，待 `ready-to-show` 后调用 `win.showInactive()`（支持 macOS/Windows，不支持 Linux Wayland），即可在不抢夺当前前景应用焦点的前提下显示窗口（`electron.d.ts#L3980-L3982, L4361-L4364`；`https://electronjs.org/docs/api/browser-window`）。
- **`paintWhenInitiallyHidden`**：使用 `show: false` 时默认为 `true`；仅当需要首屏 `document.visibilityState` 准确反映隐藏态时设为 `false`（会阻止 `ready-to-show` 触发，`electron.d.ts#L7043-L7049`）。

### 2.2 `focusable` 切换与点击交互

- **`win.setFocusable(focusable)`**（`darwin`、`win32`）：控制窗口后续是否可获焦点。**macOS 硬限制**：对已聚焦窗口调用 `setFocusable(false)` **不会立即移除当前焦点**（`electron.d.ts#L3682-L3688`）。
- **Windows 连带效应**：构造期设置 `focusable: false` 在 Windows 上会**隐式启用 `skipTaskbar: true`**（`electron.d.ts#L4245-L4250`）。
- **与 `type: 'panel'` 的协作**：普通窗口在 `focusable: false` 下无法打字输入；而将伴侣窗设为 `type: 'panel'`（`darwin`）时，常驻胶囊态可用 `showInactive()` / 保持非激活态展示通知或进度，仅在用户主动点击输入框或按下全局快捷键时呼出输入态，避免后台状态更新（如 `setMode`、`reclampToDisplay`）误触 `win.focus()`。

### 2.3 全局快捷键唤出、焦点恢复与冲突处理

- **焦点恢复机制（关键陷阱）**：
  - `app.hide()`（仅 `darwin`）会**隐藏应用全部窗口**并自动把焦点交还给前一个活跃的 macOS 应用（`electron.d.ts#L1471-L1475`；`https://electronjs.org/docs/api/app`）。
  - **在“常驻伴侣窗 + 独立主窗口”双窗模型下不能用 `app.hide()` 收起命令条**，因为 `app.hide()` 会把常驻伴侣胶囊也一并隐藏。
  - 若使用 `type: 'panel'` 且仅通过 `win.blur()` / `Menu.sendActionToFirstResponder` 或不激活整个应用进程（配合 `app.setActivationPolicy('accessory')` 或 `NSWindowStyleMaskNonactivatingPanel`），则收起命令条回到胶囊态时无需隐藏窗口，也不会永久夺走前景应用激活态；而单独点击“关闭/隐藏独立主窗口”时，应调用 `mainWindow.hide()` 而非 `app.hide()`。
  - `app.focus({ steal: true })`（`steal` 仅 `darwin`）会强行把当前应用激活为前台应用，官方要求尽量少用（`electron.d.ts#L1193-L1200, L22433-L22440`），仅应在明确需要拉起独立主工作窗口时使用。
- **全局快捷键冲突**：
  - `globalShortcut.register(accelerator, callback)` 在快捷键已被系统（如 macOS 系统保留键）或其他应用占用时**会静默失败并返回 `false`**，这是操作系统的刻意保护，禁止应用之间抢占（`electron.d.ts#L8977-L8994`；`https://electronjs.org/docs/api/global-shortcut`）。
  - 媒体键（`Media Play/Pause`、`Media Next Track`、`Media Previous Track`、`Media Stop`）在 macOS 上未获辅助功能授权（`systemPreferences.isTrustedAccessibilityClient`）时也会注册失败（`electron.d.ts#L8986-L8992`）。
  - 最佳实践：始终校验返回值 `false` 并向用户提示切换预设快捷键；推荐使用 `CommandOrControl` 以适配 macOS `Cmd` 与 Windows `Ctrl`；退出时在 `will-quit` 调用 `unregister` / `unregisterAll`。

---

## 三、多窗口协同与菜单栏托盘

### 3.1 常驻轻伴侣窗 + 按需独立主工作窗的生命周期

- **macOS 窗口与进程生命周期**：
  - 监听 `app.on('window-all-closed')` 时在 `darwin` 上不退出（`electron.d.ts#L1094-L1107`），使应用可在主工作窗关闭后继续由常驻伴侣窗与托盘驻留。
  - 监听 `app.on('activate', (_event, hasVisibleWindows) => ...)`（`darwin`，`electron.d.ts#L98-L126`）：用户点击 Dock 图标（若显示 Dock）或重新激活应用时，应按需打开/聚焦主工作窗或唤出伴侣命令条。
- **主工作窗“关闭即隐藏” vs “销毁重建”**：
  - 主工作窗推荐支持关闭按钮拦截（`close` 事件中非应用退出时 `event.preventDefault(); mainWindow.hide()`）以实现秒级重开与状态保留，或在内存敏感时允许销毁并在用户请求时按需重建；无论哪种模式，必须与常驻伴侣窗解耦，不能因主窗关闭影响伴侣窗或后台任务。
- **单实例**：继续保留 `app.requestSingleInstanceLock()` 与 `second-instance` 事件（`electron.d.ts#L1635-L1659`），二次启动时唤起伴侣或主窗口。

### 3.2 Dock 图标策略与 `Tray` 托盘兜底

- **Dock 显示/隐藏两套 API**：
  1. `app.setActivationPolicy('regular' | 'accessory' | 'prohibited')`（`darwin`，`electron.d.ts#L1718-L1732`）：`'accessory'` 让应用**不出现在 Dock 也不占顶部菜单栏**，但仍可点击窗口或以代码激活，适合启动阶段避免 Dock 图标闪烁（`https://electronjs.org/docs/api/app`）。
  2. `app.dock.hide()` / `app.dock.show()`（`darwin`，`electron.d.ts#L8512-L8554`；`https://electronjs.org/docs/api/dock`）：支持运行时按主工作窗是否存在动态切换 Dock 图标；**已知缺陷**：距离上次调用不足 1 秒内再次调用 `dock.hide()` 会失效，需至少间隔 `>1000ms`（官方注释建议 `1100ms` 延迟，`electron.d.ts#L8514-L8517`）。
- **Windows 任务栏控制**：独立无边框伴侣窗应设置 `skipTaskbar: true`（`darwin, win32`，`electron.d.ts#L4372-L4376`），避免伴侣胶囊占用任务栏按钮，仅主工作窗出现在任务栏。
- **菜单栏 `Tray` 兜底**：
  - 作为跨桌面、主窗隐藏、伴侣收起或快捷键冲突时的兜底入口，托盘应提供“唤出伴侣 / 打开主工作窗 / 退出”菜单；
  - macOS 使用 18×18 等单色模板图并调用 `icon.setTemplateImage(true)` 自适应深浅色菜单栏（`electron.d.ts#L10449-L10476`）；Windows 需额外监听 `tray.on('click', ...)` 实现左键单机唤起（`electron.d.ts#L15447-L15460`）。

---

## 四、按需看屏上下文感知

### 4.1 权限检测与 macOS Sonoma / Sequoia TCC 行为

- **前置状态检查**：`systemPreferences.getMediaAccessStatus('screen')`（`win32, darwin`，`electron.d.ts#L14684-L14697`）返回 `'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'`（Windows 上 `'screen'` 恒返回 `'granted'`）。
- **macOS 14 Sonoma / 15 Sequoia 实务限制**：
  1. Electron 44 在 macOS 底层基于 Apple **ScreenCaptureKit** 实现 `desktopCapturer`；
  2. 在 macOS 10.15+ 上未获授权时，仅检查 `getMediaAccessStatus('screen')` 不会触发系统弹窗，也不会将未打包/新签名的二进制自动登记到“系统设置 → 隐私与安全性 → 屏幕录制”列表；必须**真正发起一次 `desktopCapturer.getSources(...)`（或媒体流捕获）**，系统才会登记并弹出授权引导（`electron.d.ts#L8072-L8074`；`https://electronjs.org/docs/api/desktop-capturer`）；
  3. Electron 44 文档特别提示：仅在同时采集**系统音频**时，macOS 14.2+ 才强制要求 `Info.plist` 中的 `NSAudioCaptureUsageDescription`（且从终端/IDE 启动开发态时权限归属宿主终端/IDE）（`electron.d.ts#L8070-L8071`）。纯静帧看屏只抓视频帧，不请求音频即可避开音频权限墙；
  4. ScreenCaptureKit 首次调用 `getSources()` 时，曾有导致无缩放或隐藏标题栏窗口产生轻微尺寸/样式掩码抖动的已知边缘现象，应保持按需触发而非开机静默轮询。

### 4.2 活跃窗口识别限制（无额外原生模块）

- **`DesktopCapturerSource` 可用字段**：`desktopCapturer.getSources({ types, thumbnailSize, fetchWindowIcons })` 仅在主进程可用，每个 `DesktopCapturerSource` 仅暴露 `id`（`window:XX:YY` 或 `screen:ZZ:0`）、`name`（窗口标题或 `Entire Screen` / `Screen <index>`）、`display_id`、`thumbnail`（`NativeImage`）和可选 `appIcon`（`electron.d.ts#L8078-L8115, L24425-L24444`；`https://electronjs.org/docs/api/structures/desktop-capturer-source`）。
- **硬限制**：
  1. `desktopCapturer.getSources({ types: ['window'] })` **不返回窗口 Z-order 排名、不标识哪一个是当前活跃/最前窗口（frontmost）**，也不提供所属应用的 Bundle ID 或进程名；
  2. 因此，在不引入额外 macOS 原生模块（如调用 `NSWorkspace.frontmostApplication` / `CGWindowListCopyWindowInfo` 的 Swift/Objective-C 插件）的前提下，Electron 原生能力**只能**：
     - 抓取光标所在显示器（`screen.getDisplayNearestPoint(screen.getCursorScreenPoint())` 匹配 `source.display_id`，`electron.d.ts#L12612-L12628`）的全屏截图，或
     - 列出候选窗口缩略图/标题供用户显式选择某一个窗口/屏幕后再取清晰截图。

### 4.3 截图耗时、资源开销与自窗口避让

- **`thumbnailSize` 开销控制**：`desktopCapturer.getSources` 默认会对**所有**匹配源生成 `150 × 150` 缩略图并逐个缩放（`electron.d.ts#L24432-L24437`）。若同时传 `types: ['screen', 'window']` 且取高分辨率，窗口数量多时耗时与内存开销会显著上升。
- **推荐的两段式按需策略**：
  - 仅列清单/选源时，设 `thumbnailSize: { width: 150, height: 150 }`（若只需 `id` 配对 `getUserMedia` 则设为 `{ width: 0, height: 0 }` 跳过缩略图生成）；
  - 若直接做全屏上下文截图，只传 `types: ['screen']`，将 `thumbnailSize` 设为目标显示器的逻辑或适度限制尺寸（例如长边不超过模型输入所需分辨率，再用 `NativeImage.resize` / `toPNG` / `toJPEG`，`electron.d.ts#L10447-L10467`），且在捕获瞬间可通过 `win.setContentProtection(true)`（macOS 对应 `NSWindowSharingNone`，注意其注释明确说明**在下次桌面合成时生效，而非调用返回瞬间**，`electron.d.ts#L3642-L3661`）或先临时隐藏伴侣命令条再截图，避免把助手自身界面截入上下文。

### 4.4 隐私边界与 CSP（`data:` PNG）兼容性

- **CSP 完全兼容**：仓库现有 [src/electron/csp.mjs#L10-L21](../../../src/electron/csp.mjs#L10-L21) 已设置 `img-src 'self' data:` 与生产态 `connect-src 'none'`。因此主进程将截图编码为 `data:image/png;base64,...`（与现有 [src/core/workbench.ts#L449](../../../src/core/workbench.ts#L449) 一致）通过 IPC 传回 Renderer 预览，**无需放宽 CSP**。
- **隐私与信任边界**：`desktopCapturer.getSources()` 应严格留在主进程执行（不直接暴露给 Renderer 无限制枚举），按需触发前应在 UI 明确呈现授权状态与即将发送的截图预览，避免静默采集。

---

## 五、对本仓库 `src/electron/` 现状的对照与缺口

| 维度 | 现状实现（`src/electron/`） | 迁移目标与改造要点 |
| --- | --- | --- |
| 跨桌面/全屏与窗口层级 | [main.ts#L223-L245](../../../src/electron/main.ts#L223-L245) 使用单普通 `BrowserWindow` + `alwaysOnTop: true`，调用 `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` | macOS 伴侣窗补充 `type: 'panel'`、`skipTransformProcessType: true`、`setAlwaysOnTop(true, 'screen-saver')`、`skipTaskbar: true`；独立主窗保持常规 `BrowserWindow` |
| 不抢焦点显示 | [main.ts#L249-L250](../../../src/electron/main.ts#L249-L250) 与 [companion-window.ts#L254-L289](../../../src/electron/companion-window.ts#L254-L289) 直接 `show()` + `focus()` | 增加 `showInactive()` 端口方法；启动及后台态切换用 `showInactive()`，仅用户主动唤起时聚焦；禁止双窗下使用 `app.hide()` |
| 双窗与 IPC 校验 | [main.ts#L39](../../../src/electron/main.ts#L39) 仅维护单一 `window`；[main.ts#L59-L63](../../../src/electron/main.ts#L59-L63) `trusted()` 仅比对单一 `window.webContents` | 拆分为 `companionWindow` 与 `mainWindow` 注册表，`trusted(event)` 需校验属于任一已授权应用窗口的主 frame；按需补齐 `app.dock` 与 `Tray` 菜单项 |
| 快捷键冲突 | [companion-window.ts#L19-L27, L331-L365](../../../src/electron/companion-window.ts#L19-L27) 已检查 `register()` 返回值并标记 `hotkeyConflict` | 保持既有机制；若默认 `Alt+Space` 在特定系统环境被占用，UI 应引导用户切换预设候选 |
| 按需看屏 | 尚无 `desktopCapturer` 封装；[workbench.ts#L449](../../../src/core/workbench.ts#L449) 与 [csp.mjs#L14](../../../src/electron/csp.mjs#L14) 已支持 `data:image/png` | 在主进程新增受 Zod 校验的看屏能力（先查 `getMediaAccessStatus('screen')`，按需 `getSources({ types: ['screen'] })`，并可先选光标屏或显式选窗） |
