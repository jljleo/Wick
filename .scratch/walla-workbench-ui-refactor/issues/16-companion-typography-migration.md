# 16: Companion 字号令牌迁移批次

**What to build:** Companion 在保持透明小窗、品牌角色和全部窗口行为不变的前提下，机械采用五档字号与语义文字颜色，避免主工作台收口后仍残留旧标尺。

**Blocked by:** 11 — 共享控件与浮层微交互.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 仅拥有 Companion 现有展示组件与 companion.css 的文字/共享令牌类；这是 wide refactor 的 Companion migrate 批次，可在票内按不超过五文件的微步落地。不得修改窗口拓扑、拖拽、showInactive、focus、快捷键、草稿保护或 Companion mode。

**Canonical contracts (when shared across tickets):** 透明 html/body/#root 背景、固定小窗几何、WallaBuddySvg 几何和 reduceMotion 行为不变。只使用 12/14/16/20/24；极小窗通过布局与省略适配，而非重新引入 Off-ramp 字号。

- [ ] Companion 源码不存在 Off-ramp 字号；透明背景和无外框品牌角色不改变。
- [ ] buddy、command、bubble、preview 的关键文字在各自窗口内可读，无新增裁切或遮挡。
- [ ] 光标眼神、眨眼、运行/等待/失败状态、减少动态效果和拖拽阈值行为不回退。
- [ ] CommandBar 草稿、失焦/Esc 保护、Context、Task 路由和在工作台展开行为保持。
- [ ] GlanceBubble 多 Intervention 翻页、审批/拒绝、截图预览和 Quick Look 追问行为保持。
- [ ] 主窗隐藏、Companion 焦点与导航事件的既有 Electron 测试全部通过。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run build`.
