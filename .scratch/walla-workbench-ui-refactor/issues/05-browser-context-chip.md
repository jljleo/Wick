# 05: 网页 Context 图标入口与可关闭 Chip

**What to build:** 用户从 Composer 左下角图标选择 Browser Tab，并在输入区上方看到可关闭的 Context Chip；新建、常驻和 Task 详情行为一致，空态可优先附加当前网页。

**Blocked by:** 04 — Composer 自动增高与阈值计数.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有一个共享 Browser Context 展示控件、TaskComposer、PermanentChatView、WorkbenchView 和 Workbench UI 测试。不得修改 BrowserTarget、浏览器桥接或宿主能力。

**Canonical contracts (when shared across tickets):** 继续传递现有 { browserId: string; tabId: number } BrowserTarget。sendTaskMessage/interveneTask 的 target 参数不变；Task mention 的 targetId 与 BrowserTarget 使用不同 UI 字段，不得混用。

- [ ] 不再出现占整行的「网页标签 + Select」；图标按钮具有「附加网页」可访问名称和键盘可用弹层。
- [ ] 选中网页后 Chip 显示可辨认的浏览器/页面标题与关闭动作；移除后发送不再携带 target。
- [ ] Context 区域只在有选择时出现在同一输入表面的 textarea 上方；空状态不保留多余顶栏，底部附加入口与参考方向的左侧工具区一致。
- [ ] Task 详情保留定位标签页调用，参数精确为已选 browserId/tabId。
- [ ] 已选标签关闭或浏览器断连时 Chip/提示明确失效且可移除；不会在不可见 stale target 下先创建空 Task。
- [ ] 常驻消息和暂停介入按现有契约携带 target；无浏览器连接时提供可理解的禁用或设置恢复路径。
- [ ] 空态的当前 Browser Tab 入口与 Composer 共用同一选择状态；多个活跃标签存在时要求用户明确选择，不猜测。
- [ ] 长标题在 960×640 双主题下截断且不遮挡 textarea、发送或审批操作。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
