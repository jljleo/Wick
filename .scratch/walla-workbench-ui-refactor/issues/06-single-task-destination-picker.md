# 06: 单一 Task 目的地选择

**What to build:** 常驻 Composer 用一个目的地弹层替代「@ 指定任务」和「作为独立任务」的并列文字按钮；用户可新建独立 Task 或指定已有 Task，选择结果以 Chip 呈现。

**Blocked by:** 05 — 网页 Context 图标入口与可关闭 Chip.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 PermanentChatView 与 Workbench UI 测试；Browser Context 控件和共享输入展示只读复用。不得修改 @ 解析规则、发送/介入 IPC 或 Task 状态判断。

**Canonical contracts (when shared across tickets):** 普通默认目的地仍为 Home Task；独立 Task 继续支持 /task 前缀；@ 输入和既有键盘列表导航保持。Task 与 Browser Context Chips 可同时存在且分别清理。

- [ ] 工具栏只保留一个 Task 目的地入口，可键盘打开并选择「新建独立 Task」或已有 Task。
- [ ] 选中已有 Task 后发送精确调用其 sendTaskMessage/interveneTask，不写入 Home Task；选中独立 Task 后沿用懒创建路径。
- [ ] 选择新目的地会清除互斥旧模式，但不会清除 Browser Context 或文本草稿。
- [ ] 输入 @ 时继续实时过滤、排除邮箱误触并保护 IME；方向键、Enter、Escape 和焦点恢复正常。
- [ ] 暂停 Task 的 4000 字限制、运行/待处理/归档阻断和 /task 冲突错误保持有效。
- [ ] 960×640 下 Chips、弹层和发送按钮不重叠、不截断。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.
