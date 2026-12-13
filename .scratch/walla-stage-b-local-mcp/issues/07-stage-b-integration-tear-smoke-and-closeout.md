# 07: 阶段 B 跨能力联调、TEAR 并发验证、双主题 Electron 烟测与文档收口

**What to build:** 将票 `01`–`06` 的本地文件沙箱、受控命令、动态 `Skill` 与共享懒加载 `MCP Server` 收拢为统一的端到端体验与强验证基线：完成「命令、技能与 MCP」整页视觉与边界态统一、补齐跨能力联调集成测试与 TEAR 并发不变量测试、扩展机械契约与隔离护栏、在 macOS 真机串行跑通深浅双主题 Electron 视觉烟测，并同步更新项目核心文档。

**Blocked by:**
- `03: Folder Grant 写授权、覆写前快照恢复、废纸篓审批与「本地文件与授权」设置页`
- `04: 三档受控命令、macOS Seatbelt 沙箱与设置页命令区块`
- `05: 动态 Skill 目录发现、零提权按需加载与设置页技能区块`
- `06: 共享懒加载 MCP Server 连接池、指纹防 Rug Pull 与设置页 MCP 区块`

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned files**:
  - `src/renderer/settings/CommandsSkillsMcpSection.tsx` & `src/renderer/settings/SettingsView.tsx` & `src/renderer/settings/UpcomingCapabilitySection.tsx`（移除已废弃的「即将推出」占位，统一三区块排版与 960×640 零横向溢出）
  - `test/stage-b-integration.test.ts`（新建：跨能力全链路集成测试）
  - `test/stage-b-concurrency.tear.ts`（新建：TEAR 并发不变量测试）
  - `test/contracts.test.ts` & `scripts/check-ui-guardrails.mjs` & `test/ui-guardrails.test.js`（补齐阶段 B 全量 `.strict()` 审计、`@modelcontextprotocol/sdk` 仅允许主进程 `src/mcp/` 导入的机械护栏、`noTools: 'builtin'` 复核）
  - `scripts/ui-smoke.mjs`（新增 `local-files` 与 `commands-skills-mcp` 双主题截屏覆盖，必要时覆盖文件 `Context` Chip 与 `Folder Grant` 审批态）
  - `docs/architecture.md`、`DESIGN.md`、`PRODUCT.md`、`tasks/todo.md`（同步阶段 B 已落地事实、配置文件字典、安全边界与验证基线）
- **Untouched areas**: 不改动 SQLite schema（维持 `v9`），不放宽 `src/electron/csp.mjs`，不引入阶段 C 主动性或阶段 D 并发锁改造。

**Canonical contracts (when shared across tickets):**
- 机械隔离不变量（由 `scripts/check-ui-guardrails.mjs` 强制执行）：
  - `@modelcontextprotocol/sdk` 禁止在 `src/renderer/`、`src/pi/`、`src/core/` 中导入（仅限 `src/mcp/` 主进程模块使用）。
  - `src/electron/csp.mjs` 维持严格 nonce 与生产态 `connect-src 'none'`。
  - SQLite `SCHEMA_VERSION` 维持 `9`，`data/pi/*` 与 `usage_records` 在全量测试与任务清理中零损。
  - `UpcomingCapabilitySection.tsx` 无残留引用时清理删除，设置导航八项全部为真实可用页面。

## Acceptance Criteria

- [ ] **跨能力端到端集成测试（`test/stage-b-integration.test.ts`）**：单条流程完整串联——用户在 `Home` 拖入只读文档 `Context` → `Home` 读取摘要并 `dispatch_tasks` 透传给后台 `Task` → `Task` 加载外部 `Skill` 与参考资料 → 申请 `Folder Grant`（「仅本次任务」）修改既有文件触发 50 MiB 内自动备份 → 在 macOS Seatbelt 下执行受控命令并输出新 `Artifact` → 懒连接真实夹具 `MCP Server` 完成只读与审批写调用 → 在 `Artifact` 视图一键恢复改前版本 → 宿主 `shutdown()` 释放全部子进程与 MCP 连接。
- [ ] **TEAR 并发不变量测试（`test/stage-b-concurrency.tear.ts`，≥ 300 runs 全绿）**：
  - 同一规范化路径并发 `withPathWriteLock` 写入严格串行且无锁泄漏；
  - `Folder Grant` / 命令 / MCP `Approval` 与任务取消、暂停、宿主关闭并发交错时绝不悬挂 waiter、不残留已批准越权执行；
  - 多个并发请求同时首次调用同一 `MCP Server` 时仅建立 1 条连接，且与空闲回收定时器/禁用操作并发交错时不出现句柄泄漏或对已关闭连接误调用。
- [ ] **机械护栏与契约测试**：`npm run check` 全绿，包含 `test/contracts.test.ts` 覆盖全部阶段 B 新 IPC 与事件 Zod `.strict()`，且 `scripts/check-ui-guardrails.mjs` 拦截 `src/renderer/` 与 `src/pi/` 导入 `@modelcontextprotocol/sdk`。
- [ ] **真机 Electron 双主题视觉验收（macOS 串行执行）**：`smoke:ui` 覆盖 `local-files` 与 `commands-skills-mcp` 深色/浅色双主题截屏，确认 `960×640` 零横向溢出、扁平无嵌套卡片、WCAG AA 对比度正常且控制台零报错。
- [ ] **文档真源同步**：[docs/architecture.md](../../../docs/architecture.md) 补齐 `LocalFileCapability` / `CommandCapability` / `SkillRegistry` / `McpCapability` 与 `data/local-capabilities.json` / `data/mcp-servers.json` 字典；[DESIGN.md](../../../DESIGN.md) 与 [PRODUCT.md](../../../PRODUCT.md) 移除阶段 B 的「规划中 / 即将推出」措辞；[tasks/todo.md](../../../tasks/todo.md) 更新当前验证基线与阶段 B 验收结果（待合入后再清理 `.scratch/walla-stage-b-local-mcp/`）。
- [ ] Verification commands pass（macOS 上含真实 Electron 窗口的测试与烟测串行执行）:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `npm run test:tear`
  - `node --test --test-concurrency=1 --test-timeout=180000 test/*.test.ts test/*.test.js`
  - `npm run smoke:ui`
  - `git diff --check`
