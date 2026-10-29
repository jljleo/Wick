# Implementation Plan: pi-browser-runtime

## Overview

依据已批准的 `docs/pi-browser-runtime-spec.md`，将现有驻留 Pi Agent 接入本地 browser-worker。复用现有工具、运行事件、SQLite 与 `events:get`，只增加 `browser_exec` 和可选浏览器事件元数据，不实现群聊、卡片、Docker 或通用调度。

## Architecture Decisions

- 每个 Agent 使用 AgentId 作为 WorkerId，browser-worker 随驻留 session 创建和关闭，首次工具执行才启动本地资源。
- 宿主生成 ExecutionId；工具只接受 session、code、timeoutMs，AbortSignal 只取消当前执行。
- 工具结果以有界 JSON 返回 Pi；开始/结束事件只带有界摘要、身份、outcome 和截图相对引用。
- 现有 `AgentEvent` 增加可选 `browser` 字段，沿用 resident 协议、持久化和 IPC，不增加第二套通道。
- Browser Use 安装位置由 Electron 组合根传入；测试可注入受控 worker，不经过 renderer 或模型。

## Task List

### Phase 1: 工具与事件契约

- [x] Task 1: 用失败测试定义 `browser_exec`、结构化结果、取消和 started/finished 事件。
- [x] Task 2: 实现工具适配并扩展现有事件 schema，保持旧事件兼容。

### Checkpoint: 受控工具闭环

- [x] `fauxProvider` 回放能看到工具结果，事件身份与取消行为通过聚焦测试。

### Phase 2: Pi 与宿主生命周期

- [x] Task 3: 在 `openPiSession` 注册工具、绑定当前 turn 事件并关闭 worker。
- [x] Task 4: 从 Electron 组合根传递固定安装位置，验证 resident、SQLite 与 IPC DTO。

### Checkpoint: 应用内闭环

- [x] 聚焦测试、现有 Pi/IPC 测试、类型检查与构建通过。

### Phase 3: 真实验证与文档

- [ ] Task 5: 用受控 Pi 工具回放驱动真实本地 worker 和合成网页。
- [ ] Task 6: 更新验证与架构状态，完成全量检查、缺陷复核和原子提交。

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| 工具迟到事件写入下一 turn | 身份与卡片状态错配 | 当前 turn 观察者绑定、结束后清理、变异回归 |
| 取消 Pi 未取消浏览器 | 后台继续写文件或访问网页 | AbortSignal 映射 ExecutionId，取消与后续执行测试 |
| utility process 路径与打包路径不同 | 生产找不到锁定 Browser Use | Electron 组合根显式传安装位置，构建检查 |
| 完整输出复制到事件 | 历史膨胀、IM 噪声与敏感信息扩散 | 完整输出只回工具，事件只保存有界摘要和元数据 |
| 关闭顺序遗留浏览器 | daemon/Chromium 泄漏 | session close 等待活动 turn 后关闭 worker，真实 PID 检查 |

## Open Questions

无阻塞问题。截图查看与群聊消费留给 `group-workspace`。
