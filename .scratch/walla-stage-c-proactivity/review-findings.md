# Stage C 复审发现与修复记录

- **复审范围**：`git diff 1fbc0d0...2e619ad`（阶段 C 七个工单合并后的 `stage-c/proactivity`）
- **复审方式**：`code-review` 双轴（Spec 与 Standards 并行子代理），固定点 `1fbc0d0`（`main`）
- **修复提交**：`21f3d78`（合并 `ticket/stage-c-review-fixes`：`698be2b` / `9570b73` / `9f3378c`）

## Standards 轴（Important）

1. `CommitmentDue` 在门禁模型 `await` 之后缺少守约状态复核，可能覆盖调用期间的取消并落出过期 `Offer`。
2. `HostApp.shutdown()` 在 `workbench.shutdown()` / MCP pool 关闭之后才停止主动调度，退出时取消的 Run 仍可能入队 `TaskSettled`。
3. `DualWindowController.collapseOffer()` 未同步鼠标穿透，`offer → idle/live_tasks` 后命中区可能残留。
4. `IslandSurfaceProjector` 把显式空任务列表当成“未提供任务”，最后一个任务归档/删除时绑定 `Offer` 不会撤回。
5. 守约取消与 `Mute Rule` 创建在宿主与 `Workbench` 各写一份，且没有状态守卫，可把终态守约改成 `cancelled`。
6. `test/stage-b-concurrency.tear.ts` 的审批等待被扩成 500→4000 次轮询，掩盖 MCP fixture 慢启动；`window-topology.tear.ts` 删除主窗聚焦不变量后未补逐条等价断言。
7. `test/contracts.test.ts` 缺少 `manage_commitment` 的 TypeBox↔Zod 奇偶与周期字段拒绝断言。

## Spec 轴（Important）

1. 工作台「守约与主动提醒」只允许取消 `pending`，`offered` 的活跃守约无法取消（US31）。
2. 同任务 `delivery + offer` 复合卡在确认/查看后只清交付，仍会二次弹出同一 `Offer`（US22 / Decision 7）。
3. `muteCategory` 把 `Offer` 标为 `dismissed` 并保留指纹抑制，24h 到期或撤销后同一证据无法恢复（research 反应矩阵）。
4. 全局关闭主动提醒只换设置，不中止在途门禁模型调用。
5. 退出时未第一时间中止在途主动推理。
6. Rug Pull 暂停绑定显示「已暂停」，未显示要求的「待重新信任」。

Spec 轴另记录三项 Nit（`ignore` 未轻收弹层、宿主取消未知/终态守约、设置更新未广播 `proactivity:changed`），均已在同一修复提交处理。

## 修复与验证

- 全部 Important + Spec gap 与可选 Nits 已修复；对应回归测试见 `test/proactivity-module.test.ts`、`proactivity-storage.test.ts`、`proactivity-host-ipc.test.ts`、`stage-c-integration.test.ts`、`contracts.test.ts`、`island-projector.test.ts`、`window-topology.test.ts`、`cognition-panel.test.tsx` 与两个 TEAR 文件。
- 复审后门禁：`npm run check`、`npm run build`、UI `372/372`（23 文件）、Node/Electron `884/884`（0 skipped）、`test:tear`（TEAR 14/14 × 300 + PBT 9/9）、`cognition` 与 `workbench` 暗/亮双主题 smoke（`ok:true`、零 console/page error，证据在 `work/verify-evidence/stage-c-review-fixes-{cognition,workbench}/`）。
- 聚焦复审（仅修复提交）确认 13 项全部 `fixed`，未发现新的 Important；未新增 `skip`/`.only`，`data/pi/*`、`usage_records` 历史、CSP 与依赖均未改动。

## 第二轮复审（2026-12-15，`beb20d7`，修复提交 `0382b6f`）

1. **Commitment 本地取证越界**：`entityRefs` 不再只过 `PathBoundaryGuard`，必须经 `LocalFileCapability.assertRevealable`（关联任务 `artifacts/` 或生效 `Folder Grant`）；撤销授权/越界/凭据/缺失直接 `unverifiable`。
2. **MCP Rug Pull 后无法恢复**：删除内存 `#paused`，以持久化 `binding.enabled` 为单一真源；重新信任并重启用后同一进程即可恢复轮询。
3. **Refine 双端断链**：refine 打开抽屉不再带 `taskId`（避免 `onTaskViewed` 提前撤回）；新增 `proactivity:offer:consume`，微调发送成功后服务端标 `accepted` 并清对应未读交付。
4. **坏 `actions_json` 拖垮列表**：`parseOfferRow` 失败返回 `null`，列表/最新查询跳过坏行，合法行走严写宽读。
5. **Refine 状态残留**：refine 状态只在 renderer 持有，交接/抽屉收起/Offer 失效时清空；移除未读取的宿主 `refineOfferContext`。
6. **ProactivitySection 视觉/文案**：去掉平铺 SettingRow 外层卡片框；空态明确「先不用」只收起，类别静音在「···」。
7. **清理**：守约取消逻辑收口到 `cancelProactivityCommitment`；移除未使用的 `RespondToOfferResult.disabled`。

验证：`npm run check`；`npm test`（UI 376/376，Node 887/887）；`npm run test:tear`（TEAR 14/14 ×300 + PBT 9/9）；`workbench`/`cognition` 暗/亮 smoke（`ok:true`、0 console/page errors，证据 `work/verify-evidence/review-fixes-r2/`）；`proactivity-lifecycle` TLC 302 states / 1,136 steps 全不变量成立。
