# 05: `IslandSurfaceProjector` 纯函数三层投影与逐条已读引擎

**What to build:** 用单一纯函数 `IslandSurfaceProjector` 统一取代现有 `delivery-observer.ts` 与 `island-machine.ts` 的表面优先级判定，废除“主窗可见即清空所有未读”的旧规则改为**逐条已读追踪**，实现 10 级优先级压制、同 `taskId` 的 `delivery + offer` 复合单卡合并、失效即撤与三层容量队列投影（`focusCard` + `pendingCount` + `groupedQueue: { approvals, deliveries, offers }`），并经声明式 `.strict()` IPC 接入 `DualWindowController` 与 `HostApp`。

**Blocked by:** 02 (`ProactivityModule` 核心域、`v9 → v10` 增量迁移与门禁记账底座)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned**: `src/electron/island-projector.ts`（新建纯函数 `projectIslandSurface` 与逐条已读辅助）、`src/electron/island-machine.ts`（保留几何/拖拽/点击穿透纯函数，表面优先级统一委托或并入 `IslandSurfaceProjector` 并新增 `'offer'` 表面）、`src/electron/delivery-observer.ts`（迁移/收口到 `IslandSurfaceProjector`，清理旧 `mainVisible` 一刀切清空）、`src/electron/window-topology.ts`（`CompanionWindowState` 接入 `projection` 与 `offer` 交互表面）、`src/electron/ipc-manifest.ts` / `src/electron/ipc-actions.ts` / `src/electron/host-app.ts`（仅 `companion:*` 逐条已读、聚焦任务追踪、`refine` 预填与投影同步）、`test/island-projector.test.ts`、`test/web-and-delivery.pbt.test.ts`、`test/companion-window.test.ts`、`test/window-topology.test.ts`。
- **Untouched**: `src/core/proactivity-module.ts`、`src/storage/*`、`src/mcp/*`、`src/renderer/workbench/*`。

**Canonical contracts (when shared across tickets):**
```ts
// src/electron/island-projector.ts (pure function, zero Electron imports)
export type IslandSurface =
  | 'desktop_control' | 'stealth' | 'voice_listening' | 'drop_zone'
  | 'input' | 'approval' | 'delivery' | 'offer' | 'live_tasks' | 'hover_peek' | 'idle';

export type IslandFocusCard =
  | { kind: 'approval'; taskId: string; title: string; summary: string; interventionKey: string }
  | { kind: 'delivery'; taskId: string; title: string; summary: string; status: TaskStatus; reviewRequired: boolean; mergedOffer?: ProjectedOfferCard | null }
  | { kind: 'offer'; offer: ProjectedOfferCard };

export type IslandGroupedQueue = {
  approvals: Array<Extract<IslandFocusCard, { kind: 'approval' }>>;
  deliveries: Array<Extract<IslandFocusCard, { kind: 'delivery' }>>;
  offers: ProjectedOfferCard[]; // excludes offers already merged into a delivery card
};

export type IslandProjection = {
  surface: IslandSurface;
  priority: number;
  focusCard: IslandFocusCard | null;
  pendingCount: number;        // total actionable items across approvals + deliveries + unmerged offers
  overflowCount: number;       // Math.max(0, pendingCount - (focusCard ? 1 : 0))
  groupedQueue: IslandGroupedQueue;
};

export function projectIslandSurface(input: IslandProjectorInput): IslandProjection;

// CompanionWindowState extension in src/electron/window-topology.ts
// projection: IslandProjection
// refineOfferContext?: { offerId: string; title: string; reason: string; actionLabel?: string } | null
// IPC in src/electron/ipc-manifest.ts (.strict()):
// companion:delivery:ack ({ taskId: uuid }) -> CompanionWindowState
// companion:focus-task:set ({ taskId: uuid | null }) -> void
// companion:offer:collapse ({ offerId: uuid }) -> CompanionWindowState
```

- [ ] **严格 10 级优先级压制（单测 + PBT）**：`desktop_control` > `stealth` > `voice_listening / drop_zone` > `input` > `approval` > `delivery` > `offer` > `live_tasks` > `hover_peek` > `idle`；在任何随机输入组合下，`desktop_control`、`stealth`、`voice_listening`、`drop_zone`、`input` 与 `approval` 绝对压制 `offer` 与 `delivery`。
- [ ] **逐条已读取代 `mainVisible` 一刀切**：主工作台可见且停留在任务 A 时，后台任务 B 终态仍进入未读 `deliveries` 队列；仅当主窗聚焦到任务 B、或显式调用 `companion:delivery:ack({ taskId: B })` 后，任务 B 才标为已读，不影响任务 C。
- [ ] **同源 `delivery + offer` 复合单卡与失效即撤**：同一 `taskId` 同时存在未读 `delivery` 与活跃 `offer` 时，合并为 1 张 `delivery` 优先级复合卡（`mergedOffer` 非空），`pendingCount` 只计 1 项且该 `offer` 不在 `groupedQueue.offers` 重复出现；当 `offer` 被撤回/过期或 `delivery` 被确认已读时，下一次投影自动收敛且零残留。
- [ ] **自动轻收不丢队列**：调用 `companion:offer:collapse({ offerId })`（对应 12 秒无悬停轻收或用户忽略）仅收起第 1 层自动弹出（`surface` 退回 `live_tasks`/`idle`），**不修改 `proactive_mutes`、不从 `groupedQueue.offers` 删除、且保持 `pendingCount > 0`** 供顶边轻数量徽标展示。
- [ ] **纯函数零副作用与向后兼容**：`island-projector.ts` 零 `electron` / `fs` / 模块级可变状态；既有 `window-topology.test.ts`、`companion-window.test.ts`、`web-and-delivery.pbt.test.ts` 与 `electron-ipc-channels.test.ts` 全部通过。
- [ ] Verification commands pass:
  - `npm run check`
  - `node --test test/island-projector.test.ts test/web-and-delivery.pbt.test.ts test/companion-window.test.ts test/window-topology.test.ts test/electron-ipc-channels.test.ts`
