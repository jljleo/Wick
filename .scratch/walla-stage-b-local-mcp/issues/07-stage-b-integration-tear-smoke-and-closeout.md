# 07: 阶段 B 跨能力联调、TEAR 并发验证、双主题 Electron 烟测与文档收口

**What to build:** 将票 `01`–`06` 的本地文件沙箱、受控命令、动态 `Skill` 与共享懒加载 `MCP Server` 收拢为统一的端到端体验与强验证基线：完成「命令、技能与 MCP」整页视觉与边界态统一、补齐跨能力联调集成测试与 TEAR 并发不变量测试、扩展机械契约与隔离护栏、在 macOS 真机串行跑通深浅双主题 Electron 视觉烟测，并同步更新项目核心文档。

**Blocked by:**
- `03: Folder Grant 写授权、覆写前快照恢复、废纸篓审批与「本地文件与授权」设置页`
- `04: 三档受控命令、macOS Seatbelt 沙箱与设置页命令区块`
- `05: 动态 Skill 目录发现、零提权按需加载与设置页技能区块`
- `06: 共享懒加载 MCP Server 连接池、指纹防 Rug Pull 与设置页 MCP 区块`

**Status:** done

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

- [x] **跨能力端到端集成测试（`test/stage-b-integration.test.ts`）**：单条流程完整串联——用户在 `Home` 拖入只读文档 `Context` → `Home` 读取摘要并 `dispatch_tasks` 透传给后台 `Task` → `Task` 加载外部 `Skill` 与参考资料 → 申请 `Folder Grant`（「仅本次任务」）修改既有文件触发 50 MiB 内自动备份 → 在 macOS Seatbelt 下执行受控命令并输出新 `Artifact` → 懒连接真实夹具 `MCP Server` 完成只读与审批写调用 → 在 `Artifact` 视图一键恢复改前版本 → 宿主 `shutdown()` 释放全部子进程与 MCP 连接。
- [x] **TEAR 并发不变量测试（`test/stage-b-concurrency.tear.ts`，≥ 300 runs 全绿）**：
  - 同一规范化路径并发 `withPathWriteLock` 写入严格串行且无锁泄漏；
  - `Folder Grant` / 命令 / MCP `Approval` 与任务取消、暂停、宿主关闭并发交错时绝不悬挂 waiter、不残留已批准越权执行；
  - 多个并发请求同时首次调用同一 `MCP Server` 时仅建立 1 条连接，且与空闲回收定时器/禁用操作并发交错时不出现句柄泄漏或对已关闭连接误调用。
- [x] **机械护栏与契约测试**：`npm run check` 全绿，包含 `test/contracts.test.ts` 覆盖全部阶段 B 新 IPC 与事件 Zod `.strict()`，且 `scripts/check-ui-guardrails.mjs` 拦截 `src/renderer/` 与 `src/pi/` 导入 `@modelcontextprotocol/sdk`。
- [x] **真机 Electron 双主题视觉验收（macOS 串行执行）**：`smoke:ui` 覆盖 `local-files` 与 `commands-skills-mcp` 深色/浅色双主题截屏，确认 `960×640` 零横向溢出、扁平无嵌套卡片、WCAG AA 对比度正常且控制台零报错。
- [x] **文档真源同步**：[docs/architecture.md](../../../docs/architecture.md) 补齐 `LocalFileCapability` / `CommandCapability` / `SkillRegistry` / `McpCapability` 与 `data/local-capabilities.json` / `data/mcp-servers.json` 字典；[DESIGN.md](../../../DESIGN.md) 与 [PRODUCT.md](../../../PRODUCT.md) 移除阶段 B 的「规划中 / 即将推出」措辞；[tasks/todo.md](../../../tasks/todo.md) 更新当前验证基线与阶段 B 验收结果（待合入后再清理 `.scratch/walla-stage-b-local-mcp/`）。
- [x] Verification commands pass（macOS 上含真实 Electron 窗口的测试与烟测串行执行）:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `npm run test:tear`
  - `node --test --test-concurrency=1 --test-timeout=180000 test/*.test.ts test/*.test.js`
  - `npm run smoke:ui`
  - `git diff --check`

## Implementation Notes

| 项目 | 结果 / 证据 |
| --- | --- |
| 机械护栏 | `scripts/check-ui-guardrails.mjs` 新增 Rule 33：`@modelcontextprotocol/sdk` 仅允许 `src/mcp/`，静态/副作用/动态导入全部拦截 Renderer/Pi/Core；`test/ui-guardrails.test.js` 新增 3 负例 + 1 正例，`CORE_GUARDRAIL_TEST_SPECS` 增 `@modelcontextprotocol/sdk` / `src/mcp/` 锚点，minTests 25→27。`node --test test/ui-guardrails.test.js` 27/27，`npm run check:ui` 真实树通过。 |
| 设置收口 | 删除 `UpcomingCapabilitySection.tsx`，`SettingsView` 八个 section 全部显式渲染、无占位 fallback；`test/ui/settings.test.tsx` 增加「八项导航均为真实页面、无即将推出」用例。`npm run check:ui` 通过；设置相关 UI 39/39。 |
| 跨能力集成 | 新增 `test/stage-b-integration.test.ts`：真实 `Store`/`Workbench`/`LocalFileCapability`/`CommandCapability`/`SkillRegistry`/`McpConfigStore`+`McpPool`，仅模型运行时为 Fake；Cover Home 文档 Context 读取 + `dispatch_tasks` 透传、外部 `SKILL.md` + `reference`、任务级 Folder Grant 改既有文件自动备份、真实 macOS Seatbelt Tier 2 命令产出 Artifact、真实 stdio MCP 只读 + 审批写、`restoreLocalFileBackup` 恢复首版、`lead.shutdown()` 释放长命令进程组与 MCP 子进程。`node --test test/stage-b-integration.test.ts` 1/1。 |
| TEAR | 新增 `test/stage-b-concurrency.tear.ts`：真实 `withPathWriteLock` 同路径串行/抛错不泄漏、Folder Grant/命令/MCP 审批与取消/关闭交错不悬挂不越权、并发首连仅 1 条 MCP 连接、空闲回收/close/closeAll 竞态不误用已关闭客户端。`npm run test:tear` 该模型 300/300，全量 TEAR 14/14。 |
| UI 烟测 | `scripts/ui-smoke.mjs` 种入 `data/local-capabilities.json`、`data/mcp-servers.json`（未信任、无密钥）、`data/skills/weekly-review/SKILL.md`、外部只读技能目录、`data/artifacts/<taskId>/…`（含截断命令日志）、Folder Grant 审批历史与 file-context 事件；`local-files` / `commands-skills-mcp` 断言三段子标题与真实数据，并补 `skills` / `mcp` 滚动截图。`npm run smoke:ui` workbench 深/浅各 35、onboarding 深/浅各 3、settings 双主题 24、cognition 双主题 9，零 console/page error，证据 `work/verify-evidence/reviewfinal-20261214-122531-workbench-dark/` 等同批目录。 |
| 文档 | `docs/architecture.md` 增加 `LocalFileCapability` / `CommandCapability` / `SkillRegistry` / `McpCapability` 分层、`data/local-capabilities.json` / `data/mcp-servers.json` / `data/pi/mcp-credentials.json` 回退、Artifact/备份/技能目录与阶段 B 安全边界；`DESIGN.md` 补两页三段布局与 Folder Grant 审批作用域；`PRODUCT.md` 将阶段 B 移入已运行基线并移除 “尚未实施”；`tasks/todo.md` 记录阶段 B 验收快照、当前验证基线与已知剩余项。 |
| 验证 | `npm run check` 通过；`npm run build` 通过；`npm run test:ui` **358/358**（23 文件）；`npm run test:tear` **14/14** + PBT **9/9**；全量 Node/Electron **786/786**（0 skipped）；`npm run smoke:ui` workbench 深/浅各 35、onboarding 深/浅各 3、settings 双主题 24、cognition 双主题 9；`git diff --check` 无输出。 |
| 审阅修复 | 双轴审阅 Important/Spec 项全部修复：Tier 1 `git` external helper/分号值全局参数/路径形式可执行文件、`..` 越界、Task 绑定 Context 边界、Seatbelt `bridge.json`/`.delete-quarantine` 凭据补齐、活跃 `Folder Grant` 读取、递归 `.env` 搜索、MCP 密钥显式清空；修复提交 `49c70a8`、`583ce43`、`4408d81`，详见 [review-findings.md](../review-findings.md)。 |
| 未完成 / 偏差 | 无未完成 AC。已知非阻塞剩余项：Tier 1 只读 git 的 external helpers/fsmonitor 与所有 Tier 1 命令仍为应用层路径校验（Seatbelt 仅 Tier 2）；MCP OAuth 2.1/DCR 按 spec 明确不在阶段 B；legacy SSE 仅作单次回退；未引入新生产依赖（`@modelcontextprotocol/sdk` 已由 Ticket 06 声明）。 |
