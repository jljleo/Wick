# 11: 共享控件与浮层微交互

**What to build:** Select、Tabs、Tooltip、PromptInput 与浮层完成共享令牌迁移；Dialog/Popover 有轻量过渡，按钮有一致按压反馈，键盘和减少动态效果行为保持可靠。

**Blocked by:** 10 — 语义令牌扩展与核心控件迁移.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 Select、Tabs、Tooltip、PromptInput 和全局浮层/控件动效样式；复用 10 的 Dialog 与令牌。不得修改各业务视图结构或 Radix 受控状态。

**Canonical contracts (when shared across tickets):** 过渡 120–150ms；不通过动画改变布局尺寸。data-reduce-motion=true 与 prefers-reduced-motion: reduce 均停止非必要动画。Radix data-state 是进入/退出动画契约，焦点仍由 Radix 管理。

- [ ] Select、Tabs、Tooltip、PromptInput 不再使用 10.5/11.5/12.5/13.5px 等零散字号或非规定圆角。
- [ ] Dialog/AlertDialog/Popover/Select 打开和关闭有过渡，且关闭动画不会被提前卸载截断。
- [ ] 居中 Dialog 的既有定位 transform 不被动画覆盖；Popover 在视口边缘仍由 Radix 正确碰撞处理。
- [ ] 按钮 active 有轻微按压反馈，disabled 不响应；focus-visible 环始终清晰可见。
- [ ] 键盘方向键、Enter、Escape、焦点恢复与草稿保护不回退；减少动态效果下无残留动画。
- [ ] 960×640 双主题中浮层无截断、无遮挡、无横向页面溢出。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset all --theme both --size 960x640`.
