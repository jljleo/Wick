# Implementation Plan: goal-contract 草稿确认与版本锁定

## Overview

依据已审阅的 `docs/goal-contract-spec.md`，交付无 Electron、SQLite、Pi、文件或网络依赖的纯 TypeScript 契约。唯一生产入口接收显式确认命令和调用方领域校验器，输出拒绝、校验器异常、已确认或未改变的明确结果。

## Architecture Decisions

- 使用 Zod 严格 schema 校验命令、GoalDraft 和传入的前一 GoalSpec；未知顶层字段、非 JSON 数据和非有限数值在边界拒绝。
- 领域校验器接收已解析草稿，返回解析后的领域输入/验收配置或正常业务问题；异常单独返回 `validator_error`，不视为有效或普通冲突。
- 锁定内容使用递归键排序 JSON 和 SHA-256；GoalId、版本、确认时间不进入内容哈希。
- 输出使用结构化克隆和递归 `Object.freeze`，同时保证引用脱离和运行时不可变。
- 版本函数只核对基准；持久化事务、操作者授权、附件内容核验和插件信任不属于本片。

## Concrete Input Limits

| 输入 | 上限 |
| --- | --- |
| schemaVersion | 仅 1 |
| GoalId / ProjectId | UUID；ProjectId 复用既有品牌 schema |
| intent | trim 后 1～20,000 字符 |
| baseVersion / GoalSpec version | 整数，0 / 1～1,000,000 |
| pluginId | trim 后 1～128 字符 |
| pluginVersion | trim 后 1～64 字符；禁止大小写不敏感的 latest |
| attachments | 最多 64 项；名称 1～256 字符；SHA-256 为 64 位小写十六进制 |
| attachment bytes | 安全正整数，最多 1 TiB（1,099,511,627,776） |
| maxCandidates | 整数 1～100,000 |
| maxDurationMs | 整数 1～86,400,000（24 小时） |
| domainInput / acceptanceConfig | 各序列化后最多 100,000 字符，嵌套深度最多 16 |
| JSON 值 | 对象每键最多 256 个属性、数组最多 1,000 项、字符串最多 10,000 字符；仅普通对象和 JSON 原始值 |
| confirmedAt | ISO 日期时间字符串，最多 64 字符 |

超过限制、运行时对象、循环引用、函数、undefined、BigInt、Date、Map、Set、NaN 和 Infinity 均拒绝。数组顺序与字符串内容不规范化改写。

## Task List

1. 结构边界与首次确认：严格输入、问题分类、缺少校验器、正常冲突和异常、明确确认命令。
2. 内容身份与版本：固定规范化文本和摘要、重复确认、n+1、过期基准和不同 Goal 冲突。
3. 不可变性与交付：原输入脱离引用、嵌套冻结、拒绝变异回归、完整检查和文档。

## Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| Zod 解析或领域转换重新引入非 JSON 值 | 对领域输出再次执行 JSON 边界检查 |
| 只冻结顶层或保留嵌套引用 | 修改原嵌套输入和直接修改输出的双向回归 |
| 哈希把记录身份混入内容 | 固定规范化文本、固定摘要及 GoalId/时间独立测试 |
| 把纯函数版本检查误认为并发安全 | 规格与验证文档明确不包含数据库事务或重启恢复 |

## Open Questions

无。首个真实验证领域、数据库、IPC 和 UI 仍需后续分别审阅。
