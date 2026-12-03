# 09: 单一 Primary 与 Intervention 扁平化

**What to build:** 主工作区始终把唯一实心琥珀主动作留给当前最重要的安全门禁或发送操作；详情次要操作降噪，Intervention 不再被多层卡片和灰色次级文案淹没。

**Blocked by:** 06 — 单一 Task 目的地选择; 08 — 真实不确定态 Progress.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 InterventionPanel、TaskComposer、TaskDetail、PermanentChatView 和共享 Workbench UI 测试。02 已处理未配置模型的重复 primary；本票不改 WorkbenchView、共享按钮令牌或业务响应调用。

**Canonical contracts (when shared across tickets):** 优先级为未配置模型设置（02 已落地）> 当前浏览器结果核对/Plan/Input/Approval > 发送。所有现有 respond/review/send 方法和精确身份参数不变。danger 只能用于 AlertDialog 的确认删除。

- [ ] 有待处理 Intervention 或浏览器结果核对时，其主确认是 primary，被阻断的发送不是 primary；无阻断时发送恢复 primary。
- [ ] 多个待办同时存在时只有当前首个可处理动作使用 primary，其余动作保持可辨认但不竞争。
- [ ] TaskDetail 的预览使用 ghost 或常驻可见 overflow 菜单；归档、释放后台会话、删除均可键盘到达，菜单关闭后焦点恢复。
- [ ] 详情和侧栏删除入口不使用 danger；AlertDialog 内确认删除仍为 danger，取消和后果说明保持。
- [ ] Intervention 外层无冗余浅底，问题没有无意义嵌套卡片；必填校验、选项、输入和精确 IPC 参数不回退。
- [ ] review-card 次级文字使用琥珀同色相的可读令牌，不使用中性灰叠色；深浅主题对比度至少 4.5:1。
- [ ] 960×640 下审批区可滚动、主要动作可见，Composer 不错位。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
