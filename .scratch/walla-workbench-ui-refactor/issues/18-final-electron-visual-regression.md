# 18: 双主题、窄视口与全量回归验收

**What to build:** 用户获得完整三阶段成果的真实 Electron 验收证据：深浅主题、960×640 与常规桌面尺寸下，空态、执行、审批、预览和浮层均可用，全部自动检查无回归，设计记录与实现一致。

**Blocked by:** 14 — 顶栏模型、图标语义与输入上下文; 15 — Settings 字号令牌迁移批次; 16 — Companion 字号令牌迁移批次; 17 — 安全代码语法高亮.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有最终 smoke fixtures/harness、UI guardrails、DESIGN.md、tasks/todo.md 和必要的最终回归测试。不得借验收修改业务逻辑、删除断言、放宽检查或关闭未实际验证的人工事项。

**Canonical contracts (when shared across tickets):** 最终文档区分源码实现、自动检查、真实 Electron 自评、独立审阅和用户人工验收。规格中的 IPC/store/Core/storage 不变边界仍成立；未执行的真实供应商、OAuth、日常 Chrome 或 macOS 人工项目明确保留为未覆盖。

- [ ] 自动检查确认 Renderer 目标字号仅 12/14/16/20/24、冻结主题色未漂移、语义危险色与四档阴影存在，既有 guardrail 断言全部保留。
- [ ] 真实 Electron 覆盖空态、新建聚焦、紧凑引用、长短草稿、Context Chip、目的地弹层、运行/完成 Run、55 步展开、截图失败、Intervention、骨架和代码高亮。
- [ ] 深浅主题在 960×640 与常规桌面尺寸均无横向页面溢出、错位、遮挡、不可达主操作或非预期截断。
- [ ] 键盘导航、焦点可见/恢复、Esc、IME、减少动态效果、草稿保护及危险操作确认经实际检查。
- [ ] 截图证据记录版本、主题、尺寸和状态；consoleErrors/pageErrors 均为空，存在缺口则明确报告而不是宣告视觉验收完成。
- [ ] DESIGN.md 只记录实际落地决定，tasks/todo.md 记录真实验证快照与剩余人工事项；不修改或关闭父规格。
- [ ] Verification commands pass: `npm run check && npm run build && npm test`, `npm run smoke:ui -- --preset all --theme both --size 960x640`, and the same smoke preset at a regular desktop size such as 1280x800.
