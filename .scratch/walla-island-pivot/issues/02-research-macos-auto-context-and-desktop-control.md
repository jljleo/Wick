# 调研 macOS 自动感知与桌面操控技术路线

Type: research
Status: resolved

## Question

查证 Apple 官方文档（`ScreenCaptureKit`、`AXUIElement` / Accessibility、AppleScript / JXA、`CGEvent` / `CGEventTap`）、Electron API、Pi SDK 与本仓库 `src/screen/`、`src/browser/`、`src/core/` 现有代码，明确 macOS 自动看屏感知与桌面操控的一手技术事实：

1. **低延迟自动上下文感知**：用户触发灵动岛或开口说话时，如何低延迟识别当前活跃应用/前台窗口信息并自动抓取上下文（干净排除 WALLA 自身窗口、是否需新原生接口、对 TCC 屏幕录制权限体验的影响）。
2. **L2.5 语义操控 vs L3 像素级键鼠操控**：
   - L2.5（`AXUIElement` 辅助功能树读写、选中文本获取、AppleScript/JXA、系统快捷方式）在真实 macOS 应用（原生 App、Chromium/Electron、办公与即时通讯软件）中的可用率、延迟、权限门槛与失效模式；
   - L3（`CGEvent` 鼠标/键盘注入 + 视觉闭环）的准确率、耗时、多屏 DPI/坐标系陷阱及权限要求（辅助功能 + 屏幕录制）。
3. **瞬间物理接管与急停机制**：如何可靠实现灵动岛急停按钮、全局急停热键，以及通过 `CGEventTap` 监听用户鼠标移动/键盘输入从而立即暂停或交出控制权的技术可行性与额外权限影响（如输入监控）。
4. **与 `CapabilityHub` 及统一 `Approval` 的集成**：如何在保持 `pi-session-worker` 为 `noTools: 'builtin'` 的前提下，将桌面感知与操控封装为主进程代理工具（或轻量 Swift helper 子进程），并对齐 `Approval` 门禁。

## Answer

已完成查证并沉淀于 [02-macos-auto-context-and-desktop-control.md](../research/02-macos-auto-context-and-desktop-control.md)，核心结论如下：

- **低延迟感知与无闪烁截屏**：前台应用名/PID 可通过 `NSWorkspace.shared.frontmostApplication` 在亚毫秒级零权限获取；选中文本与窗口标题需通过 `AXUIElement`（Accessibility 权限 + 必设 `AXUIElementSetMessagingTimeout`）获取；以 macOS 14+ `ScreenCaptureKit`（`SCScreenshotManager.captureImage` + `SCContentFilter(display:excludingApplications:)` / `desktopIndependentWindow`）替换当前 `src/electron/main.ts` 的 `setOpacity(0) + 150ms + desktopCapturer`，可零闪烁、低延迟地排除 WALLA 自身窗口，但须注意 macOS 15 Sequoia 对非系统 picker 后台抓屏存在约每月一次的系统级确认弹窗。
- **L2.5 语义操控与 L3 像素操控互补**：`AXUIElement` 与 AppleScript/JXA 在原生应用中可用率高、延迟在毫秒级，但 Chromium/Electron 应用默认懒加载无障碍树，必须注入 `AXManualAccessibility` / `AXEnhancedUserInterface` 唤醒，且部分自绘/IM/办公应用节点残缺，Automation（Apple Events）则按「源→目标 App」成对弹窗并强依赖 `NSAppleEventsUsageDescription`；L3（`CGEvent` + 视觉闭环）作为兜底单步耗时达 1–4 秒，工程上必须严格处理 Quartz 左上角原点 vs AppKit 左下角原点翻转、Retina `scaleFactor` 换算以及多屏负坐标偏移。
- **瞬间物理接管与最小权限急停**：急停按钮直接联动 `Workbench` 中止并与原生执行器硬同步；全局急停热键可复用 `DualWindowController` + `globalShortcut`（仅在操控期动态注册组合热键，避免常态抢占单键 `Esc`）。利用 `CGEventSource(.privateState)` + `eventSourceUserData` 魔数标签可 100% 区分自发与物理 HID 事件；优先使用「操控期按需开启的只读透传 `.defaultTap`」（复用已申请的 Accessibility 权限）或轻量坐标/空闲轮询，避免使用 `.listenOnly` 从而省去额外的 `Input Monitoring` 权限弹窗。
- **架构落地与 `CapabilityHub` / `Approval` 对齐**：继续保持 `pi-session-worker` 的 `noTools: 'builtin'` 无特权边界，在主进程实现 `DesktopCapability`（同步可升级 `ScreenOsPort`）并通过 `stdio` NDJSON 驱动同 Team ID 签名的原生 Swift Helper CLI；高风险 L2.5 写操作与 L3 注入统一接入 `InterventionCoordinator` 待落地的 `approval` 门禁，并对所有外部窗口/文本上下文执行不可信隔离与物理接管硬熔断。
