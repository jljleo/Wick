# 04: 双适配器 `ProactiveSourceAdapter` 与只读 `MCP Server` 外部信号源

**What to build:** 落地 `ProactiveSourceAdapter` 真实双适配器架构——① 内部源适配器（`Task` 终态/阻塞、`Commitment` 到期、`SystemUnlocked`，档位 A 默认开启），② 只读 `MCP Server` 外部信号源适配器（默认关闭，用户可显式勾选最多 10 条已信任且 `readOnlyHint === true && destructiveHint !== true` 的静态只读工具、最小 15 分钟轮询节流、内容哈希去重 0 模型调用、遇 `McpDriftError` 自动暂停该源并保留待重信任态），并打通 `Commitment` 绑定只读 MCP 快照核查。

**Blocked by:** 02 (`ProactivityModule` 核心域、`v9 → v10` 增量迁移与门禁记账底座), 03 (一次性 `Commitment` 全链路、`ProactivityScheduler` 与宿主闭环)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned**: `src/core/proactivity-source.ts`（新建 `ProactiveSourceAdapter` 端口与内部源适配器）、`src/mcp/mcp-proactive-source.ts`（新建只读 MCP 外部信号源适配器，复用 `McpPool` 与 `McpConfigStore`）、`src/electron/proactivity-scheduler.ts`（接入已启用的 `ProactiveSourceAdapter` 节流轮询与只读 MCP 守约取证）、`src/electron/host-app.ts` / `src/electron/ipc-actions.ts`（校验 `mcpSources` 绑定工具必须已信任且只读）、`test/proactivity-mcp-source.test.ts`。
- **Untouched**: `src/electron/island-machine.ts`、`src/electron/delivery-observer.ts`、`src/electron/window-topology.ts`、`src/renderer/*`、`src/storage/store.ts`。

**Canonical contracts (when shared across tickets):**
```ts
// src/core/proactivity-source.ts (zero Electron / MCP SDK imports)
export type ProactiveSourcePollResult =
  | { kind: 'unchanged'; sourceId: string; contentHash: string }
  | { kind: 'facts'; sourceId: string; category: string; label: string; summary: string; contentHash: string }
  | { kind: 'paused_drift'; sourceId: string; serverId: string; reason: string }
  | { kind: 'unavailable'; sourceId: string; reason: string };

export interface ProactiveSourceAdapter {
  readonly id: string;
  readonly sourceKind: 'internal' | 'external_mcp';
  poll(input: { now: Date; signal: AbortSignal }): Promise<ProactiveSourcePollResult[]>;
}
```

- [ ] **双适配器边界与依赖隔离**：`src/core/proactivity-source.ts` 零 Electron 与 `@modelcontextprotocol/sdk` 导入；`@modelcontextprotocol/sdk` 继续严格限于 `src/mcp/`（`npm run check:ui` 通过）；内部源与只读 MCP 外源共享同一 `ProactiveSourceAdapter` 接口，无多余抽象层。
- [ ] **只读白名单强校验**：配置或启用 `mcpSources` 时，宿主校验目标 `serverId` 已启用且已信任、工具存在于已信任清单、且严格满足 `annotations.readOnlyHint === true && annotations.destructiveHint !== true`；任何写工具、未标注 `readOnlyHint` 工具或未信任服务一律返回 `400`/`403 UserError` 拒绝保存与轮询；总数超过 10 条或 `pollIntervalMinutes < 15` 拒绝。
- [ ] **确定性内容哈希去重与零空转**：当档位 A 默认 `externalMcp: false` 时，0 次 MCP 连接、0 次工具调用、0 次模型调用；启用后按 `pollIntervalMinutes` 节流，在设备非休眠态拉取并对规范化响应算 SHA-256 哈希——与上次相同直接返回 `unchanged`（**0 次模型调用**），仅哈希变化时产出 `ExternalFacts` 进入 `ProactivityModule.evaluateTrigger`。
- [ ] **Rug Pull（`McpDriftError`）自动停源**：拉取过程命中 `McpPool` 指纹漂移时，立即将该 `mcpSource.enabled` 置为 `false`（持久化写回 `data/proactivity-settings.json`）并保留该 `MCP Server` 的待重新信任标记，不静默重试、不弹窗绕过信任边界。
- [ ] **`Commitment` 只读 MCP 取证**：当一次性 `Commitment` 绑定了合规只读 MCP `entityRef` 时，到期复查经同一只读校验通道拉取快照；若服务禁用、漂移或网络失败，返回 `evidence.readable = false` 明确记为 `unverifiable`，绝不伪装已解决。
- [ ] Verification commands pass:
  - `npm run check`
  - `node --test test/mcp-capability.test.ts test/proactivity-mcp-source.test.ts test/proactivity-scheduler.test.ts`
