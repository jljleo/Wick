# 07: Wave 3 护栏更新、双主题真机烟测、全量串行验证与文档核销

**What to build:** 收口 Wave 3 的机械护栏、双主题真实 Electron 烟测断言与全量串行回归验证（含打包烟测与语音 E2E），并诚实同步更新核心文档与缺陷/进度台账（核销 Wave 3 已完成前置门禁与 `S08-6`，区分自动化已覆盖项与真机人工抽查项）。

**Blocked by:** 06

**Status:** done

**Scope & file ownership:**
- Owned files:
  - `scripts/check-ui-guardrails.mjs`
  - `test/ui-guardrails.test.js`
  - `scripts/ui-smoke.mjs`
  - `docs/architecture.md`
  - `PRODUCT.md`
  - `DESIGN.md`
  - `docs/bugs.md`
  - `tasks/todo.md`
- Untouched areas: 不新增核心文档外的长期 Markdown 文档；不修改 `src/electron/csp.mjs`、`package.json` 依赖或 SQLite `SCHEMA_VERSION = 8`。

**Canonical contracts:**
- 保持 `scripts/check-ui-guardrails.mjs` 既有 23 条护栏不降级、不删减任何核心护栏测试断言。
- 串行执行所有启动真实 Electron 窗口的测试与烟测（macOS 下不可并行跑 `npm test` 与 `smoke:ui`）。

## Acceptance criteria

- [x] `scripts/check-ui-guardrails.mjs` 与 `test/ui-guardrails.test.js` 补齐 Wave 3 信任边界静态检查：
  - 将 `web` 目录纳入 Renderer 跨层导入禁止名单（`CROSS_LAYER_DIR_RE`，仅放行 `import type`）；
  - 校验生产代码提示词不再引入已废弃的 `Browser Agent` 身份硬编码（仅允许存储层向后兼容读取常量）；
  - 更新核心护栏套件最低用例数锁，零放宽既有规则。
- [x] `scripts/ui-smoke.mjs` 更新并新增真实 Electron 双主题（dark + light，`960x640`）机械断言：
  - 顶栏不存在旧版浏览器连接数胶囊，四处 Composer 不存在手动网页标签选择器；
  - `Home` 与灵动岛「对话」页正确渲染持久化 `Home ↔ Task` 状态卡（含 `queued`「排队中」态与「改为新任务」按钮），零裁切、零横向溢出、零 `console.error` / `pageerror`；
  - 实际目检生成的关键双主题联系表/截图确认视觉无遮挡或偏移。
- [x] `docs/architecture.md` 同步反映 Wave 3 已落地现实：`WebFetchCapability`、Chrome 扩展 `tabGroups` / `createdTabIds` 后台清理边界、`Home` 独立领域投影与双通道 FIFO 队列、`HomeCoordinator` / `VoiceCoordinator` 拆分、最新 `IPC_MANIFEST` 通道数，以及 SQLite 仍为 v8 与 `csp.mjs` 零改动。
- [x] `PRODUCT.md` 与 `DESIGN.md` 同步 Wave 3 已运行基线（移除旧版顶栏浏览器胶囊与手动选 Tab 过时表述，保持未实现的 Wave 4–7 明确标注为待实施）。
- [x] `docs/bugs.md` 核销已完成项：`S08-6` 从未关闭债务池移除；更新 `S05-12` 备注（第一阶段语音/`Home` 拆分已完成，仅保留第二阶段窗口/权限拆分挂靠 Wave 4）。
- [x] `tasks/todo.md` 标记 Wave 3 为 `[已完成]`，如实记录全部串行验证快照与自动化未覆盖的人工真机抽查项（如真实 Chrome 扩展加载 `tabGroups` 视觉观感、真实登录墙站点的 `web_fetch` → 扩展升级联调、真实供应商多轮对话 `cacheRead` 命中率实测）。
- [x] 红线复核：`git diff` 确认 `src/electron/csp.mjs` 0 改动、`SCHEMA_VERSION = 8`、`identity: null`、`data/pi/*` 与 `usage_records` 零破坏。
- [x] Verification commands pass (串行执行):
  1. `npm run check`
  2. `npm run build`（本机若遇 `swiftc` modulemap 冲突按 `README.md` 传 `SWIFTC`）
  3. `npm run check:ui`
  4. `npm test`
  5. `npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave3-smoke`
  6. `npm run smoke:voice`
  7. `npm run package:dir && npm run package:smoke`
  8. `git diff --check`

> 完票前在文末追加 `Owned file / Verification command → evidence` 证据表，完成后准备运行 `/code-review`。

## Evidence

| Owned file / verification | Evidence |
| --- | --- |
| `scripts/check-ui-guardrails.mjs` | `CROSS_LAYER_DIR_RE` 纳入 `web`；新增生产代码 `Browser Agent` 硬编码检查（24 条护栏，原 23 条不降级）；`node scripts/check-ui-guardrails.mjs` ✅ |
| `test/ui-guardrails.test.js` | 新增跨层导入与硬编码反例测试；最低用例锁 17 → 18；`node --test test/ui-guardrails.test.js` ✅ 18/18 |
| `scripts/ui-smoke.mjs` | 顶栏无浏览器计数胶囊、主窗/伴侣无 `附加网页`/`网页标签`/`选择任务目的地`；Home 渲染持久化 `[data-dispatch-id]` 状态卡与「改为新任务」；双主题 960×640 零横向溢出、零 console/page error；本地 64 张截图，关键页已目检 |
| `docs/architecture.md` | 更新 Wave 3 落地：Home/Task 双通道、WebFetch、tabGroups/createdTabIds、HomeCoordinator/VoiceCoordinator、IPC 73、SQLite v8、csp 未改 |
| `PRODUCT.md` / `DESIGN.md` | 同步 Wave 1–3 已运行基线，移除浏览器胶囊/手动选 Tab 过时表述，Wave 4–7 保持待实施 |
| `docs/bugs.md` | 核销 `S08-6`；`S05-12` 仅保留 Wave 4 窗口/权限拆分 |
| `tasks/todo.md` | Wave 3 标记已完成并追加本次串行验证快照与人工抽查项 |
| `npm run check` | ✅（tsc + 脚本 tsc + `check:pi-sdk` 1.6.0 + `check:ui`） |
| `npm run build` | ✅（`SWIFTC=/private/tmp/walla-tc/bin/swiftc GOALLEAD_FORCE_HELPER_BUILD=1`） |
| `npm run check:ui` | ✅ |
| `npm test` | ✅ UI **272/272**（16 文件，新增 `home-task-ref-card.test.tsx` 覆盖 queued「排队中」/取消/改派）；Node/Electron **494/494**，0 skipped |
| `npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave3-smoke` | ✅ 双主题全预设 64 张截图，零 console/page error；Home 状态卡与灵动岛双翼已目检 |
| `npm run smoke:voice` | ✅ 14/14 |
| `npm run package:dir && npm run package:smoke` | ✅ `GoalLead.app` 打包烟测通过 |
| `git diff --check` | ✅ |
| 红线复核 | `git diff main...HEAD -- src/electron/csp.mjs` 0 行；`SCHEMA_VERSION = 8`；`identity: null`；`data/pi/*` 与 `usage_records` 未改 |
| 未覆盖真机项 | 真实 Chrome 加载扩展后的 `tabGroups` 视觉观感、真实登录墙站点 `web_fetch` → 扩展升级联调、真实供应商多轮 `cacheRead` 命中率仍需人工抽查 |
