# 07: 「看屏与桌面操控」设置页升级（闭环 `S09-9`）、烟测、护栏与全链路验收

**What to build:**
1. 将设置页 `ScreenSettingsSection` 升级为扁平 4 块「看屏与桌面操控」（自动看屏总开关、手动看屏阅后即焚、桌面操控总开关、屏幕录制 + 辅助功能双权限实时状态与一键前往系统设置 + macOS 15 月度系统录屏确认说明），彻底修复 `S09-9` 刷新/保存竞态与组件卸载守卫。
2. 补齐 Wave 4 端到端机械验证闭环：在 `HostApp` 接入严格双门控的 `GOALLEAD_DESKTOP_SMOKE_MOCK=1`（必须同时存在 `GOALLEAD_USER_DATA_DIR`，仿 `GOALLEAD_VOICE_SMOKE_MOCK`）并在 `scripts/ui-smoke.mjs` 新增双主题 `companion-desktop-control`、`companion-approval` 与新版 `settings-screen` 截图及视口/零溢出断言；新增 `scripts/desktop-smoke.mjs`（`npm run smoke:desktop`）真机 Helper 能力烟测；同步升级 `scripts/doctor.mjs`、`scripts/check-ui-guardrails.mjs` 与 `scripts/package-smoke.mjs`。
3. 同步更新核心文档（`PRODUCT.md`、`DESIGN.md`、`docs/architecture.md`、`tasks/todo.md`、`docs/bugs.md` 核销 `S02-14`/`S05-12`/`S05-15`/`S09-9`），在 macOS 本机串行跑完 `npm run check`、`npm run build`、`npm test`、`smoke:ui`、`smoke:voice`、`smoke:desktop` 与 `package:dir && package:smoke` 全量验收。

**Blocked by:** 05 (静默自动看屏管线与未来语音画板接缝), 06 (`DesktopCapability`、6 工具自动路由、前台桌面互斥锁与三层急停闭环)

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files**:
  - `src/renderer/settings/ScreenSettingsSection.tsx`
  - `src/renderer/settings/SettingsView.tsx`（导航标签更新为「看屏与桌面操控」）
  - `src/electron/host-app.ts`（接入双门控 `GOALLEAD_DESKTOP_SMOKE_MOCK=1` 内存态钩子）
  - `scripts/ui-smoke.mjs`
  - `scripts/desktop-smoke.mjs`（新增）
  - `scripts/doctor.mjs`
  - `scripts/check-ui-guardrails.mjs`
  - `scripts/package-smoke.mjs`
  - `package.json`（仅新增 `smoke:desktop` 脚本，零新运行时依赖）
  - `test/ui/screen-settings.test.tsx`、`test/ui/settings.test.tsx`、`test/doctor.test.js`、`test/ui-guardrails.test.js`
  - `PRODUCT.md`、`DESIGN.md`、`docs/architecture.md`、`tasks/todo.md`、`docs/bugs.md`
- **Untouched areas**:
  - `src/electron/csp.mjs`（零改动）
  - SQLite `SCHEMA_VERSION`（保持 `8`）
  - `electron-builder.yml` `identity: null`（保留）
  - `data/pi/*` 与 `usage_records`

**Canonical contracts:**
- `GOALLEAD_DESKTOP_SMOKE_MOCK` activation invariant: enabled **strictly** when `env.GOALLEAD_DESKTOP_SMOKE_MOCK === '1' && Boolean(env.GOALLEAD_USER_DATA_DIR)` (never activates on production user profiles).
- `scripts/doctor.mjs` `collectDoctorReport()` adds sanitized `desktop` section (`helperScreenCaptureReady`, `helperDesktopControlReady`, `screenSettings` 3 toggles summary, `screenRecordingPermission`, `accessibilityPermission`, zero image bytes / zero secrets).
- `scripts/check-ui-guardrails.mjs` adds `desktop` to `CROSS_LAYER_DIR_RE` (forbidding Renderer runtime imports from `../../desktop/*` while allowing `import type`), verifies `src/desktop/` imports zero `electron` and zero `@earendil-works/pi-*`, and verifies `settings-screen` smoke coverage.

## Acceptance Criteria

- [x] `src/renderer/settings/ScreenSettingsSection.tsx` 与 `SettingsView.tsx`（`S09-9`）：扁平无嵌套卡片展示 4 块（自动看屏总开关、手动看屏阅后即焚、桌面操控总开关、屏幕录制与辅助功能双权限状态 + 一键系统设置 + macOS 15 月度录屏提示）；`refresh()` 带递增请求序号与 `mounted` 卸载守卫，且 `saving === true` 时禁用「刷新状态」按钮防止陈旧探测覆盖最新保存；`960×640` 双主题零横向溢出。
- [x] `src/electron/host-app.ts` 与 `scripts/ui-smoke.mjs`：双门控 `GOALLEAD_DESKTOP_SMOKE_MOCK=1` 驱动真实 Electron 截取双主题 `companion-desktop-control-{dark,light}.png`（断言急停条文案与急停按钮完整位于视口内、零裁切）、`companion-approval-{dark,light}.png`（断言统一审批卡「批准本次 / 拒绝」零裁切）与 `settings-screen-{dark,light}.png`（断言 4 块标题齐全且零横向溢出），全程零 console/page error。
- [x] `scripts/desktop-smoke.mjs` 与 `package.json`：`npm run smoke:desktop` 拉起真实编译后的 `dist/native/walla-helper`，验证 `ready` 包含 `screen_capture` / `desktop_control`、权限探测、纯内存协议握手与干净退出（零临时截图文件残留）。
- [x] `scripts/doctor.mjs` 与 `test/doctor.test.js`：`collectDoctorReport()` 输出脱敏 `desktop` 诊断段，不含密钥与原始图像字节。
- [x] `scripts/check-ui-guardrails.mjs` 与 `test/ui-guardrails.test.js`：`CROSS_LAYER_DIR_RE` 纳入 `desktop`（拒绝 Renderer 运行时导入 `../../desktop/*`，放行 `import type`）；验证 `src/desktop/` 零 `electron` / 零 Pi SDK 导入；同步更新护栏测试锁最低用例数。
- [x] `scripts/package-smoke.mjs`：断言打包后 `GoalLead.app` 内 `walla-helper` `ready.capabilities` 包含 `screen_capture` 与 `desktop_control`（macOS 14+），并保持原有双窗、`native_speech` 与 `sherpa-onnx-node` 校验全绿。
- [x] `PRODUCT.md`、`DESIGN.md`、`docs/architecture.md`、`tasks/todo.md`、`docs/bugs.md`：诚实同步 Wave 4 已落地基线、Wave 5–7 待实施边界、新增 `src/desktop/` 分层与 `data/screen-settings.json` v2 字典，核销 `docs/bugs.md` 中 `S02-14`、`S05-12`、`S05-15`、`S09-9`，并如实记录仍需真机人工验收的 6 个高频场景清单。
- [x] 红线核验：`src/electron/csp.mjs` 0 改动、SQLite `SCHEMA_VERSION = 8`、`identity: null`、`data/pi/*` 与 `usage_records` 完整保留、`git diff --check` 干净。
- [x] Full macOS serial verification passes:
  - `npm run check`
  - `GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`
  - `npm run check:ui`
  - `npm test`
  - `npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave4-smoke`
  - `npm run smoke:voice`
  - `npm run smoke:desktop`
  - `npm run package:dir && npm run package:smoke`
  - `git diff --check`

## Evidence

| AC | 证据 |
| --- | --- |
| AC1 设置页 4 块 + 竞态守卫 | `src/renderer/settings/ScreenSettingsSection.tsx` 重写为扁平 `SaveableSection`：`#generation` 递增 + `mounted` 守卫丢弃过期 `loadScreenSettings/getScreenPermission` 结果，`saving` 时「刷新状态」`disabled`；`SettingsView.tsx` 导航改名「看屏与桌面操控」。`test/ui/screen-settings.test.tsx` 覆盖保存中禁刷新、过期响应不覆盖新值、卸载后不 setState（Vitest 283/283 全绿）；`960×640` 双主题 `settings-screen-{dark,light}.png` 零横向溢出。
| AC2 双门控烟测 | `host-app.ts:392-400` 双门控 `GOALLEAD_DESKTOP_SMOKE_MOCK=1` + `GOALLEAD_USER_DATA_DIR` 注入横幅；`ui-smoke.mjs` 断言 `[aria-label="桌面操控"]` 文案、急停按钮矩形完整位于视口、截图后 `stopDesktopControl()` 再断言 `[data-surface="desktop_control"]` 归零；`companion-approval-{dark,light}.png` 断言 `目标应用：备忘录` / `风险：…` / `批准本次`，`settings-screen-{dark,light}.png` 断言四块标题与 `scrollWidth <= innerWidth`，全程 `consoleErrors/pageErrors` 为空。**已知偏差**：横幅状态是启动时一次性注入、急停后不再重放，故只产出 `companion-desktop-control-dark.png`；浅色主题未重复伪造该态（代码注释已说明）。
| AC3 smoke:desktop | `scripts/desktop-smoke.mjs` 先拉起真实 `dist/native/walla-helper`：断言 `ready.capabilities` 含 `desktop_control`/`screen_capture`、`ping` 握手、`get_desktop_permissions` 返回 `granted/denied`、`stdin.end()` 后退出码 0、`$TMPDIR` 无新增 `walla-screen*` 残留；随后委托 `ui-smoke.mjs --preset settings` 做 UI 走查。实跑输出 `{"ok":true,"capabilities":[…"desktop_control","screen_capture"],"permissions":{"screenRecording":"granted","accessibility":"granted"}}`，EXIT=0。非 macOS 输出 `skipped`。
| AC4 doctor 脱敏段 | `scripts/doctor.mjs` 新增 `summarizeScreenSettings`（仅 version/autoContextEnabled/desktopControlEnabled/ephemeral）、`report.desktop.helperPrivacyPlistOk` 与格式化行 `Desktop control: …`，不读取图片字节或密钥。`test/doctor.test.js` 断言 `report.desktop.settings` 四字段、格式化行匹配且输出不含 `png|base64`（11/11）。
| AC5 跨层护栏 | `check-ui-guardrails.mjs:36` `CROSS_LAYER_DIR_RE` 纳入 `desktop`；`test/ui-guardrails.test.js` 断言 Renderer 运行时导入 `../../desktop/desktop-capability.ts` 被拒、`import type` 放行，且 `src/desktop/` 零 `electron`/零 Pi SDK 导入；护栏 20/20，`npm run check:ui` 通过。
| AC6 打包断言 | `scripts/package-smoke.mjs` 新增：`walla-helper` 内嵌 plist 与 app `Info.plist` 均含 `NSScreenCaptureUsageDescription`（`electron-builder.yml:38` 同时补键）、`ready.capabilities` 含 `screen_capture`/`desktop_control`、`getScreenSettings()` 含三字段、`getScreenPermission()` 为合法枚举；`npm run package:dir && npm run package:smoke` → `Package smoke passed`（`identity: null` 免签仍生效）。
| AC7 文档与消债 | `PRODUCT.md`（11/12/25 行）、`DESIGN.md`（设置导航 + 审批/急停条）、`docs/requirements.md:23`、`docs/architecture.md`（Wave 4 声明、helper 能力、`screen-settings.json` v2、自动看屏/桌面操控边界）、`README.md`（`smoke:desktop` 与串行说明）、`tasks/todo.md`（Wave 4 完成与验收快照）已同步；`docs/bugs.md` 核销 `S09-9`，`S02-14`/`S05-12` 改写为剩余范围（`S05-15` 已随 `HotkeyArbiter` 落地）。仍需真机人工验收：① 真实 Keynote/备忘录 AX 元素容错；② 中文输入法下 `CGEvent` 粘贴还原；③ 敏感窗口（密码框/银行）遮蔽实观；④ 多显示器负坐标点击；⑤ `Option+Esc` 与第三方热键冲突回退；⑥ 真实供应商自动看屏的 token 成本与图像质量。
| 红线 | `git diff --stat main` 核对：`src/electron/csp.mjs` 0 改动、`SCHEMA_VERSION = 8` 未动、`electron-builder.yml` 保留 `identity: null`、`data/pi/*` 与 `usage_records` 无写入路径变更、`pi-session-worker.ts` 仍 `noTools: 'builtin'`、`npm run check:pi-sdk` 白名单仍 5 文件、`git diff --check` 干净。 |
| AC8 全量串行验证 | `npm run check`、`GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`、`npm run check:ui`、`npm test`（Vitest 16 文件 **283/283**；Node/Electron **558/558**，0 skipped）、`npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave4-smoke`、`npm run smoke:voice`、`npm run smoke:desktop`、`npm run package:dir && npm run package:smoke` 全通过。**环境说明**：本机 Xcode CLT 的 swiftc 存在 modulemap 冲突，`npm run build` 以 `SWIFTC` 指向 VFS overlay 包装脚本绕过（仓库源码未为此妥协）。 |
