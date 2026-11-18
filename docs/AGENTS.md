# 文档目录入口

继承 [根规则](../AGENTS.md)。任何文档新增、修改、删除先读 [文档治理](standards/documentation.md)。

**当前资料按问题加载，禁止用旧方案作为实现指令：**
- 产品/任务：读 [PRODUCT](../PRODUCT.md)、[REQ-029](requirements.md#req-029)、[ADR-0008](adr/0008-supervised-browser-workbench.md)、[领域词汇](../GLOSSARY.md)、[Task Space 协议](group-workspace-spec.md)。
- 日常 Chrome 监督/恢复目标：先读 [REQ-030](requirements.md#req-030)，按职责加载 [接入](chrome-access-spec.md)、[执行](task-execution-spec.md)、[监督](task-supervision-spec.md)、[人工恢复](human-resume-spec.md)；字段归 [数据字典](data-dictionary.md#req-030-目标持久化契约尚未迁移)，验证方法归 [六关口](browser-supervision-validation-plan.md)，状态呈现归 [原型方案](design/browser-supervision-states.md)。目标文档不等实现或运行授权。
- UI/交互：读 [DESIGN](../DESIGN.md)、[UI 规范](standards/ui.md) 和 [前端规范](frontend-guidelines.md)。机器设计 `../.impeccable/design.json` 与 DESIGN 保持同步。
- 运行时/安全/存储：读 [架构](architecture.md)、[数据字典](data-dictionary.md) 及对应 Worker 规格。
- 变更范围/证据：读 [最新接手](../tasks/handoff.md)、[todo](../tasks/todo.md)、[validation](validation.md)。

旧 ADR-0003/0004/0006、原 R1–R8 计划、项目/Agent 模板兼容迁移、技术栈迁移、视觉图册与历史验收只在**追溯或兼容性检查**时阅读；它们的页面、导航、角色和未实施任务不再指导当前实现。源码和当前正式方案统一使用 CodeLead 自己的领域术语。

同一规则只在一个文档维护；其他文件以链接引用。仍有效的安全/身份/持久化约束不得因为页面重设计而删除；历史证明不代表当前通过。
