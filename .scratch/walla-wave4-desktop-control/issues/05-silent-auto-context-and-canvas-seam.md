# 05: 静默自动看屏管线与未来语音画板接缝

**What to build:**
1. 落地「唤起仅记目标、发送/停麦瞬间抓帧」的静默自动看屏管线：用户从灵动岛抽屉或全局语音热键唤起瞬间仅零像素开销记录上一个外部活跃应用/窗口标识；真正提交文字或停麦发送时（且设置 `autoContextEnabled === true`），经 Swift Helper `ScreenCaptureKit` 纯内存单帧抓屏（macOS <14 或 Helper 不可用时平滑回退到现有 Electron `desktopCapturer` 路径）并采集 `NSWorkspace` / `AXUIElement` 文本上下文。
2. 落地统一视觉上下文优先级与未来语音屏幕圈画标注接缝：将底层无闪烁单帧抓屏与「发送提交回调」解耦为独立可调用原语；提交前严格按「**显式贴图 / 未来语音屏幕圈画图 > 静默自动看屏**」裁决（本轮已有显式图时自动看屏直接让位、不重复截屏）；主工作台内发消息绝不触发自动抓屏。
3. 严守隐私与安静体验红线：自动抓屏图像始终强制纯内存 `ephemeral`（零临时文件、零 `session.jsonl` base64 落盘）；外部应用名/窗口标题/选中文本统一包裹在 `<untrusted_desktop_context>` 不可信隔离块中以 `runtimeContext` 注入；未授屏幕录制权限时绝不弹系统权限弹窗骚扰，静默降级为纯应用名文本上下文；灵动岛绝不渲染常驻「看屏中」徽标。

**Blocked by:** 01 (Vision-Only 模型目录收口与 `CapabilityHub` 看屏接管), 02 (`HostApp` 窗口壳拆分与统一热键仲裁器), 04 (Swift Helper 原生看屏与桌面操控协议)

**Status:** done

**Scope & file ownership:**
- **Owned files**:
  - `src/screen/auto-context.ts`（新增：`AutoContextCoordinator`）
  - `src/screen/screen-capability.ts`（新增解耦后的单帧抓屏与纯内存临时图暂存接口 `captureFrameForSurface` / `stageEphemeralAutoFrame`）
  - `src/electron/main.ts`（`screenPort` 接入 `ScreenCaptureKit` 优先 + macOS <14 `desktopCapturer` 回退）
  - `src/electron/home-coordinator.ts`（发送前接入自动上下文装配）
  - `src/electron/voice-coordinator.ts`（按麦瞬间零像素记录目标窗口、停麦提交接入自动上下文装配）
  - `src/electron/ipc-actions.ts`（仅区分 `sendHomeMessage` / `sendTaskMessage` 来源窗口为 `companion` 还是 `main`，主窗绝不触发自动看屏）
  - `test/auto-context.test.ts`（新增）、`test/voice-coordinator.test.ts`、`test/electron-screen-e2e.test.ts`
- **Untouched areas (owned by parallel Ticket 06)**:
  - `src/desktop/desktop-mutex.ts`、`src/desktop/desktop-capability.ts`、`src/pi/pi-desktop.ts`
  - `src/renderer/companion/IslandDesktopControlBanner.tsx`、`IslandReservedSlots.tsx`
  - `src/renderer/settings/ScreenSettingsSection.tsx`（Ticket 07）

**Canonical contracts:**
```ts
// src/screen/auto-context.ts
export type AutoContextEntrySurface = 'island_text' | 'global_voice' | 'workbench';

export type CapturedTargetRef = {
  appName: string;
  bundleId: string | null;
  pid: number;
  windowId: number | null;
  windowTitle: string | null;
  capturedAt: number;
};

export type ResolvedAutoContext = {
  /** Wrapped in <untrusted_desktop_context>...</untrusted_desktop_context>, or null if nothing captured. */
  runtimeContextBlock: string | null;
  /** Non-null only when auto-capture produced an in-memory ephemeral image that must NOT be persisted. */
  ephemeralImage: PromptImage | null;
  skippedReason?: 'workbench_surface' | 'disabled' | 'explicit_image_override' | 'permission_not_granted' | 'no_external_target';
};

export interface AutoContextCoordinator {
  /** Called on Island summon or voice hotkey press: zero-pixel snapshot of last non-WALLA frontmost app. */
  noteSummonTarget(): Promise<CapturedTargetRef | null>;
  /** Clears cached target when summon is dismissed or cancelled without sending. */
  clearSummonTarget(): void;
  /** Called strictly at submit / voice release time. */
  resolveForSubmit(input: {
    surface: AutoContextEntrySurface;
    hasExplicitImages: boolean;
  }): Promise<ResolvedAutoContext>;
}
```
- `ScreenCapability` exposes `captureSingleFrame(target)` as an independent primitive decoupled from submit callbacks (reusable by future voice screen-annotation canvas).
- `Workbench` / `HomeCoordinator` projects `ResolvedAutoContext.ephemeralImage` strictly via the existing in-memory `ephemeralImages: true` path (never written as `screen-*.png`, never written as base64 in `session.jsonl`) and injects `runtimeContextBlock` into `agent_turn.runtimeContext` (never written into `session.jsonl` user message body).

## Acceptance Criteria

- [ ] `src/screen/auto-context.ts`：`noteSummonTarget()` 仅记录外部前台应用/窗口标识，**零次**调用 `captureScreen`；唤起后取消或直接关闭抽屉时调用 `clearSummonTarget()`，全程零截屏。
- [ ] `src/screen/auto-context.ts`：`resolveForSubmit({ surface: 'island_text' | 'global_voice', hasExplicitImages: false })` 在 `autoContextEnabled === true` 且具备录屏权限时，针对已记目标窗口执行一次单帧抓屏并返回 `ephemeralImage` 与 `<untrusted_desktop_context>` 文本块。
- [ ] `src/screen/auto-context.ts`：当 `surface === 'workbench'` 时返回 `skippedReason: 'workbench_surface'` 且零截屏；当 `hasExplicitImages === true`（手动贴图或未来语音画板图）时返回 `skippedReason: 'explicit_image_override'` 且零重复截屏；当 `autoContextEnabled === false` 时返回 `skippedReason: 'disabled'`。
- [ ] `src/screen/auto-context.ts`：当屏幕录制权限未授予（`denied` / `not-determined` / `restricted`）时，**零次**调用 `captureScreen` 与 `openPermissionSettings()`（零弹窗骚扰），但仍返回零权限 `NSWorkspace` 应用名构成的 `<untrusted_desktop_context>` 文本块与 `skippedReason: 'permission_not_granted'`。
- [ ] `src/screen/screen-capability.ts` 与 `src/electron/main.ts`：提供独立无闪烁 `captureSingleFrame()` 原语；macOS 14+ 优先经 `DesktopOsPort.captureScreen`（`ScreenCaptureKit` 纯内存返回）；Helper 返回不支持 `ScreenCaptureKit`（如 macOS <14）或离线时自动平滑回退到现有 Electron `desktopCapturer` 避让路径，手动看屏不回归。
- [ ] `src/electron/home-coordinator.ts`、`voice-coordinator.ts`、`ipc-actions.ts`：灵动岛文字提交与全局语音停麦自动装配并透传 `ephemeralImage` + `runtimeContextBlock`；落盘检查验证自动抓屏产生的磁盘 PNG 数为 `0`、任务目录 `session.jsonl` 中 base64 图像块数为 `0`、灵动岛无任何常驻「看屏中」提示。
- [ ] `test/auto-context.test.ts`、`test/voice-coordinator.test.ts`、`test/electron-screen-e2e.test.ts`：覆盖全部边界（误唤起零抓屏、主窗不自动抓屏、显式贴图覆盖、未授权静默降级、macOS <14 回退、纯内存零落盘、`<untrusted_desktop_context>` 包裹）。
- [ ] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `node --test test/auto-context.test.ts test/voice-coordinator.test.ts test/electron-screen-e2e.test.ts`

## Evidence

| AC | 证据 |
| --- | --- |
| AC1 唤起零抓屏 | `src/screen/auto-context.ts:74-101`：`noteSummonTarget()` 只调 `desktop.getFrontmostContext({ includeSelectedText:false })` 后写 `#target`，自身 `pid === selfPid` 时置空；`clearSummonTarget()` 仅清空引用。`test/auto-context.test.ts` 用例「唤起只记录前台应用身份，零像素」「WALLA 自己是前台时不记为目标」「未唤起目标时提交不抓屏，并说明原因」断言 `captureCalls === 0`；`test/voice-coordinator.test.ts`「Wave4-05…」记录热键唤起只触发 `['clear','note']`、零截图 |
| AC2 提交抓一帧 | `resolveForSubmit`（`src/screen/auto-context.ts:104-146`）在 `autoContextEnabled` 为真、无显式图、有目标、权限 `granted` 时调用一次 `deps.captureFrame({ excludePid: selfPid })`，返回 `ephemeralImage` 与 `wrapUntrustedDesktopContext({appName, windowTitle, selectedText})`。`test/auto-context.test.ts`「授权后提交抓一帧，文本块包裹为不可信上下文」断言抓屏 1 次、`ephemeralImage.mimeType === 'image/png'`、块内 `<untrusted_desktop_context>`/`应用：Safari`/`窗口：示例页面`；`test/electron-screen-e2e.test.ts`「Wave4-05 静默自动看屏…」走真实 `HostApp` + 真实 `ScreenCapability`：岛面（伴随窗）提交后 `desktopCaptureCalls() === 1` 且 provider 收到的 user 消息含 1 个 image 块 |
| AC3 三分支跳过 | 同文件 `:110-114`：`surface === 'workbench'` → `workbench_surface`；`!settings.autoContextEnabled` → `disabled`；`hasExplicitImages` → `explicit_image_override`，三者均在 `captureFrame` 之前 return。`test/auto-context.test.ts`「逐项跳过：主工作台 / 关闭开关 / 显式贴图」「提交装配：显式贴图优先不重复抓屏，无图时追加自动帧」逐项断言 `skippedReason` 与 `captureCalls === 0`；E2E 断言主窗（`tasks:send` 经 `senderIsMain === true`）提交后抓屏计数仍为 1（不新增） |
| AC4 未授权静默降级 | `resolveForSubmit` 在 `permission !== 'granted'` 时走 `textOnly()`：只返回应用名/窗口标题文本块与 `skippedReason: 'permission_not_granted'`，既无 `captureFrame` 也无 `openPermissionSettings`。`test/auto-context.test.ts`「屏幕录制未授权时零抓屏、零权限弹窗，仅降级为应用名文本」断言 `captureCalls === 0`、`openPermissionCalls === 0`、块内仅含 `应用：Safari`。另 `mapDesktopError(error).code === 'permission_denied'` 的抓屏异常同样降级为文本（`:138-145`），「抓屏失败不阻断提交，保留文本块」覆盖 |
| AC5 独立抓帧原语与回退 | `src/screen/screen-capability.ts:136` `captureSingleFrame({excludePid,maxLongEdge})` 为与提交回调无关的独立原语（未来语音画板可直接复用），`:167` `stageEphemeralAutoFrame(image)` 直接以 `auto: true` 暂存。`captureSingleFrame` 在端口抛 `DesktopPortError('unsupported_os')`（Helper 不支持 ScreenCaptureKit / macOS < 14）时回退既有 `port.captureCursorDisplay()`，见 `test/auto-context.test.ts`「无原生端口时（非 macOS）抓屏回退、目标取不到也不崩」「Helpers 不可用时 captureSingleFrame 回退到 Electron 屏幕捕获」（后者断言 `fallbackCalls === 1`）。**实现位置偏差（诚实声明）**：票据写 `src/electron/main.ts` 接入，实际组合根在 `src/electron/host-app.ts:466-480`（`const desktop = this.#os.desktop ?? (this.#helper ? new MacosHelperDesktopOsPort(this.#helper) : null)`），`main.ts` 未改；端口优先级与回退语义一致 |
| AC6 三处装配 + 零落盘 | `home-coordinator.ts` `sendHomeMessage`（`surface` 传入 `apply`）、`voice-coordinator.ts` 热键/停麦路径（`prepareHotkeyCapture` 记目标、`handleTranscript` 提交）、`ipc-actions.ts` `sendTaskMessage`/`sendHomeMessage`/`setCompanionSurface` 均接线；`workbench.ts` 以 `autoRuntimeContext` 并入 scheduler `runtimeContext`，图片经 `ephemeralImages: true` 通道。E2E 用例断言：`browser-tasks/<session>` 下 `screen-*` 文件数为 0、`session.jsonl` 不含 base64、`strictEqual(screenAttachments[0].ephemeral, true)`（见 `test/auto-context.test.ts`「自动帧强制 ephemeral：零落盘、会话附件不生成本地路径」）；`test/ui/*` 未新增任何常驻「看屏中」徽标 |
| AC7 测试覆盖 | `node --test test/auto-context.test.ts test/voice-coordinator.test.ts test/electron-screen-e2e.test.ts` → 18 tests / 18 pass / 0 fail（auto-context 12：唤起零像素、自身前台、未授权静默、显式覆盖、主窗跳过、关闭开关、抓屏失败降级、非 macOS 端口缺失、desktopCapturer 回退、ephemeral 零落盘、提交装配优先级、文本块长度与定界；voice-coordinator 4；electron-screen-e2e 2） |
| AC8 验证命令 | `npm run check` → exit 0（tsc ×2 + check:pi-sdk 1.6.0 + check:ui）；`GOALLEAD_FORCE_HELPER_BUILD=1 npm run build` → exit 0，`Built dist/native/walla-helper`（仅 3 条既有 deprecated warning） |
