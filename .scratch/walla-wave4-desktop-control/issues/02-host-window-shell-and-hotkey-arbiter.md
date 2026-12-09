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

- [x] `src/electron/window-shell.ts`（`S05-12`）：独立承接主窗/伴侣窗创建、加载失败/渲染进程崩溃自愈、本地协议/CSP 资源加载、托盘图标与菜单、macOS 应用菜单，且无模块级可变全局状态，支持多次干净 `dispose()`。
- [x] `src/electron/host-app.ts`（`S05-12`）：移除已迁入 `WindowShell` 与 `HotkeyArbiter` 的窗口/托盘/热键实现，仅做模块装配、协调器接线与生命周期清理；`start()` 失败与重复 `shutdown()` 仍严格释放所有句柄与热键。
- [x] `src/electron/hotkey-arbiter.ts`（`S05-15`）：`setDesktopControlActive(true)` 优先注册 `Option+Esc`（标签 `⌥Esc`）；若 `globalShortcut.register('Option+Esc', ...)` 返回 `false`，自动回退注册 `CommandOrControl+Shift+Escape`（标签 `⌘⇧Esc`）；两者均被占时返回 `{ activeAccelerator: null, label: '点击急停' }` 且不抛错。
- [x] `src/electron/hotkey-arbiter.ts`（`S05-15`）：`setDesktopControlActive(false)` 立刻注销已注册的急停组合键；静止态（未操控）绝不占用 `Option+Esc` 或 `CommandOrControl+Shift+Escape`。
- [x] `src/electron/hotkey-arbiter.ts`（`S05-15`）：分层 `Escape` 栈按 `annotation_overlay` 优先于 `voice_capture` 消费，栈空时立即注销全局 `Escape`；唤出热键与语音热键冲突检测统一归口 `HotkeyArbiter`。
- [x] `src/electron/window-topology.ts` 与 `src/electron/companion-state.ts`：`setDesktopControl(banner)` 将 `desktopControlActive` 置为 `true` 并驱动 `island-machine` 进入 Priority 1 `desktop_control`（即便 `stealth === true` 仍优先显示，且不抢占目标应用焦点），`setDesktopControl(null)` 立即恢复原表面；`CompanionSnapshot.desktopControl` 经 Zod `.strict()` 校验。
- [x] `test/hotkey-arbiter.test.ts`、`test/window-topology.test.ts`、`test/electron-ipc.test.ts`、`test/companion-window.test.ts`：覆盖急停热键动态注册/注销/冲突回退、分层 `Escape` 栈、穿透隐身优先级与真实 Electron 伴侣窗不回归。
- [x] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `node --test test/hotkey-arbiter.test.ts test/window-topology.test.ts test/electron-ipc.test.ts test/companion-window.test.ts`

## Evidence（ID → 自动化测试 / 验证命令）

| 验收项 / ID | 证据 |
| --- | --- |
| AC1 `WindowShell` 独立承接窗口/托盘/菜单（`S05-12`） | `src/electron/window-shell.ts`（新增 282 行）承载 `openCompanionWindow`/`openMainWindowInstance`/`configureWindow`/`webPreferences`/`windowUrl`/`setupTray`/`updateTrayMenu`/`setupApplicationMenu`/`createTrayBitmap`/`summonCompanion`，依赖全部经 `WindowShellHost` 注入、`#tray` 为实例字段（无模块级可变状态），`dispose()` 幂等；`test/companion-window.test.ts`「真实 Electron 启动双窗口、状态切换及私有状态持久化」✅（`did-fail-load`/`render-process-gone` 自愈监听保留在 `host-app.ts`） |
| AC2 `host-app.ts` 只做装配（`S05-12`） | `git diff src/electron/host-app.ts`：窗口/托盘/菜单/热键实现全部迁出，剩 6 个一行委托 + `#arbiter`/`#shell` 装配；`#closeResources` 顺序为 `arbiter.dispose()` → `shell.dispose()`；`test/electron-ipc.test.ts` 9/9 覆盖 `start()` 失败与重复 `shutdown()`（断言 `globalShortcut` 全清） |
| AC3 急停优先 `⌥Esc`，冲突回退 `⌘⇧Esc`，全被占降级点击（`S05-15`） | `test/hotkey-arbiter.test.ts`:「Option+Esc 被占用时回退 CommandOrControl+Shift+Escape，两者都被占时降级为点击急停」（`{ activeAccelerator: null, label: '点击急停' }` 且不抛错）；`test/electron-ipc.test.ts` 断言 `harness.shortcuts.has('Option+Esc')` 且 `stopShortcutLabel === '⌥Esc'` |
| AC4 `setDesktopControlActive(false)` 立即注销，静止态不占用 | `test/hotkey-arbiter.test.ts`:「急停热键只在操控活跃时占用，未激活时立即注销」（`false` 返回 `{activeAccelerator:null,...}` 且 `shortcuts.size === 0`）；`test/electron-ipc.test.ts` 触发急停回调后断言急停键已注销 |
| AC5 分层 Escape 栈 + 冲突归口（`S05-15`） | `test/hotkey-arbiter.test.ts`:「分层 Escape 栈：annotation_overlay 优先于 voice_capture，栈空立即注销」（`order === ['annotation']`，栈空后 `shortcuts.has('Escape') === false`）「语音热键统一归口」「唤出热键冲突只报告不抛错，切换与 disabled 会释放旧加速键，dispose 释放全部」 |
| AC6 隐身优先级 + Zod `.strict()` | `test/window-topology.test.ts`:「隐身中被急停条强制接管…」（`surface==='desktop_control'`、`ignoreMouseEvents` 为 `{ignore:false}`、`visible===true`；清空后回隐身 + 穿透；`taskId: ''` 抛错；重复同值不重复广播）；`desktopControlBannerSchema` 为 `.strict()`；`test/window-topology.test.ts` 35→37 全绿 |
| AC7 四个测试文件覆盖 | `test/hotkey-arbiter.test.ts` 7/7、`test/window-topology.test.ts` 37/37、`test/electron-ipc.test.ts` 9/9、`test/companion-window.test.ts` 1/1（真实 Electron，串行执行） |
| AC8 验证命令 | `npm run check` ✅（tsc ×2 + `check:pi-sdk` 1.6.0 + `check:ui`）；`npm run build` ✅（`native/` 未改，helper 按 mtime 跳过重编）；`node --test test/hotkey-arbiter.test.ts test/window-topology.test.ts test/electron-ipc.test.ts test/companion-window.test.ts` ✅ 54/54 |

红线核对：`src/electron/csp.mjs`、`electron-builder.yml`、`native/macos-helper/*`、`src/storage/store.ts`（`SCHEMA_VERSION = 8`）、`data/pi/*` 零改动；`WindowShell` 复用既有 `DualWindowController`，不新增浏览器/窗口强杀路径。
已知限制：急停条真实点击路径需等票据 05 提供 IPC 入口，`companion-window.test.ts` 目前只验证不回归。
