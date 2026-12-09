# 09: Track 4 — 权限三分、打包、诊断、护栏、CI 与全量验真

**What to build:** 落地 macOS 三分最小权限 `entitlements`（`build/entitlements.mac.plist` 去 `allow-unsigned-executable-memory`、新建 `build/entitlements.mac.inherit.plist` 仅含 `allow-jit` + `disable-library-validation`、新建 `build/entitlements.helper.plist` 仅含 `device.audio-input`，并接入 `scripts/mac-sign.mjs` 与 `electron-builder.yml` 同时保持 `identity: null`）；剔除 `app.asar` 中重复的 `dist/native/` 与 `.DS_Store`；修复 `doctor.mjs` 遵循 `GoalLead → WALLA` 路径与传参 `platform`；强化 `package-smoke.mjs`（多架构路径、控制台监听、`helperStatus === 'ready'`、`helperSpeechAvailable === true` 与打包产物内实测 `sherpa-onnx-node` 加载）；强化 `voice-e2e.mjs`（`dist/` 新鲜度检查、S11/S13 失败进程清理、S13 实测加载 `sherpa-onnx-node`、S8 错误态断言）；修补 `check-ui-guardrails.mjs` / `check-pi-sdk.mjs` 正则与 plist 静态校验；补齐 `ui-smoke.mjs` `finally` 关停、IPC stub 还原与全部 7 个设置标签溢出校验；补全 `.github/workflows/ci.yml` `macos-latest` 验证链，完成全量串行验真、文档同步与最终核销。

**Blocked by:** 08

**Status:** done

**Item IDs covered:** `S10-1`, `S10-2`, `S10-3`, `S10-4`, `S10-5`, `S10-6`, `S10-9`, `S10-10`

**Scope & file ownership:**
- **Owned files/dirs:** `build/entitlements.mac.plist`, `build/entitlements.mac.inherit.plist` (新增), `build/entitlements.helper.plist` (新增), `scripts/mac-sign.mjs` (新增), `electron-builder.yml`, `scripts/doctor.mjs`, `scripts/package-smoke.mjs`, `scripts/voice-e2e.mjs`, `scripts/ui-smoke.mjs`, `scripts/check-ui-guardrails.mjs`, `scripts/check-pi-sdk.mjs`, `.github/workflows/ci.yml`, `test/doctor.test.js`, `test/ui-guardrails.test.js`, `test/pi-sdk-check.test.js`, `docs/architecture.md`, `docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md`, `docs/bugs.md`, `tasks/todo.md`
- **Untouched areas:** `S10-7` (`package.json` 依赖清理，P2-C)、`S10-8` (`oauth-page.mjs`，P2-C)、`S10-11` (`tsconfig.json` `scripts/`，P2-C)、`S10-12` (Wave 7 通用架构与改名)；保持 `electron-builder.yml` `identity: null` 与 `src/electron/csp.mjs` 零改动

**Canonical contracts:**

```xml
<!-- build/entitlements.mac.plist (主应用): -->
<!-- 保留 com.apple.security.device.audio-input, allow-jit, disable-library-validation -->
<!-- 严禁 allow-unsigned-executable-memory -->

<!-- build/entitlements.mac.inherit.plist (Electron 子进程继承): -->
<!-- 仅允许 com.apple.security.cs.allow-jit, com.apple.security.cs.disable-library-validation -->
<!-- 严禁 device.audio-input 与 allow-unsigned-executable-memory -->

<!-- build/entitlements.helper.plist (Contents/Resources/native/walla-helper): -->
<!-- 仅包含 com.apple.security.device.audio-input -->
```

**Acceptance criteria:**
- `S10-1`：`scripts/doctor.mjs` 与 `src/electron/profile-paths.ts` 一致优先 `WALLA`（仅在存在旧 `GoalLead` 且无 `WALLA` 时读取 `GoalLead`），并向 `resolveUserDataDir` 传 `platform`；`test/doctor.test.js` 覆盖验证通过。
- `S10-2` & `S10-6`：三分 plist 严格符合权限最小化；`scripts/mac-sign.mjs` 提供纯函数 `wrapOptionsForFile` 与签名钩子且有单元测试覆盖三种目标路径；`electron-builder.yml` 配置 `entitlementsInherit`、`sign` 与 `!dist/native/**` / `!**/.DS_Store` 且保留 `identity: null`。
- `S10-3`：`package-smoke.mjs` 按 `process.arch` 解析应用目录、监听双窗控制台错误、断言 `companionState.helperStatus === 'ready'` 与 `voice.helperSpeechAvailable === true`、校验 `app.asar` 不含重复 `dist/native/walla-helper`、并在打包 `.app` 内实际驱动加载 `sherpa-onnx-node` 成功。
- `S10-4`：`voice-e2e.mjs` 校验 `dist/` 与 `walla-helper` 新鲜度、`try/finally` 保证 S11/S13 进程清理、S13 绕过 `model_missing` 实测 `sherpa-onnx-node` 原生加载、S8 断言可见错误状态。
- `S10-5`, `S10-9`, `S10-10`：`ci.yml` `macos-latest` 补全 `check`、`build`、`check:ui`、`macos-helper`/`voice-worker`/`companion-window` 测试与 `package:dir && package:smoke`；`check-ui-guardrails.mjs` 与 `check-pi-sdk.mjs` 修复正则/预处理/变体全等校验并新增三分 plist 静态门禁；`ui-smoke.mjs` `finally` 关闭 Electron、还原 `tasks:send` stub 并校验全部 7 个设置页 `.settings-content` 零横向溢出。
- 文档同步：`docs/architecture.md`、`docs/adr/0004`、`docs/bugs.md` 与 `tasks/todo.md` 真实准确更新，核销全部 4 轨 99 项修复。

**Verification commands (serial full gate):**
1. `npm run check`
2. `SWIFTC=/private/tmp/walla-tc/bin/swiftc GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`
3. `npm run check:ui`
4. `npm test`
5. `npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-pre-wave3-final-smoke` (+ 子 Agent 全分辨率目检)
6. `npm run smoke:voice`
7. `npm run package:dir && npm run package:smoke`
8. `git diff --check` + 核对红线（`csp.mjs` 0 改动、`SCHEMA_VERSION = 8`、`identity: null`）
