# 07: 工作台「WALLA 眼中的我」守约与主动提醒控制面 + 阶段 C 端到端烟测收口

**What to build:** 在工作台现有「WALLA 眼中的我」（`CognitionPanel`）中落齐「守约与主动提醒」控制分区（查看/取消进行中的 `Commitment`、管理/撤销限时与持久 `Mute Rule`、切换主动档位与 4 项信号源开关、配置可选只读 `MCP Server` 外部信号源），并补齐阶段 C 跨窗集成测试、隔离 Electron 双主题 `smoke:ui` 覆盖、文档同步（`docs/architecture.md`、`tasks/todo.md`）以及全量验证门禁。

**Blocked by:** 03 (一次性 `Commitment` 全链路、`ProactivityScheduler` 与宿主闭环), 04 (双适配器 `ProactiveSourceAdapter` 与只读 `MCP Server` 外部信号源), 06 (灵动岛三层交互 UI)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned**: `src/renderer/workbench/CognitionPanel.tsx`（新增「守约与主动提醒」分区及子组件）、`src/renderer/workbench/WorkbenchView.tsx`（聚焦任务切换时上报 `companion:focus-task:set` 落实逐条已读）、`test/ui/cognition-panel.test.tsx`、`test/stage-c-integration.test.ts`（新建端到端场景集成测试，覆盖晨间交接、9:30 守约、同源合卡、静音不遮 `Approval`）、`scripts/ui-smoke.mjs`（增补阶段 C 暗/亮双主题灵动岛请缨/三分组队列与「WALLA 眼中的我」守约提醒断言）、`docs/architecture.md`、`tasks/todo.md`。
- **Untouched**: `src/electron/csp.mjs`（严禁放宽）、`data/pi/*`、`usage_records` 历史数据。

**Canonical contracts (when shared across tickets):**
- 消费 Ticket 03/04 提供的 `proactivity:state`、`proactivity:settings:update`、`proactivity:commitment:cancel`、`proactivity:mute:create`、`proactivity:mute:revoke` 与 `mcp:*` 已信任只读工具清单。
- 复用 Ticket 06 约定的灵动岛 `data-testid` 并在 `CognitionPanel` 新增 `proactivity-section`、`commitment-list`、`mute-rule-list`、`proactivity-tier-toggle`、`mcp-source-list` 供 UI 测试与 `smoke:ui` 断言。

- [ ] **「守约与主动提醒」分区完整闭环**：挂在工作台既有「WALLA 眼中的我」内（不新增顶层侧边栏导航），准确展示：① 进行中与最近完成的 `Commitment`（含时间窗、三态结果与「取消」按钮），② 活跃 `Mute Rule`（含 24h 剩余到期或永久标识与一键「撤销」），③ 主动总开关、档位 `A/B`、各信号源开关与每日 `proactivity:gate` 预算配置，④ 可选只读 `MCP Server` 信号源列表（仅允许挑选已信任且 `readOnlyHint && !destructiveHint` 工具，漂移暂停态清晰提示「待重新信任」）。
- [ ] **工作台聚焦任务逐条已读联动**：工作台切换/查看 `Task A` 时仅调用 `companion:focus-task:set({ taskId: A })` 标记 A 已读，后台 `Task B` 的未读交付在灵动岛保持未读直到查看 B 或点击确认。
- [ ] **阶段 C 跨场景端到端集成测试（`test/stage-c-integration.test.ts`）**：完整验证 [research.md](../research.md) 核心验收样例——① 晨间问「昨晚怎么样」返回真实分歧与产物、② 「九点半再查一次」跨重启履约（超期静默过期 / 不可读记 `unverifiable` / 仍冲突产 `Offer` / 已解决静默归档）、③ `ignore` 不静音 vs `dismissOnce` 指纹抑制 vs `muteCategory` 过滤但**不屏蔽 `Approval`**、④ `accept` 转 `Workbench` 完整受 `Approval` 约束、⑤ 同源 `delivery + offer` 合并单卡与联动收敛。
- [ ] **隔离 Electron 双主题 `smoke:ui` 与全量红线验收**：暗/亮双主题下灵动岛 `Offer`/复合卡/三分组队列与「WALLA 眼中的我」守约提醒区零 console/page error、零越界截断；`data/pi/*` 与 `usage_records` 零损；CSP 与 `check:ui` 零退化；文档 `docs/architecture.md`（v10 数据字典与模块分层）与 `tasks/todo.md` 同步更新。
- [ ] Verification commands pass (run macOS Electron suites serially):
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `npm test`
  - `npm run test:tear`
  - `npm run smoke:ui`
