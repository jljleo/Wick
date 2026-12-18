# 01 · 让交办回执可重放

目标是让 Workbench 的返回值、语音和历史卡片使用同一批交办事实。保留当前请求去重、前后台分工和主会话失败时的错误语义。

## 拟议做法

1. 沿用 [Workbench](../../../src/core/workbench.ts) 的会话校验和 `turnByRequestId`。同一主会话、同一 requestId、正文和附件一致才允许重放。命中已结束的 Run 直接按 ID 读取，不等待此会话后来发起的另一轮。仍在执行时沿用等待机制，完成后用 `turn(sessionId, runId)` 查当轮。
2. 在现有主会话交办事件旁追加结构化回执，复用 `agent_events`。每次交办由宿主产生一个 dispatchId，逐项关联目标 taskId、sessionId 和可确认的目标 runId。记录接收结果和必要的脱敏原因，不复制原始提示、附件或凭据。回执不生成第二张交办卡片。仅宿主可以写入，拒绝 Worker 伪造交办或回执。
3. 新建仍在事务内创建会话和交办记录，提交后逐项调度。续接先校验目标，复用已有准备与提交后调度机制，避免执行已开始却没有交办关联。改派保留原目标 Run 用于核验取消资格，另记新目标；按原交办关联，不能归给最近一次无关的主会话 Run。改派不能增加原请求当时的派发数。
4. 调度器返回接收凭据只证明“已交办”。[调度器](../../../src/core/execution-scheduler.ts) 后续仍要等待执行进程就绪。调度前或调度本身明确失败记“未能启动”；已接收后执行失败记在 Run 上。遇到崩溃或回执写入失败，缺证据的项显示“未确认”，禁止据此重发或清除已接收的 Run。
5. 按主会话和发起 Run 查全当轮交办，按 dispatchId 和目标逐项合并。历史卡片批量关联当前页回执。移除 `#homeDispatched` 和对应淘汰逻辑，保留只用于本轮输入的 `#homeInputs`。原派发 ID 列表保留已派发对象的兼容语义，不能用数组长度推断成功。旧事件可恢复对象，无法确认是否接收时保留未知。
6. Main 工具结果、HomeCoordinator 和 VoiceCoordinator 共用逐项结果。直答仍返回本轮原回复；混合新建与续接、部分失败、全部失败和未知分别表述。历史卡片保留当前状态与原有操作，对失败或未知补充当时的交办结果。继续使用现有 HomeDetail 返回路径。

## 文件范围

- [执行与回执](../../../src/core/workbench.ts)、[工具契约](../../../src/core/agent-contract.ts)、[交办工具](../../../src/core/home-orchestration-tools.ts)。
- 存储的 [domain](../../../src/storage/domain.ts)、[agent-store](../../../src/storage/agent-store.ts)、[workspace-view](../../../src/storage/workspace-view.ts)、[workspace-contract](../../../src/storage/workspace-contract.ts) 和[数据字典](../../../docs/data-dictionary.md)。
- [HomeCoordinator](../../../src/electron/home-coordinator.ts)、[VoiceCoordinator](../../../src/electron/voice-coordinator.ts)、[历史卡片](../../../src/renderer/workbench/HomeTaskRefCard.tsx)。不改变 IPC 入参，保留原操作权限。

## 先写的回归

- 在 [chat-lifecycle](../../../test/chat-lifecycle.test.ts) 和 [voice-coordinator](../../../test/voice-coordinator.test.ts) 串起真实 Workbench、临时数据库、模拟执行与语音输出。两项中一项未生成 Run 时，明确报一项已交办、一项未启动。覆盖全部失败、调度返回后执行失败、直接回复、同轮多批和续接。
- [workspace](../../../test/workspace.test.ts) 与 [workspace-store](../../../test/workspace-store.test.ts) 覆盖重开数据库、旧事件、100 轮与 1,000 条历史之外的原请求、同 ID 异内容 409、调度抛错、回执落盘失败、改派时主会话已进入新轮。断言没有重复执行、永久 running 或附件泄漏。保留已删除对象的历史提示。
- [契约](../../../test/contracts.test.ts)、[IPC](../../../test/electron-ipc.test.ts) 与 [工作台](../../../test/ui/workbench.test.tsx) 覆盖来源校验、旧卡片、当前状态变化及出错后的操作。定向测试通过后执行 `npm run smoke:voice`，模拟语音结果与真实播报分开记录。
