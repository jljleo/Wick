# 07: macOS 打包权限合规、双主题视觉烟测与 Wave 2 验收收口

**What to build:** 补齐 macOS 麦克风与语音识别打包权限/entitlements、`sherpa-onnx` 原生库打包配置、双主题 `smoke:ui` 视觉与裁切断言、机械护栏与运行态诊断、以及核心架构文档与任务状态同步，跑通 Wave 2 全量自动化检查与打包烟测收口。

**Blocked by:** `05: 灵动岛 voice_listening 活态与全入口麦克风/播报打断交互`, `06: 设置页「语音交互」分组与「灵动岛与快捷键」语音热键联动`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files/dirs:** `electron-builder.yml`, `build/entitlements.mac.plist`, `scripts/ui-smoke.mjs`, `scripts/check-ui-guardrails.mjs`, `scripts/doctor.mjs`, `scripts/package-smoke.mjs`, `test/ui-guardrails.test.js`, `test/doctor.test.js`, `docs/architecture.md`, `PRODUCT.md`, `DESIGN.md`, `README.md`, `tasks/todo.md`, `docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md`
- **Untouched areas:** `src/electron/csp.mjs`, `src/storage/*`, `src/pi/*`, `data/pi/*`

**Canonical contracts:**
- `electron-builder.yml` preserves `mac.identity: null` by default for local ad-hoc `package:dir` smoke tests while declaring `hardenedRuntime: true`, `entitlements: build/entitlements.mac.plist`, `entitlementsInherit: build/entitlements.mac.plist`, `extendInfo` (`NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription`), and `asarUnpack` covering `node_modules/**/*.node`, `node_modules/**/*.dylib`, and `node_modules/sherpa-onnx-*/**`.
- `scripts/check-ui-guardrails.mjs` enforces:
  - Renderer cross-layer trust boundary includes `voice` (alongside `browser`, `screen`, `storage`, `pi`, `core`);
  - All non-preview settings sections (now including `'voice'`) are covered by `scripts/ui-smoke.mjs`;
  - Main-process build bundle (`dist/electron/main.mjs` & shared chunks) has zero runtime `sherpa-onnx-node` imports.

- [ ] 新增 `build/entitlements.mac.plist`（包含 `com.apple.security.device.audio-input`、`com.apple.security.cs.allow-jit`、`com.apple.security.cs.allow-unsigned-executable-memory`、`com.apple.security.cs.disable-library-validation`）并在 `electron-builder.yml` 中配置 `extendInfo`（`NSMicrophoneUsageDescription` / `NSSpeechRecognitionUsageDescription`）与 `sherpa-onnx` 原生依赖 `asarUnpack`；本地 `npm run package:dir && npm run package:smoke` 通过，确认打包产物内含可执行 `walla-helper`（支持 `native_speech` 握手）与 `Info.plist` 权限文案
- [ ] `scripts/ui-smoke.mjs` 新增双主题预设 `companion-voice-listening`（覆盖 `notch` 刘海避让、声波条、`↑`/`×` 按钮无视口裁切）与 `settings-voice`（覆盖新「语音交互」设置页无横向溢出与无裁切），并完成全量截图实际目检，零 console/page error
- [ ] `scripts/check-ui-guardrails.mjs` 与 `test/ui-guardrails.test.js` 纳入 `voice` 跨层信任边界与主进程零 `sherpa-onnx-node` 护栏；`scripts/doctor.mjs` 与 `test/doctor.test.js` 增补脱敏语音状态诊断（helper `native_speech`、已装模型清单与体积、权限摘要，零原始音频/凭证泄漏）
- [ ] 同步更新 [docs/architecture.md](../../docs/architecture.md)（补充 `src/voice/`、`voice-worker` 与 `data/voice-settings.json` 字段字典）、[PRODUCT.md](../../PRODUCT.md)、[DESIGN.md](../../DESIGN.md)、[README.md](../../README.md)、[ADR-0004](../../docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)（更新实施状态）与 [tasks/todo.md](../../tasks/todo.md)（记录 Wave 2 验证快照与未覆盖真机抽查项）
- [ ] Verification commands pass (run serially on macOS to avoid Electron focus contention):
  1. `npm run check`
  2. `npm run build`
  3. `npm test`
  4. `npm run smoke:ui -- --preset all --theme both --size 960x640`
  5. `npm run package:dir && npm run package:smoke`
  6. `git diff --check`
