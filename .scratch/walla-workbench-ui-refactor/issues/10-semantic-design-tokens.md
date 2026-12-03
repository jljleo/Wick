# 10: 语义令牌扩展与核心控件迁移

**What to build:** 深浅主题开始共用明确的字号、危险色、圆角、阴影和语法色系统；核心按钮、徽标、输入与 Dialog 不再各自硬编码视觉值。

**Blocked by:** 09 — 单一 Primary 与 Intervention 扁平化.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有全局 app.css、Button、Badge、Input/Textarea、Dialog 基础组件。不得在本票迁移全部调用方、修改组件尺寸契约或改变冻结主背景/强调色。

**Canonical contracts (when shared across tickets):** --text-muted 深色 #948E84、浅色 #635B50。字号只允许 12/14/16/20/24。圆角目标为控件 8px、表面 12px、徽标 pill。四档阴影覆盖 control/card/composer/popover。深色顶部内高光为 inset 0 1px 0 rgba(255,255,255,0.06)。危险背景/边框/hover 与按钮 danger 均由语义变量拥有。冻结 #171719/#FAF8F4/#D98416/#C87810 不变。

- [ ] 深色 muted 对 #1F1F23 和 #131315 分别至少 4.5:1；浅色 muted 对 #FFFFFF 和 #F2EEE6 分别至少 4.5:1。
- [ ] Button danger 不再硬编码 #B82E3F/#A02333；目标工作台的 rgba(240,110,123,...) 有语义替代，hover/disabled 保持可辨认。
- [ ] 核心控件迁移后 primary/secondary/subtle/ghost/danger、禁用、hover、focus-visible 和 active 状态均可区分。
- [ ] Dialog 使用表面圆角和 overlay 阴影；后续浮层可复用相同数据状态和动画类。
- [ ] 新增语法高亮颜色令牌只引用既有安全文本/语义色体系，不执行内容或引入原始 HTML。
- [ ] 既有 UI guardrails 不删除、不放宽；960×640 双主题核心控件无溢出。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset all --theme both --size 960x640`.
