# 调研 Electron macOS 在场伴侣窗口与按需看屏能力边界

Type: research
Status: resolved

## Question

查证 Electron 44 官方文档与本仓库 `src/electron/` 现有实现，明确 macOS（兼顾 Windows 差异）下实现「桌面在场伴侣 + 按需主窗口」与「按需看屏感知」的一手技术事实与硬限制：

1. 跨桌面与全屏应用可见性：`setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })`、窗口类型（`panel` / 无边框浮窗）、`alwaysOnTop` 层级（`floating` / `pop-up-menu` / `screen-saver`）在 macOS 全屏 Space 下的实际表现与副作用；
2. 不抢焦点显示与交互：`showInactive()`、`focusable` 切换、全局快捷键唤出时焦点恢复与系统快捷键冲突处理；
3. 多窗口协同与菜单栏托盘：常驻轻伴侣窗 + 按需独立主工作窗（双窗管理、隐藏/关闭/Dock 图标策略、`Tray` 兜底）；
4. 按需看屏上下文：`desktopCapturer.getSources` 在 Electron 44 + macOS Sequoia/Sonoma 下的行为、`systemPreferences.getMediaAccessStatus('screen')` 权限检测、活跃窗口识别限制、截图耗时与隐私/CSP（`data:` PNG）兼容性。

## Answer

已基于 Electron 44.9.0 官方类型文档（`node_modules/electron/electron.d.ts`）、Electron 官方文档（`electronjs.org`）与仓库 `src/electron/` 现状完成全部 4 项查证，详见 [01-electron-macos-companion-window.md](../research/01-electron-macos-companion-window.md)：

1. **跨桌面与全屏可见性**：macOS 伴侣窗应组合 `type: 'panel'`（`NSWindowStyleMaskNonactivatingPanel`）、`setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` 与 `setAlwaysOnTop(true, 'screen-saver')` 以越过 Dock 并浮于全屏 Space；Windows 不支持 `setVisibleOnAllWorkspaces`。
2. **不抢焦点显示与快捷键**：初始化与静默更新需用 `show: false` + `showInactive()`；双窗架构下禁止用 `app.hide()` 收起命令条（会连带隐藏常驻伴侣窗）；`globalShortcut.register` 冲突静默返回 `false`，须延续现有 `hotkeyConflict` 状态反馈。
3. **双窗协同与托盘**：主工作窗与伴侣窗解耦（macOS `window-all-closed` 不退出，主窗关闭走 `hide()` 兜底），须改造 `src/electron/main.ts` 的单窗口 `trusted()` 校验为多窗口注册表，并结合 `skipTaskbar: true` / `app.dock` 与 `Tray` 托盘兜底。
4. **按需看屏边界**：`systemPreferences.getMediaAccessStatus('screen')` 仅做前置查询，需按需发起 `desktopCapturer.getSources`（纯视频流无需 `NSAudioCaptureUsageDescription`）才能触发 macOS TCC 登记；无原生模块时 `getSources` 不提供 Z-order/活跃窗口标识，适合采用“光标所在屏直抓或用户显式选窗”的两段式策略，返回 `data:image/png;base64,...` 完全兼容现有 `csp.mjs`（`img-src 'self' data:`）。
