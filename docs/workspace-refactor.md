# 工作区重构与迁移历史

> **状态：历史（2026-11-02 至 2026-11-11）**。本文不再要求执行 v5→v6 原位迁移，也不定义当前项目、Agent Definition、Manager 或委派能力。当前产品、协议和 schema 分别以 [Browser Agent 首版规格](browser-task-first-spec.md)、[任务工作区规格](group-workspace-spec.md) 和[数据字典](data-dictionary.md)为准。

## 旧方案为何退出

早期方案试图把旧 Agent 数据迁移成 Task、Agent Definition、Participant、领域角色和委派链。该方向会保留项目、模板和父子 Session 的复杂度，却尚未证明它们能帮助首版跑通网页任务。

2026-11-11 用户确认当前任务均为开发假数据，没有旧任务需要保留，因此首版改为：

- 使用全新 schema v8；
- 每个 Task 原子创建一个固定内置 Browser Agent Session；
- 不迁移旧项目、模板、Manager、委派、Task Group 或运行记录；
- 遇到非空旧结构或未知版本时拒绝打开并保留原文件，不自动覆盖或降级。

旧的首页、多 Agent 工作区、Definition 快照、`request_agent`、父子委派、让槽和多实例迁移方案已由 [ADR-0008](adr/0008-supervised-browser-workbench.md) 取代；具体旧正文只从 Git 历史追溯。

## 仍保留的通用原则

- `Task`、`Session` 和 `Run` 保持独立身份；消息、事件、人工请求、截图和用量必须重新核对归属。
- 状态变化先确认真实进程已停止，再归档或删除；未知结果先重读对象，不自动重放。
- 升级、修复或重建任务库不得删除 `data/pi/settings.json`、`data/pi/auth.json`、模型、Thinking、供应商或认证状态。
- 本地 Browser Python 不是沙箱；独立 Profile、工作目录和最小环境只限制资源路由，不提供系统级隔离。
- 未来若重新引入项目、迁移或多 Agent，必须先有真实需求、单独规格、迁移方案、权限边界和回滚验证，不能复用本历史文件作为授权。
