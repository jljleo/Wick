# 03: 拆分双 Pi Worker 入口并收口 SkillRegistry

**What to build:** 将混跑控制面诊断认证与常驻会话的单一 `pi-worker.ts` 拆分为两个显式独立 Worker 入口，消除 `agent_*` 字符串前缀协议嗅探与 4 行 `pi-network.ts` 包装；同时将静态技能目录与技能加载工具合并为单一 `SkillRegistry` `module`，让模型失败测试回归 Worker `seam`。

**Blocked by:** 01: 存储用量去重与版本化迁移 seam

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/pi/pi-control-worker.ts` (new), `src/pi/pi-session-worker.ts` (new), `src/pi/pi-worker.ts` (delete), `src/pi/resident-worker.ts`, `src/pi/pi-network.ts` (delete), `src/pi/pi-host.ts`, `src/pi/resident-process.ts`, `src/pi/agent-skills.ts`, `src/pi/agent-skill-catalog.ts` (delete/merge into `agent-skills.ts`), `electron.vite.config.ts`, `scripts/check-pi-sdk.mjs`, `docs/architecture.md`（仅同步 `ALLOWED_PI_IMPORT_FILES` 提及的适配器列表）, `test/pi-network.test.ts` (delete), `test/model-failure.test.ts`, `test/pi-host.test.ts`, `test/pi-worker-runtime.test.js`, `test/agent-skills.test.ts`
- Untouched: `src/core/workbench.ts`、`src/electron/main.ts`、`src/renderer/`、`src/browser/`、`src/storage/`

**Canonical contracts:**
- Build entries (`electron.vite.config.ts`): `main` 输出 `dist/electron/main.mjs`、`pi-control-worker.mjs`、`pi-session-worker.mjs`；`PiHost` 启动 `pi-control-worker`，`ResidentProcess` 启动 `pi-session-worker`。
- 协议边界：
  - `pi-control-worker` 仅校验 `piWorkerInputSchema`，输出 `PiWorkerOutput`，收到非控制面消息直接回错 `kind: 'error'` 并退出；
  - `pi-session-worker` 仅校验 `residentInputSchema`，输出 `ResidentOutput`，不再存在 `kind.startsWith('agent_')` 字符串嗅探；
  - 两个入口内联 Chromium `net.fetch` 代理安装（通过 `installPiFetch` 风格内联 3 行或轻量共享声明，删除 `src/pi/pi-network.ts`）。
- `SkillRegistry`（`src/pi/agent-skills.ts`）：同时导出只读元信息查询（`SKILL_CATALOG` / `listSkillSummaries()`，不把 `@earendil-works/pi-*` 泄漏给调用方吗？注意：`check:pi-sdk` 禁止在 `ALLOWED_PI_IMPORT_FILES` 之外直接导入 `@earendil-works/pi-*`——若 `workspace-contract.ts` 或主进程只读取纯元信息，须避免让主进程经 `agent-skills.ts` 拉入 Pi SDK 运行时，或者保持纯元信息与 `createSkillTool` 在 `SkillRegistry` 内部严格隔离副作用，确保 Electron 主进程运行 `check:pi-sdk` 及打包后不加载 Pi SDK）。
- `scripts/check-pi-sdk.mjs`：`ALLOWED_PI_IMPORT_FILES` 同步移除已删文件并保留/更新合法适配文件清单；若 `agent-skills.ts` 仍在白名单内，确保无任何主进程代码因导入纯技能目录而触发不必要的 Pi SDK 模块执行。

- [ ] `src/pi/pi-worker.ts`、`src/pi/pi-network.ts`、`src/pi/agent-skill-catalog.ts` 与 `test/pi-network.test.ts` 已删除，无残留引用。
- [ ] `npm run build` 产出的 `dist/electron/` 包含 `pi-control-worker.mjs` 与 `pi-session-worker.mjs`；`npm run check:pi-sdk` 通过。
- [ ] `test/pi-worker-runtime.test.js` 覆盖控制面与会话两个独立入口的打包产物与异常输入处理；`test/model-failure.test.ts` 通过 `residentWorker` / `pi-session-worker` seam 验证错误分类（认证/额度/网络/中止），不再直接导入内部 helper `failureForTurnError`。
- [ ] Verification commands pass: `npm run check && npm run build && npm test`
