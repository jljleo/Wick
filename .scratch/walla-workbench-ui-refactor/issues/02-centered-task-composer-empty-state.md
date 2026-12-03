# 02: 居中新建 Task 与 WALLA 品牌空态

**What to build:** 用户点击新建 Task 后立即在居中的 Composer 输入意图，不管理标题或经过空白草稿页；发送首条消息才创建并命名 Task。常驻对话首屏使用 WALLA 品牌与三个有具体场景的快捷入口。

**Blocked by:** 01 — 左栏导航与 Task 状态词典.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 WorkbenchView、PermanentChatView、全局工作台展示样式和 Workbench UI 测试；复用现有 WallaBuddySvg，不改 Companion。不得修改创建/发送 IPC、store 或请求恢复规则。

**Canonical contracts (when shared across tickets):** 首次提交仍依次使用现有 createTask({ title, operationId }) 与 sendTaskMessage({ taskId, text, requestId, target? })。标题来自首条消息摘要；无内容不创建。新建模式与常驻模式是互斥 UI 状态，不改变 homeTaskId。

- [ ] 新建后没有「草稿（发送后创建）」徽标、空白 task-content 或标题输入框，Composer 居中且 textarea 自动聚焦。
- [ ] 空白/纯空格提交不创建 Task；有效首条消息只创建一个 Task 并发送一次，标题非空且不超过现有限制。
- [ ] 创建或发送失败保留草稿与既有 operation/request 身份；重试不静默复制消息。
- [ ] 快捷入口分别提供整理信息、调研网页、梳理计划的具体示例；点击后进入可编辑的新 Task Composer，发送前不落库。
- [ ] 空态复用 WALLA 几何品牌资产，不显示通用 Box 图标；已有消息时不重复展示首屏快捷区。
- [ ] 未配置模型时主工作区只有配置入口作为 primary，顶部辅助入口不与它争夺视觉权重。
- [ ] 常驻与 Task 草稿、伴侣 handoff、⌘/Ctrl+N 和返回行为不回退。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
