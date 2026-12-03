# 08: 真实不确定态 Progress

**What to build:** 活跃 Run 显示平滑流动的不确定态进度，不再展示伪 42% 闪烁条；完成、失败、停止和减少动态效果状态不会造成正在运行的错觉。

**Blocked by:** 07 — 按 Run 嵌入执行过程时间轴.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 Progress、Run 时间轴、全局进度动效样式和 Run 测试文件。不得改 Task 状态推导或消息/事件契约。

**Canonical contracts (when shared across tickets):** value 为有限数字时仍是确定态；value 未提供且 active=true 时为不确定流动态。progressbar 保留 aria-label、aria-valuemin/max，并不确定态不设置 aria-valuenow。

- [ ] 不确定态没有 42% 的静态宽度假象，不使用 animate-pulse；动画由 transform 驱动且连续循环。
- [ ] active=false、失败、取消、中断和完成状态不播放不确定动画。
- [ ] 确定态 value 仍按 max 正确计算并限制在 0–100%，现有 ARIA 数值不回退。
- [ ] data-reduce-motion=true 和 prefers-reduced-motion: reduce 下动画停止，状态文字仍可见。
- [ ] 960×640 深浅主题无闪烁、布局跳动或横向溢出。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
