# v5→v6 数据迁移与既有运行兼容性

> 本文保留 2026-11-02 工作区重构中**仍有效的跨版本兼容要求**；原首页 A / 独立任务页与 R1–R8 排期已被 [ADR-0006](adr/0006-unified-task-space.md) 和 [新计划](unified-task-space-plan.md) 替代。完整原文从 Git 历史追溯。当前协议见 [group-workspace-spec](group-workspace-spec.md)，真实 Schema 见 [data-dictionary](data-dictionary.md)。

## 存储与恢复

- v5→v6 须在事务中新增 Definition/Task/Participant/Usage 结构；每个旧 Agent 建立同 ID 的 Task 和首个参与会话。旧 sessionId、JSONL、消息、turn、requestId、planId/revision、executionId 和截图引用不得改写或复制。
- 保留 `agents/<旧ID>/browser` 等现有 Profile 与日志路径；升级不得自动启动推理/浏览器，也不得替旧任务回答待办。
- 数据升级失败完整回滚，重复打开幂等；迁移后的库不通过直接降低 `user_version` 回退，需使用升级前备份副本。更早 manager/taskGroups 历史不自动猜作新可执行任务。
- 新 Task / 默认首 Session 原子创建，身份独立；Definition 编辑只影响以后创建的参与 Session，既有 Participant 保存加入时的配置快照。
- 后续同 Task 同 Definition 的多个独立 Agent Instance **另需 Schema 与并发协议迁移**；不得直接移除旧唯一性约束并称已有数据完成兼容。

## 执行与权限

- 宿主负责 taskId、sessionId、definitionId、requestId 的归属与拒绝；同任务默认通用 Agent，领域/Manager 按需委派，Manager 默认无 Browser Tool。
- `request_agent` 只能选宿主允许的配置；有界循环/深度/调用次数。父等待子时停止推理计时，全部等待人工可让别的任务占用单执行槽，恢复必须再次取得资格。
- 暂停、取消、退出作用于正在活动的委派链，真正停止后才能介入；崩溃后不自动续跑、重放未知结果或跨任务响应。
- Skills 从宿主管理的有限目录通过 ID 读取；模型不能提供任意安装脚本、路径或工具权限。Browser Worker 独立 Profile 不是 OS 沙箱，完整 Python 仍有系统用户权限。

## 用量与验证

- SDK 的 assistant entry 可能在 `message_end` 之后持久化；应在 `turn_end` 与 `prompt finally` 从已落盘 entry 提取用量，按 sessionId+entryId 去重；不能使用上一条 leafId 或把 sessionStats 当每轮增量相加。
- 失败/取消亦计数；任务删除后保留历史用量，缺失明确标注，金额不冒充供应商账单。
- 验证真实旧库迁移仅用**已备份副本**，逐项核对旧身份、JSONL、Browser Profile、人工请求、截图、恢复门禁、幂等和故障回滚。既往执行证据见 [validation](validation.md)，当前完成/缺口只看 [todo](../tasks/todo.md)。
