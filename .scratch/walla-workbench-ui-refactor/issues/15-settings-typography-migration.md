# 15: Settings 字号令牌迁移批次

**What to build:** Settings 在不改变信息架构、表单或草稿行为的前提下，机械采用五档字号与共享语义令牌，不再保留半像素字号和局部视觉漂移。

**Blocked by:** 11 — 共享控件与浮层微交互.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 仅拥有 SettingsView 与 settings 目录现有 Section 的展示类；这是 wide refactor 的 Settings migrate 批次，可在票内按不超过五文件的微步顺序落地并分别检查。不得修改 Pi 设置契约、供应商认证、用量筛选、Browser 配置或设置导航结构。

**Canonical contracts (when shared across tickets):** 仅使用 12/14/16/20/24；共享 Button/Input/Select/Badge 的外观由基础组件拥有，不在 Section 覆盖回旧值。已确认的设置内容、色值与安全提示不删除。

- [ ] Settings 源码不存在 10.5/11.5/12.5/13.5/15.5px 等 Off-ramp 字号或 Markdown em 字号替代。
- [ ] 七分组导航、模型设置、供应商列表、用量、快捷键、浏览器和能力预览在 960×640 下无截断、重叠或横向页面溢出。
- [ ] 供应商搜索/折叠、连接、模型草稿、保存、测试连接、用量筛选和浏览器操作的外部行为不回退。
- [ ] 未保存模型草稿在顶层视图切换后仍保留；错误、禁用、加载和冷却提示仍可见。
- [ ] 深浅主题和键盘焦点由真实 Electron 检查；console/page error 均为空。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset settings --theme both --size 960x640`.
