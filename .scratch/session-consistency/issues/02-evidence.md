# 02 · 分清本轮证据和会话历史

依赖 01 提供可追溯的目标 Run。目标是让“这次更新了吗”和“之前有哪些成果”都能得到准确回答。

## 拟议做法

1. 加深 [readTaskOutcome](../../../src/storage/workspace-view.ts)，沿用已有查询。普通详情默认看最新轮；核对某次交办时使用 01 的目标会话与目标 Run。宿主校验两者归属，取该轮结论、待处理原因及事件。无法定位时明确未知，不用后来一轮代替。模型不可指定越权的 sessionId。
2. 从事件保留实际来源会话和可空 runId。按目标轮次读取相关文件、截图、命令日志，复用 [eventsForRun 与批量查询](../../../src/storage/agent-store.ts)。已有多参与会话的数据按事件实际归属处理。旧事件无 runId 只能作历史线索。
3. 保留现有最近产物清单和计数语义，清楚标为会话历史，增加本轮的独立摘要。按轮次分开再去重，同路径跨轮写入不得互相抹除；同名但不同目录不可仅按文件名合并。对外不暴露绝对路径。保留 400 字摘要、12 条引用上限，计数在截断前计算。列表不逐项加载完整历史。
4. Main 查询与守约取证共用归属规则。只有最新会话状态时应说明范围，历史文件不能自动证明本轮更新。守约显式指定文件时仍按原授权单独核对当前内容。写入事件证明发生过写入，不保证今天文件内容等于当时版本。无记录时回答“未找到本轮写入记录”。

**入口限制**　现有 [inspect_task 契约](../../../test/contracts.test.ts) 明确只允许 taskId。本轮保持该入参。普通查询标注最新轮与近期历史；主进程已持有明确交办引用或完成事件时，才按目标轮核对。守约仅绑定会话时不得声称已锁定某次交办。没有交办引用时，不承诺模型可任意点查历史轮次。若要开放这项能力，另行评审工具契约。

## 文件范围

[存储投影](../../../src/storage/workspace-view.ts)、[查询](../../../src/storage/agent-store.ts)、[结果契约](../../../src/storage/workspace-contract.ts)、[Workbench](../../../src/core/workbench.ts)、[工具契约](../../../src/core/agent-contract.ts)、[工具说明](../../../src/core/home-orchestration-tools.ts)、[守约取证](../../../src/core/proactivity-evidence.ts)。核对 [宿主](../../../src/electron/host-app.ts) 与 [调度器](../../../src/electron/proactivity-scheduler.ts) 的取证入口，避免已有浏览器待核对状态被误报为已确认。沿用存储结构，不新增文件副本。

## 先写的回归

- [home-handoff](../../../test/home-handoff.test.ts) 和 [workspace-store](../../../test/workspace-store.test.ts) 覆盖上轮有文件、本轮仅文字、第三轮后回查第一轮、同路径改写、同名异目录、空 runId、多参与会话、无执行、目标不匹配以及 500 条状态之前的本轮文件。保留 14 项计数、12 项展示与批量读取断言。
- [proactivity-host-ipc](../../../test/proactivity-host-ipc.test.ts)、[proactivity-scheduler](../../../test/proactivity-scheduler.test.ts) 覆盖守约摘要、本轮无证据、权限撤回、越界拒绝与后续轮次抢先完成。明确区分“没有可核实证据”和“确认没有更新”。
- [契约](../../../test/contracts.test.ts) 与 [阶段 B 集成](../../../test/stage-b-integration.test.ts) 验证返回字段、现有只读调用及零副作用。同步受影响的结果样例，不给模型增加身份或授权参数。
