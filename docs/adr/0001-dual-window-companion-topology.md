---
status: accepted
---

# Dual-Window Topology: Ambient Companion Panel + On-Demand Main Window

WALLA replaces the previous single-window morphing floating shell with a dual-window desktop topology: a lightweight, cross-workspace macOS `NSPanel` companion for zero-friction ambient presence and instant actions, paired with a standard on-demand Main Window for multi-task management, long `Artifact` reading, complex `Intervention` handling, and `Capability`/`Folder Grant` administration. This resolves the structural conflict between staying featherlight over full-screen Spaces and giving L2 local files, 2–4 concurrent `Task`s, and rich deliverables room to breathe.

## Considered Options

- **Single-window multi-state morphing (rejected)**: Forcing concurrent `Task` lists, local file previews, long `Artifact`s, and settings into an always-on-top floating frame makes the panel cramped while losing standard desktop window ergonomics.
- **Pure menu-bar accessory with no Dock icon (rejected)**: Hiding the Dock icon (`app.setActivationPolicy('accessory')` or toggling `app.dock.hide/show`, which carries Electron's >1s macOS debounce quirk) makes the Main Window harder to rediscover once hidden.

## Consequences

- **Strict window boundary**: Companion Panel is restricted to ambient status presence, compact command bar (`Context` + launch `Task`), and lightweight glanceable bubbles (short answer / one-click `Approval`); Main Window owns everything heavier.
- **macOS host lifecycle**: Companion Panel uses `type: 'panel'` + `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` + `floating` level (below Spotlight/notification/menu UI) + `showInactive()`. Closing Main Window calls `hide()` instead of quitting; `app.hide()` must not be used to dismiss the command bar (it would hide the companion panel too); IPC sender verification (`trusted()`) must support a multi-window registry. 按需看屏避让自有窗口时，macOS/Windows 须使用 `setOpacity(0)` 而非 `hide()`/`showInactive()`，以在不破坏后台主窗 Z 序和焦点的前提下将自身像素移出 `desktopCapturer`。
- **Focus discipline**: Empty command bar dismisses on `blur` or `Esc`; non-empty draft, pending `Intervention`, or unread delivery bubble stays visible across `blur` so switching to Chrome or Finder never loses work; the buddy badge hides while the Main Window is focused and returns when the Main Window blurs/minimizes; `Tray` offers a toggle to hide the desktop companion badge during full-focus/screen-sharing sessions.
