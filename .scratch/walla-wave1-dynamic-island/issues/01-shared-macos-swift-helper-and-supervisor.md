# 01: 共用签名 macOS Swift Helper、NDJSON 协议与宿主监管底座

**What to build:** 落地 Wave 1–4 共用的轻量常驻 macOS Swift Helper 可执行程序及其跨平台构建/打包集成与纯 TypeScript 宿主 NDJSON 监管器。在 macOS 上通过原生 `NSScreen` 读取精确硬件刘海几何（`safeAreaInsets.top`、`auxiliaryTopLeftArea`、`auxiliaryTopRightArea`、AppKit→Electron 全局 DIP 坐标换算与屏幕拓扑变更推送）和穿透态下的全局文件拖拽唤醒信号（`leftMouseDragged` / `leftMouseUp` + `NSPasteboard(.drag)` 配合顶部唤醒带节流推送）；在异常崩溃、二进制缺失或非 macOS 平台上自动执行有界指数退避重启或平滑降级为无 Helper 状态，且不破坏既有应用构建与测试。

**Blocked by:** None (can start immediately)

**Status:** done

**Spec & references:** [spec.md](../spec.md) · [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md) · [GLOSSARY.md](../../../GLOSSARY.md) · [DESIGN.md](../../../DESIGN.md) · [CODING_STANDARDS.md](../../../CODING_STANDARDS.md)

## Scope & File Ownership

- **Create**:
  - `native/macos-helper/main.swift`（单一轻量常驻 Swift 源程序，零第三方 Swift 包依赖）
  - `scripts/build-macos-helper.mjs`（按需编译 `dist/native/walla-helper`；非 macOS 平台安全跳过）
  - `src/electron/macos-helper-contract.ts`（协议常量、Zod `.strict()` Schema、坐标与刘海几何纯函数）
  - `src/electron/macos-helper.ts`（纯 TS 监管器 `MacosHelperSupervisor` 与路径解析 `resolveMacosHelperBinaryPath`）
  - `test/macos-helper.test.ts`（坐标/协议/退避重启/降级/关闭单测 + `darwin` 下真二进制契约测试）
- **Modify**:
  - `package.json`（`build` 脚本在 `electron-vite build` 之外串行执行 `node scripts/build-macos-helper.mjs`）
  - `electron-builder.yml`（`extraResources` 增加 `{ from: 'dist/native', to: 'native' }`，保留可执行权限并继承 `mac.identity` 同签名身份）
- **Untouched**:
  - `src/electron/main.ts`、`src/electron/host-app.ts`、`src/electron/window-topology.ts`、`src/electron/ipc-*.ts`、`src/renderer/`、`src/core/`、`src/storage/`、`src/pi/`

## Canonical Contracts

### 1. 构建、打包与二进制路径解析

- 开发/构建产出的原生二进制路径：`dist/native/walla-helper`（权限 `0o755`）；打包后 `.app` 资源路径：`<resourcesPath>/native/walla-helper`。
- `scripts/build-macos-helper.mjs`：
  - 当 `process.platform !== 'darwin'` 时直接退出码 `0` 跳过编译；
  - 当 `process.platform === 'darwin'` 时使用系统 `swiftc -O -framework AppKit -framework CoreGraphics` 编译 `native/macos-helper/main.swift` 至 `dist/native/walla-helper` 并设 `0o755`；若目标文件存在且 `mtimeMs >= 源文件 mtimeMs` 且未设 `GOALLEAD_FORCE_HELPER_BUILD=1` 时跳过重编译。
- `src/electron/macos-helper.ts` 导出路径解析函数：
  ```ts
  export function resolveMacosHelperBinaryPath(input: {
    isPackaged: boolean;
    resourcesPath?: string;
    appPath: string;
  }): string;
  ```

### 2. NDJSON 协议与坐标换算契约（`src/electron/macos-helper-contract.ts`，零 `electron` 导入）

- `HELPER_PROTOCOL_VERSION = 1`
- `HELPER_MAX_LINE_BYTES = 256 * 1024`
- 能力与状态枚举：
  ```ts
  export const HELPER_CAPABILITIES = [
    'display_geometry',
    'drag_monitor',
    'screen_capture',   // reserved Wave 4
    'desktop_control',  // reserved Wave 4
    'native_speech',    // reserved Wave 2
  ] as const;
  export const helperCapabilitySchema = z.enum(HELPER_CAPABILITIES);
  export type HelperCapability = z.infer<typeof helperCapabilitySchema>;

  export const helperStatusSchema = z.enum(['ready', 'degraded', 'unsupported']);
  export type HelperStatus = z.infer<typeof helperStatusSchema>;
  ```
  Wave 1 原生 Helper 在 `ready` 事件中声明 `['display_geometry', 'drag_monitor']`。
- 几何与请求/响应严格 Schema（全部 `.strict()`）：
  ```ts
  export const helperRectSchema = z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().nonnegative(),
    height: z.number().finite().nonnegative(),
  }).strict();
  export type HelperRect = z.infer<typeof helperRectSchema>;

  export const helperDisplayMetricsSchema = z.object({
    displayId: z.number().int(),
    bounds: helperRectSchema,
    safeAreaTop: z.number().finite().nonnegative(),
    hasNotch: z.boolean(),
    notchRect: helperRectSchema.nullable(),
    auxiliaryTopLeft: helperRectSchema.nullable(),
    auxiliaryTopRight: helperRectSchema.nullable(),
  }).strict();
  export type HelperDisplayMetrics = z.infer<typeof helperDisplayMetricsSchema>;

  export const helperDragZoneSchema = z.object({
    displayId: z.number().int(),
    rect: helperRectSchema,
  }).strict();
  export type HelperDragZone = z.infer<typeof helperDragZoneSchema>;

  export const helperRequestSchema = z.discriminatedUnion('cmd', [
    z.object({ v: z.literal(1), id: z.string().min(1), cmd: z.literal('ping') }).strict(),
    z.object({ v: z.literal(1), id: z.string().min(1), cmd: z.literal('get_displays') }).strict(),
    z.object({
      v: z.literal(1),
      id: z.string().min(1),
      cmd: z.literal('set_drag_zones'),
      zones: z.array(helperDragZoneSchema).max(32),
    }).strict(),
    z.object({ v: z.literal(1), id: z.string().min(1), cmd: z.literal('shutdown') }).strict(),
  ]);
  export type HelperRequest = z.infer<typeof helperRequestSchema>;

  export const helperInboundMessageSchema = z.union([
    z.object({
      v: z.literal(1),
      kind: z.literal('event'),
      event: z.literal('ready'),
      capabilities: z.array(helperCapabilitySchema),
    }).strict(),
    z.object({
      v: z.literal(1),
      kind: z.literal('event'),
      event: z.literal('displays_changed'),
      displays: z.array(helperDisplayMetricsSchema),
    }).strict(),
    z.object({
      v: z.literal(1),
      kind: z.literal('event'),
      event: z.literal('drag_state'),
      active: z.boolean(),
      hasFiles: z.boolean(),
      displayId: z.number().int().nullable(),
      cursor: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
      inWakeZone: z.boolean(),
    }).strict(),
    z.object({
      v: z.literal(1),
      kind: z.literal('response'),
      id: z.string().min(1),
      ok: z.literal(true),
      data: z.unknown(),
    }).strict(),
    z.object({
      v: z.literal(1),
      kind: z.literal('response'),
      id: z.string().min(1),
      ok: z.literal(false),
      error: z.object({ code: z.string().min(1), message: z.string().min(1) }).strict(),
    }).strict(),
  ]);
  export type HelperInboundMessage = z.infer<typeof helperInboundMessageSchema>;
  ```
- 纯坐标与刘海推导辅助函数：
  - `convertAppKitRectToElectron(cocoaRect: HelperRect, primaryScreenHeight: number): HelperRect`：`y = primaryScreenHeight - (cocoaRect.y + cocoaRect.height)`，保证主屏、横向副屏及垂直/负坐标排布副屏与 Electron `Display.bounds` 对齐。
  - `deriveNotchGeometry(...)`：当且仅当 `safeAreaTop > 0 && auxiliaryTopLeft !== null && auxiliaryTopRight !== null && auxiliaryTopRight.x > auxiliaryTopLeft.x + auxiliaryTopLeft.width` 时，判定 `hasNotch = true` 且 `notchRect = { x: auxLeft.x + auxLeft.width, y: bounds.y, width: auxRight.x - (auxLeft.x + auxLeft.width), height: safeAreaTop }`；否则 `hasNotch = false`、`notchRect = null`。

### 3. 监管器接口（`src/electron/macos-helper.ts`，严禁运行时导入 `electron`）

- Narrow stdio 子进程接口 `MacosHelperChildProcess` 与配置 `MacosHelperSupervisorOptions`（可注入 `platform`、`binaryPath`、`exists`、`spawn`、`maxRestarts`、`baseBackoffMs`、`requestTimeoutMs`、`shutdownTimeoutMs`、事件回调 `onDisplaysChanged` / `onDragState` / `onStatusChanged` / `logger`）。
- 导出类 `MacosHelperSupervisor`，公开方法：
  - `start(): Promise<HelperStatus>`
  - `getStatus(): HelperStatus`
  - `getCapabilities(): HelperCapability[]`
  - `getDisplays(): Promise<HelperDisplayMetrics[]>`
  - `setDragZones(zones: HelperDragZone[]): Promise<void>`
  - `ping(): Promise<boolean>`
  - `shutdown(): Promise<void>`

## Acceptance Criteria

- [x] `npm run build` 在 macOS 上编译产出可执行文件 `dist/native/walla-helper`（权限 `0o755`），`native/macos-helper/main.swift` 无任何第三方 Swift 包依赖；`electron-builder.yml` 通过 `extraResources` 将 `dist/native` 映射至 `native` 并保留 `mac.identity` 签名配置；非 macOS 下 `scripts/build-macos-helper.mjs` 退出码 `0` 不阻断构建。
- [x] `convertAppKitRectToElectron` 与 `deriveNotchGeometry` 对主屏、横排副屏、负坐标垂直副屏均换算精确，且在模拟「自动隐藏菜单栏」（`workArea.y === bounds.y`）而 `safeAreaTop > 0` 时仍正确判定 `hasNotch = true` 并计算 `notchRect`。
- [x] `MacosHelperSupervisor` 对来自 `stdout` 的每行 NDJSON 执行 `HELPER_MAX_LINE_BYTES` 行长限制与 `helperInboundMessageSchema.strict()` 校验；超长行、非法 JSON、多余未知字段或未知事件均只记录警告并丢弃，不抛未捕获异常、不崩溃。
- [x] 当进程意外退出时监管器执行有界指数退避重启（默认最多 `maxRestarts = 3` 次），次数耗尽后切入 `'degraded'` 停止拉起并 reject 待决请求；二进制缺失时直接返回 `'degraded'`；`platform !== 'darwin'` 时直接返回 `'unsupported'` 且零子进程创建。
- [x] `shutdown()` 严格幂等：发送 `shutdown` 请求后等待有界窗口退出，超时强杀子进程并清理全部定时器、监听器与 pending 请求，重复或并发调用不报错且无僵尸进程残留。
- [x] 在 `darwin` 平台上，`test/macos-helper.test.ts` 的真实二进制契约测试直接启动 `dist/native/walla-helper`，通过真实 `stdin`/`stdout` 验证：`ready` 事件（`capabilities` 含 `'display_geometry'` 与 `'drag_monitor'`）、`ping`、 `get_displays`（至少 1 块屏幕、非负宽高、刘海几何自洽）、`set_drag_zones`、畸形输入返回 `ok: false` 而不中断后续 `ping`，以及 `shutdown` 后进程以退出码 `0` 优雅退出；非 `darwin` 平台该子用例清晰跳过且不影响降级/Mock 监管器单测。
- [x] `src/electron/macos-helper-contract.ts` 与 `src/electron/macos-helper.ts` 零运行时 `electron` 导入（`npm run check:ui` 护栏 #8 通过）。
- [x] Verification commands pass: `npm run check && npm run build && node --test test/macos-helper.test.ts && npm test`.

## Comments

- 2026-12-06：`npm run check` 通过；`npm run build` 产出 `dist/native/walla-helper`（`0755`）；`node --test test/macos-helper.test.ts` 10/10 通过；`npm test` 中 Vitest 191/191、Node 286/286 通过。本机 Command Line Tools 的 `swift/module.modulemap` 与 `swift/bridging.modulemap` 重复声明 `SwiftBridging`，构建验证使用了隔离的等价 Swift 工具链目录；仓库未提交任何环境补丁。
