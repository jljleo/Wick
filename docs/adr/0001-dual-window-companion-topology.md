---
status: accepted
---

# Dual-Window Topology: Ambient Dynamic Island Companion + On-Demand Main Workbench

> **Implementation status**: **Wave 1–4 are implemented in `src/`**: the top-edge Dynamic Island, Shared Swift Helper, 8-level surface arbitration, notch-fitted `[对话 | 任务 N]` drawer, voice listening surface, `Home` dual-lane routing, silent auto-context, and desktop-control stop strip all run alongside the classic workbench. Remaining items (`Folder Grant`/local sandbox, unlimited concurrency, and physical `CodeLead → WALLA` rename) are scheduled for **Wave 5–7** of `tasks/todo.md`.

WALLA uses a dual-window desktop topology separating lightweight, cross-workspace ambient presence from heavy multi-task workspaces:

- **Companion Window (v1 -> v2 Top Dynamic Island, Wave 1 implemented)**: The former free-floating companion buddy has been replaced by a top-edge **Dynamic Island** anchored seamlessly to the macOS hardware notch (invisible/merged when idle on notched displays, slim top-center capsule on non-notch/external displays) and following the active cursor display. It handles unified text invocation (`Alt+Space`), glanceable notch-flanking telemetry/wings, inline quick-answer & `[对话 | 任务 N]` drawer with the fixed three-part composer, drag-and-drop Context feeding, and urgent `Approval` / desktop-control stop strip.
- **Main Workbench Window**: Standard desktop window opened on demand for long `Home` conversations, concurrent background `Task` timelines, `Artifact` previews, full `Intervention` context, per-task scoped reply, `Folder Grant`/`Skill`/`MCP` management, and grouped Settings.

## Considered Options

- **Single-window multi-state morphing (rejected)**: Forcing concurrent `Task` lists, local file previews, long `Artifact`s, and settings into an always-on-top floating frame makes the panel cramped while losing standard desktop window ergonomics.
- **Pure menu-bar accessory with no Dock icon (rejected)**: Hiding the Dock icon (`app.setActivationPolicy('accessory')` or toggling `app.dock.hide/show`, which carries Electron's >1s macOS debounce quirk) makes the Main Window harder to rediscover once hidden.
- **Resizable live OS window per state morph (rejected for v2)**: Continuously resizing a macOS transparent `BrowserWindow` during spring transitions introduces frame jitter and compositor artifacts; fixed transparent GPU-morphing Electron canvas (`enableLargerThanScreen: true`) avoids window server thrashing.

## Consequences

- **Strict window boundary**: Dynamic Island owns instant ambient status (8-level priority arbitration), unified `Alt+Space` text/voice trigger, short in-place `Home` Q&A + auto-split `Task` chips, drag-drop Context capture, and visible desktop-control emergency stop / single-card FIFO `Approval`. Main Workbench owns everything heavier, including single-`Task` focused chat that bypasses global auto-splitting.
- **macOS host lifecycle (v2 target)**: Dynamic Island runs as a frameless transparent `BrowserWindow` (`frame: false`, `enableLargerThanScreen: true`, `'status'` level, `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`, `showInactive()`), paired with a shared signed Swift Helper providing `NSScreen.safeAreaInsets` / `auxiliaryTopLeftArea` / `auxiliaryTopRightArea` notch geometry and global `leftMouseDragged` wakeup. Closing Main Window calls `hide()` instead of quitting; `app.hide()` must not be used; IPC `trusted()` verification covers both windows. Screen capture self-window avoidance uses `setOpacity(0)` rather than `hide()`/`showInactive()` to preserve Z-order and focus.
- **Focus & coexistence discipline**: Empty composer dismisses on `blur` or `Esc`; non-empty draft, active voice recording, pending `Intervention`, live desktop-control strip, or unread delivery drawer survives `blur`. Unlike v1 (which hid the floating buddy when the Main Window focused), **v2 keeps the slim Dynamic Island visible when the Main Workbench is focused** (without overlapping workbench top chrome); `Tray` provides a quick stealth toggle to hide the Dynamic Island completely during screen-sharing or presentations.
