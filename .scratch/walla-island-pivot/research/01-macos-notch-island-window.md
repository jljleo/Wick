# 调研报告：Electron 与 macOS 顶部刘海灵动岛窗口技术边界

> 核查基线：仓库 `package.json:66` 与 `node_modules/electron/package.json:3` 锁定 Electron `44.9.0`；`node_modules/electron/electron.d.ts`；`src/electron/{main,host-app,window-topology,preload}.ts`；`electron-builder.yml`；Apple AppKit / CoreGraphics 官方文档与 Electron 上游实现。

---

## 1. 刘海几何与多屏探测

### 1.1 Apple AppKit 原生几何原语（macOS 12 Monterey+）
根据 Apple AppKit `NSScreen` 官方文档，带摄像头刘海（camera housing）的显示屏暴露三个关键属性：
- **`NSScreen.safeAreaInsets`**（`NSEdgeInsets`，macOS 12.0+）：返回屏幕四边保证不被硬件遮挡的内边距。带刘海 MacBook 内置屏上 `safeAreaInsets.top > 0`（等于刘海所在菜单栏区域高度）；非刘海屏与普通外接显示器上 `safeAreaInsets.top == 0`。
- **`NSScreen.auxiliaryTopLeftArea` 与 `NSScreen.auxiliaryTopRightArea`**（Swift 为 `NSRect?`，Objective-C 无遮挡时返回 `NSZeroRect`）：表示紧邻摄像头刘海**左侧与右侧**的可用矩形，均使用 **AppKit 全局屏幕坐标（原点在主屏左下角、y 轴向上，单位为 pt/DIP）**。
- **精确推算物理刘海矩形**：当 `auxiliaryTopLeftArea` 与 `auxiliaryTopRightArea` 均非空时：
  - 刘海左边界 `notchLeft = auxiliaryTopLeftArea.maxX`
  - 刘海右边界 `notchRight = auxiliaryTopRightArea.minX`
  - 刘海宽度 `notchWidth = auxiliaryTopRightArea.minX - auxiliaryTopLeftArea.maxX`（典型硬件为 ~180–210 pt，随机型与缩放分辨率变化）
  - 刘海高度 `notchHeight = safeAreaInsets.top`（或 `screen.frame.maxY - screen.visibleFrame.maxY`；典型值 ~32–38 pt）。
  - 需将 AppKit 坐标转换为 Electron 左上角原点坐标：`electronY = primaryScreenFrame.height - cocoaRect.maxY`（多屏垂直排列时相对于主屏 `frame.origin` 换算）。

### 1.2 纯 Electron `screen` API 的实际能力与缺口
核查 `node_modules/electron/electron.d.ts:8384-8465`（`Display`）与 `:12612-12632`（`Screen`）：
- `Display` 仅暴露 `id`、`bounds`、`workArea`、`size`、`workAreaSize`、`scaleFactor`、`internal`、`rotation`、`displayFrequency` 等字段；**不存在** `safeAreaInsets`、`auxiliaryTopLeftArea`、`auxiliaryTopRightArea` 或任何 notch 相关字段。
- 对比仓库现有适配：`src/electron/main.ts:190-197`（`os.display`）与 `src/electron/host-app.ts:116-123`（`HostOs.display`）目前甚至未暴露 `getAllDisplays()`，而 `src/electron/window-topology.ts:159-163`（`DualWindowScreenPort`）只向控制器暴露 `workArea`。
- **纯 JS 启发式测算的局限**：
  - 仅凭 `display.internal === true` + `topInset = display.workArea.y - display.bounds.y`（无刘海屏菜单栏通常 ~24–25 pt，刘海屏通常 ~32–38 pt），**可以粗略猜测**当前内建屏可能存在刘海（前提是用户未启用自动隐藏菜单栏），但：
    1. **完全无法得知真实刘海宽度与精确左右边界**（若硬件改款、高缩放模式或系统菜单栏高度变化，只能硬编码假设宽度，容易过宽遮挡状态栏图标或过窄露出两侧边角）；
    2. **当用户开启「自动隐藏菜单栏」**时，`workArea.y - bounds.y` 会退化为 `0`，纯 JS 启发式完全失效（而原生 `NSScreen.safeAreaInsets.top` 与 `auxiliaryTop*Area` 仍返回真实硬件几何）；
    3. 外接显示器虽然 `internal === false`，但个别带非标准安全区的显示器无法通过纯 JS 区分。

### 1.3 方案对比：纯 JS 启发式 vs 轻量 Swift CLI / helper vs 原生 Node Addon（N-API / `objc`）

| 维度 | 纯 JS 启发式（`electron.screen`） | 轻量 Swift CLI / 常驻 Helper | 原生 N-API `.node` 模块（ObjC++/Swift） |
| --- | --- | --- | --- |
| **几何精度** | 低（无真实宽度，受「自动隐藏菜单栏」破坏） | **精确**（直读 `NSScreen.safeAreaInsets` 与 `auxiliaryTopLeft/RightArea`，附带 `NSScreen` displayID / `CGDirectDisplayID` 对齐 Electron `Display.id`） | **精确**（同左） |
| **工程与构建复杂度** | 最低（零原生编译） | 低-中（打包进 `electron-builder.yml:16` `extraResources`，已有签名身份；支持 Universal Binary） | 中-高（需 `node-gyp`/CMake + Electron ABI 编译；`electron-builder.yml:14-15` 已配 `asarUnpack: node_modules/**/*.node`） |
| **热插拔/多屏监听** | 原生 `screen` 事件即可触发 | CLI 每次 `display-metrics-changed` / `display-added` / `display-removed` 按需调用（单次启动 ~20–50ms）或常驻进程推 JSON | 进程内同步调用（微秒级），可监听 `NSApplication.didChangeScreenParametersNotification` |
| **能力延展性** | 无法做全局拖拽/原生面板控制 | 若仅测几何可做一次性 CLI；若兼顾拖拽监听（见 §3）需常驻 Helper | 进程内可直接操控当前 `BrowserWindow` 的 `NSWindow`/`NSPanel` 原生属性与 `NSDraggingDestination` |

---

## 2. 窗口层级与全屏行为

### 2.1 Electron `y: 0` 夹紧陷阱与破除条件（一级关键事实）
- `node_modules/electron/electron.d.ts:6454-6457` 对 `BrowserWindow.setBounds` 明确标注：
  > *"On macOS, the y-coordinate value cannot be smaller than the Tray height. The tray height has changed over time and depends on the operating system, but is between 20-40px. Passing a value lower than the tray height will result in a window that is flush to the tray."*
- 核查 Electron 上游 `electron/shell/browser/ui/cocoa/electron_ns_window.mm` 中的 `- (NSRect)constrainFrameRect:(NSRect)frameRect toScreen:(NSScreen*)screen` 实现：
  - 默认（`enableLargerThanScreen` 为 `false`）直接调用 `[super constrainFrameRect:frameRect toScreen:screen]`，AppKit 会把窗口强制向下推到菜单栏下缘（即 `workArea.y`）。
  - 只有同时满足 **`frame: false` 且 `enableLargerThanScreen: true`**（`node_modules/electron/electron.d.ts:4243`）时，`electron_ns_window.mm` 才跳过夹紧直接返回 `result = frameRect`，允许窗口以 `y = display.bounds.y`（物理顶部 `0`）贴齐屏幕最上缘进入刘海/菜单栏带。

### 2.2 macOS `NSWindow.Level` 层级与遮挡边界
核查 CoreGraphics `CGWindowLevelKey` 与 AppKit `NSWindow.Level` 及 Electron `setAlwaysOnTop(flag, level)`（`node_modules/electron/electron.d.ts:6361`）：

| 层级常量（Electron / AppKit / CG 数值） | 相对系统 UI 的 Z-Order 位置 | 对菜单栏 / 状态图标 / 全屏 Space 的影响 |
| --- | --- | --- |
| `'floating'` / `NSWindow.Level.floating` (`3`) | 高于普通窗口，**低于**菜单栏 (`24`) | 无法盖住菜单栏/刘海；**仓库现状 `src/electron/host-app.ts:723` 即为此级** |
| `'main-menu'` / `NSMainMenuWindowLevel` (`24`) | 与系统主菜单栏同级 | 同级窗口排序受激活顺序影响，可能被系统菜单栏或全屏滑出菜单栏覆盖 |
| `'status'` / `NSStatusWindowLevel` (`25`) | **刚好高于系统菜单栏 (`24`)**，与状态栏项同区 | 可稳妥覆盖/贴合刘海区；同级或高于右侧 `NSStatusBar` 图标，不遮挡系统弹出菜单 (`101`) |
| `'pop-up-menu'` / `NSPopUpMenuWindowLevel` (`101`) | 高于状态栏与菜单栏，与右键/下拉菜单同级 | 强压系统菜单栏与状态图标；**会盖住**其他菜单栏图标的下拉菜单与部分控制中心浮层 |
| `'screen-saver'` / `NSScreenSaverWindowLevel` (`1000`) | 最高常规层，压过几乎全部系统 UI | 能压过全屏应用与菜单栏，但同样会遮挡系统通知、控制中心、弹窗与切换器，入侵感极强 |

**核心权衡**：
- 贴合/包裹刘海的最合理层级是 **`'status'`（25）**（或紧邻其上的 `'main-menu'`+1）；仅当需要压过系统全屏滑出菜单栏且接受覆盖菜单行为时才考虑 `'pop-up-menu'`（101）。
- 物理硬件刘海（摄像头传感器区域）在屏幕上没有可绘制像素，任何窗口都只能渲染在刘海**左右两侧（`auxiliaryTopLeftArea` / `auxiliaryTopRightArea`）与下方（`safeAreaInsets.top` 以下）**，利用黑色/深色背景与圆角自然包覆刘海。
- **状态栏图标遮挡风险**：左侧为当前焦点应用菜单，右侧（`auxiliaryTopRightArea`）为控制中心、时钟与第三方托盘图标（含 WALLA 自身 `Tray`，`src/electron/host-app.ts:667-679`）。当桌面空间不足时，macOS 会把溢出图标隐藏到刘海后方（不可点击）；若顶部岛在休眠态横向超出物理刘海过宽，或展开态长期停留在 `y < safeAreaInsets.top` 的左右两侧，就会直接遮住或抢走右侧托盘图标的点击。

### 2.3 `type: 'panel'`、全屏 Space、Mission Control 与多屏切换
- **`type: 'panel'`（`NSWindowStyleMaskNonactivatingPanel`）**：
  - Electron 官方文档说明：在 macOS 上 `type: 'panel'` 为窗口附加通常保留给 `NSPanel` 的 `NSWindowStyleMaskNonactivatingPanel`，允许窗口跨所有 Spaces 显示并浮在全屏应用之上，且点击/展示时不会激活所属主应用（避免把背后的 WALLA 主工作台拽到前台）。
  - **已知边界（Electron 上游 issues #31538 / #35815 / #53889）**：`BrowserWindow` 底层仍是 `NSWindow`（非原生 `NSPanel` 子类），部分风格掩码组合在 macOS 上存在限制，且一旦内部 `<input>` 获得 key focus 或调用 `win.focus()`（如 `src/electron/host-app.ts:728-732`），仍可能触发应用激活或焦点流转；需要配合 `showInactive()`、`did-resign-active` 监听（`src/electron/host-app.ts:375-380`）精细控制。
- **全屏 Space**：
  - `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`（`node_modules/electron/electron.d.ts:6815,24907-24924`）对应 AppKit `NSWindow.CollectionBehavior.canJoinAllSpaces | .fullScreenAuxiliary`，使窗口能出现在独立的全屏 App Space 内（注意：`skipTransformProcessType: true` 可避免 Electron 切换前后台进程类型导致的 Dock/窗口闪烁）。
  - 在原生全屏模式下，菜单栏默认隐藏进顶部黑边；只有鼠标推到屏幕最顶端时系统菜单栏才滑下（`mainMenu`/`statusBar` 层），因此静止在刘海处的灵动岛在全屏下仍保持可见，而展开向下延伸的面板不会挡住全屏内容主区。
- **Mission Control（调度中心）**：
  - `BrowserWindow` 构造项 `hiddenInMissionControl: true` 或 `win.setHiddenInMissionControl(true)`（`node_modules/electron/electron.d.ts:4279,6556`），对应 AppKit 避免窗口被调度中心平铺缩放；若希望顶栏岛像桌面常驻部件一样不参与调度中心窗口平铺，必须显式开启。
- **多显示器切换**：
  - 多屏环境通常只有内建 MacBook 屏带刘海，外接大屏无刘海（或用户将外接屏设为主屏）。`NSScreen` 各屏 `safeAreaInsets` 独立，外接屏没有物理刘海时，顶部岛应退化为「居中悬浮顶部胶囊（Top Pill）」或仅跟随内建刘海屏/当前光标所在屏（`display-metrics-changed` / `display-added` / `display-removed` 触发重定位）。

### 2.4 与仓库现有 `src/electron/` 实现的精确差异
当前 `HostApp.openCompanionWindow()`（`src/electron/host-app.ts:713-752`）与 `DualWindowController`（`src/electron/window-topology.ts`）的设计是「桌面右下角自由拖拽小方盒 + 居中输入框」，与顶部刘海灵动岛存在 **6 处结构性差异**：
1. 缺少 `enableLargerThanScreen: true`（`host-app.ts:716-721`），导致 `y` 必被 macOS 夹紧在 `workArea.y` 以下，无法进入刘海/菜单栏带。
2. `setAlwaysOnTop(true, 'floating')`（`host-app.ts:723`）层级只有 `3`，低于菜单栏（`24`/`25`），无法贴合刘海区。
3. `DualWindowController` 全链路使用 `workArea`（`host-app.ts:274-278`、`window-topology.ts:159-163`）且 `clampBounds`（`window-topology.ts:216-224`）强制把窗口限死在 `workArea` 内，天然排除了顶栏区域。
4. 未设置 `hiddenInMissionControl: true` / `setHiddenInMissionControl(true)`，进入调度中心时伴侣窗会被抽离并缩放平铺。
5. 未使用 `setIgnoreMouseEvents`，所有模式下窗口矩形都整块拦截鼠标点击。
6. 当前形态切换（`buddy 124x124` → `command 560x268` → `bubble 368x224` → `preview 680x560`，`window-topology.ts:10-15`）直接调用 `win.setBounds(this.bounds)`（`window-topology.ts:406-410`）调整 OS 窗口几何。

---

## 3. 悬停展开、点击穿透与拖拽投喂

### 3.1 静态隐藏/微显与不破坏系统菜单栏点击的边界
- **Electron 跨平台限制**：`win.setShape(rects)` 在 Electron `44.9.0` 中**仅支持 `win32` 与 `linux`**（`node_modules/electron/electron.d.ts:6675-6677`），**macOS 上不存在矩形区域裁剪 API**。
- 因此在纯 Electron 透明大窗下，非岛区必须依赖 **`win.setIgnoreMouseEvents(true, { forward: true })`**（`node_modules/electron/electron.d.ts:6572,22637-22646`）将透明区域点击穿透给下层的系统菜单栏、控制中心或普通应用窗口。
- **菜单栏点击保护边界**：
  - 静态微显态（Idle）：胶囊宽度**严格收敛在物理刘海宽度 + 两侧微窄扩展（例如左右各 +16~24pt 展示状态指示）**以内，或完全只在用户将光标移入刘海正上方/悬停触发时显示，保证系统左侧应用菜单与右侧控制中心/托盘图标处于穿透区或窗口外。
  - 若使用动态透明画布，Renderer 监听 `mousemove`，仅当指针命中实际可见岛区 DOM（非透明背景）时通知主进程调用 `setIgnoreMouseEvents(false)`；移出岛区回落为 `setIgnoreMouseEvents(true, { forward: true })`。

### 3.2 `setIgnoreMouseEvents(true, { forward: true })` 的关键陷阱：悬停 vs 系统级文件拖拽（核心发现）
核查 Apple `NSWindow.ignoresMouseEvents`、`NSDraggingDestination` 官方文档与 Electron `IgnoreMouseEventsOptions`：
1. **悬停检测可行但有延迟与事件差异**：
   - `setIgnoreMouseEvents(true, { forward: true })` 会把系统 `mouseMoved` 消息转发给 Chromium，从而在 Renderer 触发 `mousemove`/`mouseenter`/`mouseleave`，据此可把窗口切回 `setIgnoreMouseEvents(false)` 实现悬停展开。
   - 但转发链经由全局/本地鼠标监视器再经 IPC 切回主进程 `setIgnoreMouseEvents(false)`，高速划过顶部边缘时可能出现 1–2 帧漏检或偶发状态未及时切回导致穿透失效，需主进程定时兜底或离开防抖（debounce）。
2. **文件拖拽投喂（Drag-and-Drop from Finder）的致命冲突**：
   - **当 `NSWindow.ignoresMouseEvents == true` 时，macOS Window Server 在命中测试中直接跳过该窗口，AppKit 不会向其派发任何 `NSDraggingDestination` 消息（`draggingEntered:`、`draggingUpdated:`、`performDragOperation:`）！**
   - **`{ forward: true }` 只转发 `mouseMoved` 事件，并不转发 OS 级拖放会话（`NSDraggingSession`）的 `dragenter`/`dragover`/`drop`！** 在 macOS 上拖动文件时，系统派发的是 `leftMouseDragged` 而非 `mouseMoved`，因此**处于 `setIgnoreMouseEvents(true, { forward: true })` 穿透态的透明区域，无法靠 DOM `onDragEnter`/`onDrop` 感知用户正从访达把文件拖向刘海！**

### 3.3 本地文件拖拽投喂至顶部岛区的可行架构方案
要让文件从访达（Finder）或桌面流畅拖入休眠中的刘海岛，必须补齐「全局拖拽唤醒」机制（注意仓库 `src/electron/preload.ts:41` 已封装 `webUtils.getPathForFile(file)` 用于落盘后安全取真实路径）：
- **方案 A（推荐，轻量原生 Helper / N-API 监听全局拖拽）**：
  - 使用 AppKit `NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp])` 配合读取 `NSPasteboard(name: .drag)`（检查是否包含 `.fileURL` / `public.file-url` 等有效载荷，或先判断坐标是否接近刘海区 `[notchLeft - margin, notchRight + margin]`）。
  - 一旦检测到用户正拖着文件（或拖入顶部唤醒带），立即通知主进程将灵动岛切到展开态并调用 **`win.setIgnoreMouseEvents(false)`**；此时窗口进入正常的 `NSDraggingDestination` 接收态，Chromium DOM 原生 `onDragOver` / `onDrop` + `window.goallead.getPathForFile()` 即可直接接管文件投放；松手（`leftMouseUp`）或拖离后若未投放在岛内，自动恢复 `setIgnoreMouseEvents(true, { forward: true })` 与休眠态。
- **方案 B（原生 Swift 壳层直接承载 `NSDraggingDestination` + `NSView.hitTest` 局部穿透）**：
  - 若顶栏岛壳体为原生 `NSPanel`，则**不设置整窗 `ignoresMouseEvents = true`**，而是让内容容器 `NSView` 覆写 `hitTest(_ point: NSPoint) -> NSView?`——对透明背景区域直接返回 `nil`（系统原生完美穿透，零 IPC 延迟），仅对刘海胶囊区域返回自身 `NSView`；同时保留全局 `leftMouseDragged` 监测唤醒扩大投喂区，由原生 `NSDraggingDestination.performDragOperation` 拿取 `[URL]` 经本地通道交给 WALLA 主进程。
- **方案 C（纯 Electron 兜底，无原生代码）**：
  - 无法做到「平时全穿透 + 任意拖文件经过刘海自动弹出」。只能退化为：休眠态保留一小块**不开启 `setIgnoreMouseEvents(true)`** 的窄岛区（严格限制在物理刘海下方几像素或左右微边，不盖住菜单栏按钮），或靠全局快捷键唤起后再拖拽投喂。

---

## 4. 形态缩放与动画流畅度

### 4.1 直接 `win.setBounds(bounds, animate)` 动态缩放（仓库现状路径）
当前 `DualWindowController.resizeCompanion`（`src/electron/window-topology.ts:477-492`）与 `setMode`（`:431-475`）通过 IPC 调用 `win.setBounds(bounds)` 改变 `BrowserWindow` 尺寸。用于高频/弹簧（spring）动画时在 macOS 上存在硬性瓶颈：
- **`animate: true`**：调用 AppKit `NSWindow.setFrame(_:display:animate:)`，由 Cocoa 主线程按同步动画驱动窗口尺寸，而 Chromium `RenderWidgetHostViewMac` / `CALayer` 合成与 DOM 排版是异步进行的，极易产生**内容拉伸、边缘裁剪撕裂、透明层白/黑闪烁或残影**。
- **`animate: false` 逐帧驱动**：每帧需要 `Renderer RAF -> IPC -> Main -> NSWindow setFrame -> Chromium 重建/调整 Backing Store` 的往返，60/120Hz（ProMotion）下会产生明显 **IPC 抖动与帧率掉帧**；此外若 `hasShadow: true`，macOS 每帧都要重新计算透明窗口 alpha 轮廓阴影（仓库 `host-app.ts:718` 已设为 `hasShadow: false`，避开了阴影重算，但 `NSWindow` 尺寸重分配开销仍在）。
- **结论**：`setBounds` 只适合**极低频离散切换**（如展开/收起时一次性切大尺寸），**绝对不适合承载灵动岛的 Q 弹缩放/流光变形动画**。

### 4.2 较大预分配透明画布 + `setIgnoreMouseEvents(true, { forward: true })` + CSS/GPU 变形
- **机制**：创建一个固定尺寸覆盖最大展开形态的 `BrowserWindow`（如 `680x420` 或 `720x480`，居中锚定在刘海 `y = 0` 处，`frame: false`, `transparent: true`, `hasShadow: false`, `enableLargerThanScreen: true`），底层窗口尺寸**永不改变**；Renderer 内一个居中顶对齐的 `<div>` 用 CSS `transform` / `clip-path` / `width`+`height` / `border-radius` / `will-change: transform`（或 Framer Motion / WAAPI）在 GPU 合成层完成 60/120fps 灵动岛变形与阴影绘制。
- **核心权衡**：
  - **优势**：零 `NSWindow` 重排闪烁、零跨进程几何抖动、完美利用现有 React/Tailwind/Zustand 生态与多模态预览组件。
  - **劣势与代价**：
    1. **内存与 GPU 合成带宽**：常驻一个 `720x480 @2x` 透明纹理（Retina 下约 1440x960 RGBA ≈ 5.5 MiB 显存，Chromium 合成器仍会对整块透明 surface 做 alpha 混合）。
    2. **穿透与拖拽冲突**：静止时大透明画布覆盖在菜单栏及应用顶部，必须依赖 `setIgnoreMouseEvents(true, { forward: true })`，从而**必然触发 §3.2 的系统拖拽失灵问题**，必须配合原生全局拖拽监测（`leftMouseDragged` + `NSPasteboard(.drag)`）在拖拽接近时切回 `setIgnoreMouseEvents(false)`。
    3. **焦点控制（Focus）**：一旦展开态包含可输入指令框（`CommandBar`），若构造参数设 `focusable: false` 则无法打字；若可聚焦且使用 `type: 'panel'`，需谨慎处理「悬停微展（`showInactive` / 不抢焦点）」与「点击输入框 / 快捷键唤出（成为 Key Window 接收键盘输入）」两套焦点态转换，并在 `blur` / `did-resign-active` 时避免误伤背后正在操作的应用。
    4. **截屏隐身**：仓库已有 `concealOwnWindows()`（`src/electron/main.ts:51-71`）通过 `setOpacity(0)` 在看屏截图前隐藏所有 `ownWindows`，该方案可直接无缝复用。

### 4.3 轻量原生 Swift/AppKit 壳层（`NSPanel`）方案对照
若引入轻量原生 Swift/AppKit 壳层，常见两种落地形态：
1. **原生微壳体（推荐混合边界）**：静止休眠态、刘海状态指示、悬停丝滑弹簧微展、以及原生 `NSDraggingDestination` 文件接收区由一个极轻的 **Swift `NSPanel` Helper**（或进程内 N-API 原生面板）直接用 CoreAnimation / SwiftUI 渲染——天然具备 `NSView.hitTest` 零延迟局部穿透、真 `NSWindowStyleMaskNonactivatingPanel` 永不抢焦点、`NSScreen` 精确刘海贴合与无缝 Finder 拖拽；**展开后的重度对话/指令卡片与多模态预览仍复用 Electron `BrowserWindow`（或按需 `show`）**，通过本地 IPC / UDS 协调。
2. **原生面板包裹 WebView**：用原生 Swift `NSPanel` 托管 `WKWebView` 或嵌入渲染视图——虽能获得真 `NSPanel` 特性，但会割裂 Electron `preload.ts`、`goallead://` 自定义协议、`CSP` 与现有 `HostApp` IPC 体系（`src/electron/host-app.ts:559-601`），对当前工程红线成本过高，不建议。
