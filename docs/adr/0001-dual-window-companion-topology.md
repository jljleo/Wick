# Dual-Window Topology: Top Dynamic Island Companion + On-Demand Main Workbench

WALLA splits its UI into two windows rather than one morphing floating frame: a top-edge **Dynamic Island** (`BrowserWindow` transparent GPU-morphing canvas anchored to the macOS notch/top edge via a shared Swift Helper) for cross-workspace ambient status, quick `Home` chat (`Alt+Space`), drag-drop `Context`, and urgent stops/approvals, paired with an on-demand **Main Workbench** for multi-`Task` timelines, `Artifact` previews, full `Intervention` context, and Settings.

## Considered Options

- **Single-window multi-state morphing**: Cramped for concurrent `Task` lists, local file previews, and Settings while losing normal desktop window ergonomics.
- **Pure menu-bar accessory with no Dock icon**: Hiding the Dock icon (`app.setActivationPolicy('accessory')` or toggling `app.dock.hide/show`, which hits Electron's >1s macOS debounce quirk) makes the Main Workbench hard to rediscover.
- **Live OS window resizing during island animations**: Continuously calling `setBounds` on a transparent macOS window causes frame jitter and compositor artifacts; a fixed transparent canvas (`enableLargerThanScreen: true`) avoids window-server thrashing.
- **Hiding the companion whenever Main Workbench focuses (v1 behavior, dropped)**: Hiding the ambient strip broke continuity during active tasks and desktop control; the slim Dynamic Island now stays visible alongside the focused Workbench (with a Tray stealth toggle for screen-sharing).

## Consequences

- Closing Main Workbench calls `hide()` rather than quitting; `app.hide()` is forbidden because it hides the Dynamic Island as well.
- Screen capture self-window avoidance uses `ScreenCaptureKit` `excludePid` on macOS 14+ and `setOpacity(0)` on the `desktopCapturer` fallback rather than `hide()`/`showInactive()`, preserving Z-order and focus.
- Voice invocation hotkeys are separated from `Alt+Space` (see [ADR-0004](./0004-zero-cost-voice-pipeline-and-audio-privacy.md)), and multi-item island capacity/surface projection is governed by [ADR-0005](./0005-personal-companion-cognition-and-proactivity.md).
