# 规格与工单

Wick 用 GitHub Issues 管理正式规格、拆分票、依赖和状态。目标仓库为 `jljleo/GoalLead`，通过 `gh` 操作。里程碑方向和延期债务见[路线](../../tasks/todo.md)。

## 从规格到交付

1. **查重**　先核对目标仓库和现有 Issue。已有规格在原记录上补充，避免重复建票。仅讨论或本地整理时保留草稿，获得发布授权后再写入 GitHub。
2. **规格**　父 Issue 写清用户场景、已确认约束、验收条件、非目标和待决项。区分实验观察与正式决策。
3. **拆分**　每张子 Issue 写明范围、允许改动的文件、依赖、先写的回归用例及验证命令。涉及 [TEAR](../../.agents/skills/tear/SKILL.md) 时写明待验证的行为约束，将需要增改的模型或属性测试文件列入范围。用 GitHub 子事项表示归属，用阻塞关系表示顺序。不可用时在正文写 `Part of #编号` 和 `Blocked by #编号`。
4. **实施**　核对[分流标签](triage-labels.md)、未关闭的阻塞项和验收条件。按票验证，记录变更范围、命令、结果、证据和未覆盖项。自动化通过与人工验收分开记录。

## 常用查询

在仓库根目录运行，写入前核对 `nameWithOwner`，避免误操作上游仓库。

```sh
gh repo view --json nameWithOwner
gh issue list --repo jljleo/GoalLead --state open --json number,title,labels
gh issue view <编号> --repo jljleo/GoalLead --json number,title,body,labels,comments,blockedBy
```

历史 `.scratch/` 材料可保留作参考。已有 GitHub Issue 时以该 Issue 为准，不在本地另记状态。迁移已有材料时先查重并保留原始验收条件。
