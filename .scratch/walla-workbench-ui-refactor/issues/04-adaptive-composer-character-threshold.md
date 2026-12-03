# 04: Composer 自动增高与阈值计数

**What to build:** 新建、常驻和 Task 详情三个输入入口都随内容自然增高，长草稿在限定高度内滚动；只有接近上限时才出现字符计数，发送与草稿行为不变。

**Blocked by:** 03 — 常驻对话紧凑 Task 引用.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 PromptInput、TaskComposer、PermanentChatView、WorkbenchView 和 Workbench UI 测试。可加入共享展示行为，但不得迁移提交、路由或请求恢复逻辑。

**Canonical contracts (when shared across tickets):** 普通消息上限 20000，暂停 Task 介入上限 4000；计数仅在 length > limit * 0.8 后出现。Enter 发送、Shift+Enter 换行、IME 组合态不发送。

- [ ] 空输入、短输入和长输入均不产生水平滚动；textarea 增高到合理 max-height 后改为内部垂直滚动。
- [ ] 按用户确认的参考方向，三个 Composer 都是单一圆角输入表面：textarea 无内框，工具栏无分隔线；发送使用带可访问名称的圆形图标按钮，而非长方形文字按钮。
- [ ] 80% 及以下不显示计数，超过 80% 显示当前值与正确上限；超过 100% 仍可见且既有发送校验继续拒绝。
- [ ] 4001/20001 边界分别保留现有介入/普通消息错误，不改变 IPC 调用次数。
- [ ] 内容清空、Task 切换和草稿恢复后高度重新计算，不残留上一草稿高度。
- [ ] Enter、Shift+Enter、IME、禁用态与错误恢复不回退。
- [ ] 960×640 下 Composer 不挤没消息区、审批区或发送按钮。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
