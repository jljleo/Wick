# 13: Intervention、Artifact 与 Quick Look 收口

**What to build:** 审批、截图、预览和消息阅读使用同一视觉标尺；Quick Look 的指令与错误成为可换行的语义内容，长文本、宽表格和损坏截图都有稳定回退。

**Blocked by:** 11 — 共享控件与浮层微交互; 可与 12 并行.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 InterventionPanel、ArtifactGallery、QuickLookView、Message、CodeBlock 及既有 Quick Look/Markdown 相关测试。12 不修改这些文件。不得改截图读取参数、追问请求身份或审批响应逻辑。

**Canonical contracts (when shared across tickets):** Quick Look 的「指令」「错误」保留可访问名称，但不以纯文本冒号拼接。Artifact 仍通过 taskId/sessionId/eventId/path 读取。追问仍按 Task 状态选择 sendTaskMessage 或 interveneTask，并保持非空草稿 Esc/外部点击保护。

- [ ] 目标文件只使用 12/14/16/20/24 字号和批准的控件/表面/pill 圆角；无新增嵌套卡片。
- [ ] Quick Look 指令与错误的标签和内容在语义上分离，长中文、长 URL 与多行错误正常换行。
- [ ] 阻塞原因、去处理、复制摘要、在工作台展开和关闭操作保持可发现且不被截断。
- [ ] Artifact 缩略图、加载、不可用、损坏图片、大图和左右切换状态在双主题下稳定，失败不影响其他截图或追问。
- [ ] 消息气泡、WALLA 回复、代码块保持 min-w-0、横向代码滚动和完整复制；复制反馈仍会复位。
- [ ] 非空追问草稿的 Esc/外部点击保护及清空后关闭行为不回退。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset all --theme both --size 960x640`.
