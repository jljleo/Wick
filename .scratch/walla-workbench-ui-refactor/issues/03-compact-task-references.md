# 03: 常驻对话紧凑 Task 引用

**What to build:** 常驻对话只展示自己的消息；用户从该对话创建独立 Task 后，在消息流中看到标题、实时状态和可点击跳转的一行引用，而不是所有未归档 Task 的完整卡片。

**Blocked by:** 01 — 左栏导航与 Task 状态词典; 02 — 居中新建 Task 与 WALLA 品牌空态.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 PermanentChatView、TaskDetail、QuickLookView、退休的 TaskCard 与 Workbench UI 测试。共享状态词典移到独立展示模块并更新现有调用方；不改 store、任务关联存储或执行逻辑。

**Canonical contracts (when shared across tickets):** 引用只记录本次常驻对话通过独立 Task 目的地实际创建的 Task id；不持久化 Home Task ↔ Task 关系。刷新后历史 Task 由左栏访问。点击引用调用现有 onSelectTask(task.id)。

- [ ] 初始、重载和存在任意数量历史 Task 时，常驻流均不自动渲染完整 TaskCard 或全部历史引用。
- [ ] 当前常驻对话新建独立 Task 后只出现一张单行引用条，包含标题、共享状态文案和进入详情动作。
- [ ] 状态同步后引用条实时更新；Task 删除后引用不成为死入口。
- [ ] 普通常驻消息、@ 既有 Task 和伴侣 handoff 不被错误标记为新建独立 Task。
- [ ] TaskDetail 与 QuickLook 改用独立状态词典；旧 TaskCard 组件及其截图预加载路径删除，无新旧两套并存。
- [ ] 原任务卡测试改写为紧凑引用、左栏历史访问与状态同步断言，既有发送/审批/草稿/截图覆盖不减少。
- [ ] Verification commands pass: `npm run check && npm run build && npm test` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
