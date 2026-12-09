# 02: `HostApp` 窗口壳拆分与统一热键仲裁器（闭环 `S05-12` + `S05-15`）

**What to build:**
1. 从 `HostApp` 拆出职责独立的 `WindowShell`（负责主窗/伴侣窗 BrowserWindow 创建、加载与崩溃自愈、协议/CSP 资源加载、托盘图标与菜单、macOS 原生应用菜单），使 `HostApp` 退回到装配与生命周期编排层（闭环 `S05-12`）。
2. 新建宿主机唯一 `HotkeyArbiter`，统一收口所有 `globalShortcut` 与 Swift Helper 热键注册（闭环 `S05-15`），按严格优先级裁决：`desktop_control` 动态急停组合键（`Option+Esc`，冲突自动回退 `CommandOrControl+Shift+Escape`，仅在操控活跃时注册、结束即刻注销） > 分层临时 `Escape` 栈（语音态与预留给未来语音画板的顶层消费槽） > 全局语音热键 > 伴侣抽屉唤出热键。
3. 将真实 `desktopControlActive` 与急停条元数据（`taskId`、`targetApp`、`actionSummary`、`stopShortcutLabel`）接入 `DualWindowController`、`CompanionSnapshot` 与 `HotkeyArbiter`，替换 `window-topology.ts` 中硬编码的 `desktopControlActive: false`。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files**:
  - `src/electron/window-shell.ts`（新增）
  - `src/electron/hotkey-arbiter.ts`（新增）
  - `src/electron/host-app.ts`
  - `src/electron/window-topology.ts`
  - `src/electron/companion-state.ts`
  - `src/electron/island-machine.ts`（仅在需要暴露急停条元数据或保持优先级断言一致时最小改动）
  - `test/window-topology.test.ts`、`test/hotkey-arbiter.test.ts`（新增）、`test/electron-ipc.test.ts`、`test/companion-window.test.ts`
- **Untouched areas (owned by parallel Tickets 01 / 04)**:
  - `src/pi/*`、`src/screen/*`、`src/core/workbench.ts`、`src/core/capability-hub.ts`（Ticket 01）
  - `native/macos-helper/*`、`src/electron/macos-helper*`、`src/desktop/*`（Ticket 04）
  - `src/electron/csp.mjs`（零改动）
  - `src/renderer/companion/IslandReservedSlots.tsx` 替换急停条 UI（归 Ticket 06）

**Canonical contracts:**
```ts
// src/electron/companion-state.ts
export const desktopControlBannerSchema = z.object({
  taskId: z.string().min(1),
  targetApp: z.string().min(1).max(120),
  actionSummary: z.string().min(1).max(200),
  stopShortcutLabel: z.string().min(1).max(40),
}).strict();
export type DesktopControlBanner = z.infer<typeof desktopControlBannerSchema>;
// CompanionSnapshot adds optional nullable field:
// desktopControl: DesktopControlBanner | null;

// src/electron/hotkey-arbiter.ts
export type EscapeLayerId = 'annotation_overlay' | 'voice_capture';
export type HotkeyArbiterPorts = {
  globalShortcut: {
    register(accelerator: string, callback: () => void): boolean;
    unregister(accelerator: string): void;
  };
  setHelperVoiceHotkey(input: { key: 'right_option' | 'left_option' | 'fn' | 'none'; holdMs: number }): Promise<void>;
};

export interface HotkeyArbiter {
  setCompanionHotkey(hotkey: CompanionHotkey, onTrigger: () => void): { registered: boolean; conflict: boolean };
  setVoiceHotkey(hotkey: VoiceHotkey, onTrigger: () => void): Promise<{ registered: boolean; conflict: boolean }>;
  setEscapeLayer(layer: EscapeLayerId, active: boolean, onEscape?: () => void): void;
  /** Dynamically registers Option+Esc (fallback CommandOrControl+Shift+Escape) ONLY while active. */
  setDesktopControlActive(active: boolean, onEmergencyStop?: () => void): { activeAccelerator: string | null; label: string };
  /** Clears all registered global shortcuts and helper voice binding on shutdown. */
  dispose(): void;
}

// src/electron/window-topology.ts — DualWindowController additions
// setDesktopControl(banner: DesktopControlBanner | null): void;
// When banner !== null, currentSurface() sets desktopControlActive: true (Priority 1, overrides stealth).
```

## Acceptance Criteria

- [ ] `src/electron/window-shell.ts`（`S05-12`）：独立承接主窗/伴侣窗创建、加载失败/渲染进程崩溃自愈、本地协议/CSP 资源加载、托盘图标与菜单、macOS 应用菜单，且无模块级可变全局状态，支持多次干净 `dispose()`。
- [ ] `src/electron/host-app.ts`（`S05-12`）：移除已迁入 `WindowShell` 与 `HotkeyArbiter` 的窗口/托盘/热键实现，仅做模块装配、协调器接线与生命周期清理；`start()` 失败与重复 `shutdown()` 仍严格释放所有句柄与热键。
- [ ] `src/electron/hotkey-arbiter.ts`（`S05-15`）：`setDesktopControlActive(true)` 优先注册 `Option+Esc`（标签 `⌥Esc`）；若 `globalShortcut.register('Option+Esc', ...)` 返回 `false`，自动回退注册 `CommandOrControl+Shift+Escape`（标签 `⌘⇧Esc`）；两者均被占时返回 `{ activeAccelerator: null, label: '点击急停' }` 且不抛错。
- [ ] `src/electron/hotkey-arbiter.ts`（`S05-15`）：`setDesktopControlActive(false)` 立刻注销已注册的急停组合键；静止态（未操控）绝不占用 `Option+Esc` 或 `CommandOrControl+Shift+Escape`。
- [ ] `src/electron/hotkey-arbiter.ts`（`S05-15`）：分层 `Escape` 栈按 `annotation_overlay` 优先于 `voice_capture` 消费，栈空时立即注销全局 `Escape`；唤出热键与语音热键冲突检测统一归口 `HotkeyArbiter`。
- [ ] `src/electron/window-topology.ts` 与 `src/electron/companion-state.ts`：`setDesktopControl(banner)` 将 `desktopControlActive` 置为 `true` 并驱动 `island-machine` 进入 Priority 1 `desktop_control`（即便 `stealth === true` 仍优先显示，且不抢占目标应用焦点），`setDesktopControl(null)` 立即恢复原表面；`CompanionSnapshot.desktopControl` 经 Zod `.strict()` 校验。
- [ ] `test/hotkey-arbiter.test.ts`、`test/window-topology.test.ts`、`test/electron-ipc.test.ts`、`test/companion-window.test.ts`：覆盖急停热键动态注册/注销/冲突回退、分层 `Escape` 栈、穿透隐身优先级与真实 Electron 伴侣窗不回归。
- [ ] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `node --test test/hotkey-arbiter.test.ts test/window-topology.test.ts test/electron-ipc.test.ts test/companion-window.test.ts`
