# 12: 工作台视觉迁移与统一基线

**What to build:** 主工作台各区域采用统一字号、圆角、阴影和 768px 内容基线；Task 切换时以稳定骨架屏代替孤立加载文字，消息区、审批和 Composer 不再各自漂移。

**Blocked by:** 11 — 共享控件与浮层微交互.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 WorkbenchView、PermanentChatView、TaskComposer、TaskDetail、TaskSidebar。只进行目标视图的展示迁移和加载呈现；不得修改已有提交、导航或状态行为，13 拥有 Intervention/Artifact/QuickLook。

**Canonical contracts (when shared across tickets):** TaskDetail 顶栏、消息流、Intervention 和 Composer 的内容容器均为 max-w-[768px] 并共享同一左边缘；常驻对话也使用 768px。骨架屏容器暴露 aria-busy=true，并保留屏幕阅读器可读的「正在加载任务…」状态。

- [ ] 所有目标视图只使用 12/14/16/20/24 字号；清除零散字号与不属于语义的圆角/阴影。
- [ ] 960px 宽度下主内容按可用空间收缩，768px 是上限而非固定宽度；无横向溢出。
- [ ] Task 标题/状态、消息、审批和 Composer 在常规桌面视口共享左基线。
- [ ] 未缓存 Task 首次打开显示几何稳定的骨架和可访问加载状态；详情抵达后骨架被真实内容替换。
- [ ] 已缓存 Task 切换、消息追加、贴底/翻历史逻辑和草稿保持不回退。
- [ ] 深色卡片、Composer 和 primary 使用批准的顶部内高光；浅色不出现脏灰边。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
