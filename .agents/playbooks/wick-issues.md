---
extends: ""
when: 用户指定 Wick 的 GitHub Issue 或明确要求拟定、拆分工单时使用。
---

# Wick 工单流程

用 `gh repo view --json nameWithOwner` 核对仓库，目标为 [jljleo/Wick](https://github.com/jljleo/Wick/issues)。本地远端可能仍用旧名。发布、改票、关票均须[明确授权](../../AGENTS.md#pstack-工作流)。

只要求拟定或拆分工单时，先查重，再交付草稿。写清场景、范围、未决项、依赖和验收条件。子票注明文件归属、回归用例及命令。没有授权就停在草稿。

## 按票实施

1. 读指定票、评论、标签和阻塞关系。单票只做本票。处理父票时核对 `subIssuesSummary` 与全部子票，按需分页并核对正文中的依赖。
2. 用当前分支、已有差异、实现和实测记录判断缺口。按依赖顺序处理，报告阻塞项，继续独立工作。
3. 逐票应用 [Wick 开发](wick-development.md)，先写失败用例，再修复并运行指定检查。涉及重大结构或安全面时遵守[工程红线](../../AGENTS.md#工程红线)。
4. 复核集成差异和跨票交互。按验收条件报告基线、版本、结果、证据和缺口。未提交时用 HEAD 加差异范围标识。探索测试仅在用户明确要求时调用 [TEAR](../skills/tear/SKILL.md)。
