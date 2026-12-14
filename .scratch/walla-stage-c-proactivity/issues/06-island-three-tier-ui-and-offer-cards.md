# 06: 灵动岛三层交互 UI（`Offer` / 复合卡、`+N` 置顶三分组全览与 12 秒轻收）

**What to build:** 在灵动岛渲染层完整实现阶段 C 的三层容量视觉与交互：第 1 层展示单张 `focusCard`（新增 `IslandOfferCard` 与支持 `mergedOffer` 的 `IslandDeliveryCard` 复合态）、主区极简 1–2 个动作按钮 +「先不用」、次要动作收进 `···` 菜单（「微调后再做」、「今天别提醒此类」、「以后别提醒此类」）、`+N 项` 堆叠角标与 12 秒无悬停自动轻收为顶边轻数量徽标；第 2 层保持抽屉双 Tab（`对话 | 任务`），在「任务」Tab 顶部置顶可自由挑拣（非 FIFO）的「待看队列（审批 / 交付 / 请缨）」三分组区；第 3 层任意条目一键切入工作台对应 `Task` / `Artifact`。

**Blocked by:** 05 (`IslandSurfaceProjector` 纯函数三层投影与逐条已读引擎)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned**: `src/renderer/companion/IslandOfferCard.tsx`（新建）、`src/renderer/companion/IslandDeliveryCard.tsx`（支持 `mergedOffer` 复合卡与 `+N 项` 角标）、`src/renderer/companion/IslandApprovalCard.tsx`（支持 `+N 项` 角标）、`src/renderer/companion/IslandDrawer.tsx`（`任务` Tab 置顶「审批 / 交付 / 请缨」三分组队列 + `refine` 预填引用条）、`src/renderer/companion/CompanionRoot.tsx`（接入 `projection`、`offer` 表面、顶边轻数量徽标与 12 秒悬停暂停自动轻收）、`src/renderer/companion/companion.css` / `island-cards.css` / `island-drawer.css`（严格遵循 `DESIGN.md` 双主题令牌）、`src/renderer/store/app-store.ts`（接入 `proactivity` 快照、`respondToOffer`、`ackDelivery`、`setFocusedTask`）、`test/ui/island-cards.test.tsx`、`test/ui/island-drawer.test.tsx`、`test/ui/companion.test.tsx`。
- **Untouched**: `src/renderer/workbench/CognitionPanel.tsx`、`src/core/*`、`src/storage/*`、`src/mcp/*`。

**Canonical contracts (when shared across tickets):**
- 消费 Ticket 05 暴露在 `CompanionWindowState.projection` 的 `IslandProjection`（`surface`、`focusCard`、`pendingCount`、`overflowCount`、`groupedQueue`）以及 `companion:delivery:ack`、`companion:offer:collapse`、`proactivity:offer:respond` 桥接方法。
- 关键 `data-testid`（供 Ticket 07 隔离 Electron `smoke:ui` 复用）：
  - `island-offer-card`（单 `Offer` 卡）
  - `island-delivery-merged-offer`（同源 `delivery + offer` 复合卡内联请缨区）
  - `island-overflow-badge`（`+N 项` 角标与顶边轻数量徽标）
  - `island-offer-more-trigger`（`···` 菜单触发器）
  - `island-grouped-queue`（抽屉「任务」Tab 置顶三分组队列容器）

- [ ] **第 1 层 `Offer` 单卡与复合卡极简操作栏**：`IslandOfferCard` 仅展示理由、交付预览、1–2 个动作按钮 +「先不用」+ `···` 溢出菜单（含「微调后再做」、「今天别提醒此类」、「以后别提醒此类」）；同源 `delivery + offer` 渲染为单张复合卡而非两张卡；超过 1 项待看时显示 `+N 项` 角标。
- [ ] **12 秒无悬停自动轻收（悬停暂停）**：处于 `offer` 自动弹出态时，12 秒无鼠标悬停/菜单打开则调用 `companion:offer:collapse` 轻收为顶边数量徽标；鼠标移入卡片或打开 `···` 菜单时暂停计时，移出后重新计时；轻收后 `pendingCount` 仍可见且不触发 `muteCategory`。
- [ ] **第 2 层双 Tab 置顶三分组非 FIFO 全览**：点击 `+N 项` 角标或顶边轻数量徽标后，打开现有双 Tab 抽屉的「任务」Tab 并展示置顶的「审批 / 交付 / 请缨」三分组区（不新增第 3 个抽屉 Tab）；用户可跳过排在前面的项直接操作任一分组中的任意条目。
- [ ] **`refine` 微调闭环与第 3 层切入工作台**：点击 `···` →「微调后再做」切到抽屉「对话」Tab 并展示可取消的 `Offer` 引用条，发送前绝不自动执行；点击「在工作台打开」或只读预览动作跳转到工作台对应 `Task` 并同步聚焦 `taskId` 标记该条交付已读。
- [ ] **暗/亮双主题令牌与无障碍**：仅使用 `DESIGN.md` 既有语义 CSS 变量（无硬编码色值），支持键盘焦点、ESC 关闭菜单与 `reduceMotion`。
- [ ] Verification commands pass:
  - `npm run check`
  - `CI=1 VITEST_SKIP_INSTALL_CHECKS=1 npx vitest run test/ui/island-cards.test.tsx test/ui/island-drawer.test.tsx test/ui/companion.test.tsx`
