# 03 · 待办身份由宿主统一生成

在 02 的会话快照稳定后实施。只收拢待办的身份判定，保留现有审批权限、等待状态机和双窗交互。

## 拟议做法

1. 在宿主可复用的纯逻辑中集中定义一条规则，放在现有存储契约旁。以实际 sessionId 隔离，区分方案、问题、授权、结果核对。方案按 planId 和修订号，问题按请求 ID，授权按审批 ID，结果核对按对应 Run。会话归属由宿主提供。保留 taskId 用于兼容导航与权限核验。
2. 实时等待、持久化待办、恢复合并、回退投影、未读判断使用同一逻辑。两份快照匹配同一事项时只展示一条。排序仍按实时 arrivalSeq、恢复事件原始时间和稳定次序处理。兼容窗口逻辑显式传递归属，消除从展示键拆出 taskId 的依赖。
3. 宿主在会话待办快照和灵动岛投影中下发一致的标识。Renderer 按标识关联详情、焦点、草稿与授权选项，不再拼键或解析格式。两窗同步暂时缺详情时不得把动作落到其他待办。保留手动翻页和锁定当前卡片的防误点行为。
4. 用户提交仍走现有严格契约。主进程校验归属、版本、是否仍待处理和实际可选授权范围。旧版、重复或跨会话回答拒绝执行。Plan 与 Input 沿用原恢复规则，高危 Approval 仍要求有效的实时等待，重启不得复活授权。

## 文件范围

- [等待协调](../../../src/core/intervention-coordinator.ts)、[持久化待办](../../../src/storage/agent-store.ts)、[会话投影](../../../src/storage/workspace-view.ts)、[快照契约](../../../src/storage/workspace-contract.ts)。
- [岛投影](../../../src/electron/island-projector.ts)、[窗口状态](../../../src/electron/window-topology.ts)、[宿主接线](../../../src/electron/host-app.ts)。
- [前端状态](../../../src/renderer/store/app-store.ts)、[灵动岛](../../../src/renderer/companion/IslandApprovalCard.tsx)、[工作台](../../../src/renderer/workbench/InterventionPanel.tsx) 和 [测试桥接](../../../test/ui/helpers/fake-bridge.ts)。保留 Renderer 与 core 隔离，不新增运行时跨层引用。

## 先写的回归

- [chat-lifecycle](../../../test/chat-lifecycle.test.ts)、[workspace](../../../test/workspace.test.ts)、[岛投影](../../../test/island-projector.test.ts) 和 [窗口状态](../../../test/window-topology.test.ts) 覆盖同一待办实时与恢复一致、旧任务下两个会话使用相同业务 ID、同方案换版、重复作答、乱序处理与旧键兼容。
- [岛卡片](../../../test/ui/island-cards.test.tsx) 和 [工作台](../../../test/ui/workbench.test.tsx) 覆盖手动翻页、新到待办不抢焦点、草稿不串会话、长期授权不沿用、失效卡片不可误操作。保留默认“批准本次”和切换后“确认长期授权”的断言。
- 复跑 [等待协调模型](../../../test/intervention-coordinator.tear.ts)、[窗口模型](../../../test/window-topology.tear.ts) 与 [投影属性测试](../../../test/web-and-delivery.pbt.test.ts)。按 [审批验证路径](../../../.agents/skills/verify/features/approval-delivery.md) 在 960×640 下串行验证 workbench 深浅主题，检查控制台、焦点、卡片和实际截图。
