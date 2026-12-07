# 调研 Electron 与 macOS 顶部刘海灵动岛窗口技术边界

Type: research
Status: resolved

## Question

查证 Electron（以仓库 `package.json` 及 `node_modules/electron/electron.d.ts` 实际版本为准）、Apple AppKit 官方文档与本仓库 `src/electron/` 现有代码，明确实现 macOS 顶部刘海灵动岛窗口的一手技术事实与边界：

1. **刘海几何与多屏探测**：如何精确获取 MacBook 刘海区域（`NSScreen.auxiliaryTopLeftArea`、`auxiliaryTopRightArea`、`safeAreaInsets`）与非刘海屏/外接显示器差异；纯 Electron `screen` API 的能力缺口与轻量 Swift helper / 原生模块方案对比。
2. **窗口层级与全屏行为**：覆盖或贴合菜单栏所需的 macOS 窗口层级（`status` / `main-menu` / `pop-up-menu` / `screen-saver`）、`NSPanel`（`NSWindowStyleMaskNonactivatingPanel`）在全屏 Space、调度中心（Mission Control）与多显示器切换下的表现及对状态栏图标的遮挡风险。
3. **悬停展开、点击穿透与拖拽投喂**：刘海区静态隐藏/微显、悬停展开、非激活态点击穿透与本地文件拖拽投喂至顶部岛区的可行方案，以及不破坏系统菜单栏点击的边界。
4. **形态缩放与动画流畅度**：Electron 无框窗口直接 `setBounds` 缩放变形的抖动/闪烁问题，与「较大透明画布 + `setIgnoreMouseEvents(true, { forward: true })`」方案在性能、拖拽投喂和焦点控制上的权衡。

## Answer

已完成查证并沉淀于 [01-macos-notch-island-window.md](../research/01-macos-notch-island-window.md)，核心结论如下：

- **几何探测与坐标破限**：纯 Electron `screen` API（`electron.d.ts:8384-8465`）无刘海字段且「自动隐藏菜单栏」会破坏 `workArea` 启发式，必须通过轻量 Swift Helper / N-API 读取 macOS 12+ `NSScreen.safeAreaInsets` 与 `auxiliaryTopLeftArea`/`auxiliaryTopRightArea`；同时 Electron 默认会在 `constrainFrameRect:toScreen:` 将窗口 `y` 夹紧到菜单栏下方（`electron.d.ts:6454-6457`），需同时开启 `frame: false` 与 `enableLargerThanScreen: true` 才能使窗口贴齐物理顶部 `y = 0`。
- **窗口层级与现有代码差距**：建议顶部刘海岛使用 `'status'`（`25`）层级并配合 `type: 'panel'`、`setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` 及 `hiddenInMissionControl: true`；而仓库现状 `src/electron/host-app.ts:716-724` 仍为 `'floating'`（`3`）且缺失 `enableLargerThanScreen`、`hiddenInMissionControl` 与 `setIgnoreMouseEvents`，`window-topology.ts` 也全链路以 `workArea` 钳位，均需针对顶栏形态重构或旁路。
- **穿透与拖拽投喂硬约束**：Electron 的 `setShape` 在 macOS 不可用（仅 `win32`/`linux`，`electron.d.ts:6675-6677`），只能用 `setIgnoreMouseEvents(true, { forward: true })`；但处于 `ignoresMouseEvents = true` 的窗口无法接收 AppKit `NSDraggingDestination` 拖放事件且 `forward: true` 不转发系统拖放会话，故文件拖入休眠刘海必须依赖原生 `NSEvent.addGlobalMonitorForEvents(.leftMouseDragged)` + `NSPasteboard(.drag)` 监测接近后切回 `setIgnoreMouseEvents(false)`（或由原生 `NSPanel` 通过 `NSView.hitTest` 做局部穿透）。
- **动画与架构选型**：严禁在高频动画中使用 `win.setBounds` 缩放（存在 `NSWindow` 与 Chromium 合成器异步导致的闪烁和 IPC 抖动）；纯 Electron 路径应采用「固定尺寸透明画布 + CSS/GPU 变形 + 轻量原生 Helper 负责刘海探测与全局拖拽唤醒」，若追求零穿透延迟与真非激活态输入焦点，则进一步将静态/拖拽胶囊壳体下沉为原生 Swift `NSPanel`，展开后的指令与预览面板仍复用 Electron。
