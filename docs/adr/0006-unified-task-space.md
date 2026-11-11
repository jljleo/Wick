# ADR-0006：统一任务空间与自适应 Agent 卡片

**状态**：已接受（多 Agent 任务空间）；导航部分由 [ADR-0007](0007-task-space-first-navigation.md) 替代
**日期**：2026-11-09
**替代**：ADR-0004 中的“首页 B 活跃监视台 + 独立任务页”两个一级入口；沿用该 ADR 中真实状态、待办来源与安全约束。

## 决定

- 一级入口最初设计为“全部工作 → 任务空间”；该导航已由 ADR-0007 替代。同一 Task 可有多个 Browser Agent 卡片，任务对话、澄清、计划、审批和成果仍按 Task 归属。
- 卡片默认自适应排列并可调整顺序/聚焦，不将 Grid/Canvas/Focus 设计成三个必选模式。
- Agent Definition（模板）、Agent Instance（参与实例）、Pi Session 和 Browser Session 必须区分；一个任务可有多个来自同一模板的实例（后续需要存储升级）。
- 新任务流程维持现有项目、模型、Thinking、自然语言 Composer、创建/发送/首次授权行为。
- 主 UI 使用 Radix-compatible shadcn/ui；Dockview 仅用于 Agent 聚焦检查面板；Pi SDK/Browser Use CLI/Chromium 延续。
- UI 卡片数量不代表底层已经并行执行；有界并发、CDP 多预览和人工接管需另行分片实现与验收。

## 决策理由与代价

用户明确认可统一任务空间交互原型，要求取消重复导航和人工三模式切换。改造涉及既有任务页、详情弹窗与新入口；必须保证历史数据/群聊/审批/静态截图/权限不回归。ADR-0004 保留历史，原先的 UI 截图/测试不得充当新版验收。

完整依赖、非目标、示例及验收见[计划](../unified-task-space-plan.md)，当前导航决策见 [ADR-0007](0007-task-space-first-navigation.md)，当前状态见[todo](../../tasks/todo.md)，需求增量见[REQ-026～028](../requirements.md#req-026)。
