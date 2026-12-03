# 14: 顶栏模型、图标语义与输入上下文

**What to build:** 用户随时能从顶栏看到默认模型并进入设置，在 Composer 看到当前 Task 实际模型；长模型名不会破坏布局，唤出投喂口图标表达输入/指挥而非通用布局。

**Blocked by:** 12 — 工作台视觉迁移与统一基线; 13 — Intervention、Artifact 与 Quick Look 收口.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 App、TaskComposer、PermanentChatView、App UI 测试和共享 Workbench UI 测试。不得修改模型配置、Task participant、设置草稿或 Companion mode IPC。

**Canonical contracts (when shared across tickets):** 顶栏读取现有 agentState.settings.agent.model/provider；Task Composer 读取 primarySessionId 对应 participant.model；常驻 Composer 显示默认模型。顶栏模型入口使用现有 onOpenSettings 路径或等价设置导航，不新增 API。

- [ ] 已配置时顶栏和输入区显示正确模型；未配置时显示明确未配置状态，不伪造模型名。
- [ ] 按用户确认的参考方向，Composer 的模型短标签位于底部工具区右侧、圆形发送按钮之前；不添加参考图中的语音按钮或虚构模型/思考强度。
- [ ] Task 实际模型与全局默认模型不混用；切换 Task 后输入区模型同步更新。
- [ ] 顶栏模型入口进入 model-usage 设置，已有设置草稿与视图保留行为不回退。
- [ ] 长 provider/model 名称截断且 Tooltip 或可访问名称提供完整值；960×640 下顶栏浏览器、主题、侧栏和投喂口操作仍可用。
- [ ] 「唤出投喂口」使用输入/指挥语义图标，保留 tooltip、快捷键和 setCompanionMode({ mode: 'command', focus: true }) 调用。
- [ ] 深浅主题的模型文本满足可读对比度，模型信息不新增第二个 primary。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset all --theme both --size 960x640`.
