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

- [ ] `src/renderer/settings/ScreenSettingsSection.tsx` 与 `SettingsView.tsx`（`S09-9`）：扁平无嵌套卡片展示 4 块（自动看屏总开关、手动看屏阅后即焚、桌面操控总开关、屏幕录制与辅助功能双权限状态 + 一键系统设置 + macOS 15 月度录屏提示）；`refresh()` 带递增请求序号与 `mounted` 卸载守卫，且 `saving === true` 时禁用「刷新状态」按钮防止陈旧探测覆盖最新保存；`960×640` 双主题零横向溢出。
- [ ] `src/electron/host-app.ts` 与 `scripts/ui-smoke.mjs`：双门控 `GOALLEAD_DESKTOP_SMOKE_MOCK=1` 驱动真实 Electron 截取双主题 `companion-desktop-control-{dark,light}.png`（断言急停条文案与急停按钮完整位于视口内、零裁切）、`companion-approval-{dark,light}.png`（断言统一审批卡「批准本次 / 拒绝」零裁切）与 `settings-screen-{dark,light}.png`（断言 4 块标题齐全且零横向溢出），全程零 console/page error。
- [ ] `scripts/desktop-smoke.mjs` 与 `package.json`：`npm run smoke:desktop` 拉起真实编译后的 `dist/native/walla-helper`，验证 `ready` 包含 `screen_capture` / `desktop_control`、权限探测、纯内存协议握手与干净退出（零临时截图文件残留）。
- [ ] `scripts/doctor.mjs` 与 `test/doctor.test.js`：`collectDoctorReport()` 输出脱敏 `desktop` 诊断段，不含密钥与原始图像字节。
- [ ] `scripts/check-ui-guardrails.mjs` 与 `test/ui-guardrails.test.js`：`CROSS_LAYER_DIR_RE` 纳入 `desktop`（拒绝 Renderer 运行时导入 `../../desktop/*`，放行 `import type`）；验证 `src/desktop/` 零 `electron` / 零 Pi SDK 导入；同步更新护栏测试锁最低用例数。
- [ ] `scripts/package-smoke.mjs`：断言打包后 `GoalLead.app` 内 `walla-helper` `ready.capabilities` 包含 `screen_capture` 与 `desktop_control`（macOS 14+），并保持原有双窗、`native_speech` 与 `sherpa-onnx-node` 校验全绿。
- [ ] `PRODUCT.md`、`DESIGN.md`、`docs/architecture.md`、`tasks/todo.md`、`docs/bugs.md`：诚实同步 Wave 4 已落地基线、Wave 5–7 待实施边界、新增 `src/desktop/` 分层与 `data/screen-settings.json` v2 字典，核销 `docs/bugs.md` 中 `S02-14`、`S05-12`、`S05-15`、`S09-9`，并如实记录仍需真机人工验收的 6 个高频场景清单。
- [ ] 红线核验：`src/electron/csp.mjs` 0 改动、SQLite `SCHEMA_VERSION = 8`、`identity: null`、`data/pi/*` 与 `usage_records` 完整保留、`git diff --check` 干净。
- [ ] Full macOS serial verification passes:
  - `npm run check`
  - `GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`
  - `npm run check:ui`
  - `npm test`
  - `npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave4-smoke`
  - `npm run smoke:voice`
  - `npm run smoke:desktop`
  - `npm run package:dir && npm run package:smoke`
  - `git diff --check`
