---
extends: [feature, bug-fix, refactoring, perf-issue, visual-parity]
when: 在 Wick 实施功能、修复缺陷、重构、优化性能或迁移界面时，只应用当前上游 playbook 中匹配的改动。
---

# Wick 开发

沿用上游任务步骤。开工先核对[工程红线](../../AGENTS.md#工程红线)、分支、差异和文件归属。改动 V2 工具循环、插话、会话或上下文管理前，先查已安装 Pi SDK 源码确认原生能力与精确缺口，避免在主进程重复实现或修补替代循环。按票实施时遵守[指定范围](wick-issues.md#按票实施)。按用户授权决定交付止点。

- **In** "Delegate code-writing" 把 TDD 写进委派要求。由同一名写入者逐项写失败用例、单跑核实原因、最小实现并复跑。仅在用户明确授权时提交。
- **In** "Plan the fix." 要求修复者先把复现固化为最小回归用例，先跑红再修。无法自动化时保留原场景、触发步骤和前后证据。
- **In** "Pin the behavior contract first." 用现有入口记录可观察行为。跨进程改动同时覆盖宿主拒绝路径。
- **In** "Capture a baseline trace" 记录版本、配置、数据和设备条件。Electron 前后两轮使用同一隔离场景，串行运行。
- **In** "Establish the baseline first" 按 [DESIGN](../../DESIGN.md) 和项目 [verify](../skills/verify/SKILL.md) 留存迁移前的深浅主题截图。
- **Replace** "Stage the commits" 保留失败与通过的证据。只在明确获准提交时按原步骤分开提交回归用例和修复。
- **Replace** "Rebase into small, ordered commits" 逐项保留验证结果。仅在获准整理提交历史时执行原步骤。
- **In** "Cite the measurement in the PR." 先把测量结果和证据路径写进本地交付说明。获准开 PR 时再附上。
- **Replace** "Run **Opening a PR**" 完成下方本地交付。若该步还要求整理提交历史，保留逐项验证。变基和开 PR 各自需要明确授权。

## 本地交付

委派时交代基线、允许改动的文件、必跑检查和授权范围。独立写入者用隔离工作区。新 worktree 不含未提交改动，若依赖前票差异，先带入所需改动并核对，或由同一写入者在原工作区串行完成。

主代理核对集成后的完整差异，按[验证与交付](../../AGENTS.md#验证与交付)复验，再按[审查约定](wick-review.md)处理适用的审阅要求。未通过或缺证据的步骤列明原因，不宣称可合并。
