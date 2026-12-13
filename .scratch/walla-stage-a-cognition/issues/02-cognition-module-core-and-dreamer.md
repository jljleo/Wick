# Ticket 02 — `CognitionModule` 深度内核与 `Dreamer` 空闲整理引擎

Status: ready-for-agent
Blocked by: 01
Spec: [spec.md](../spec.md)

## Goal

在 `src/core/` 实现零 Electron 依赖的深度模块 `CognitionModule`，对外仅暴露 4 个高杠杆接口（`buildTurnContext`、`applyUserAction`、`inspect`、`consolidate`），把优先级排序、码点预算、CAS 并发控制、墓碑防复生、L1 撤销声明与 `Dreamer` 增量整理全数藏在接缝背后，并通过接口级黑盒测试完全验证。

## Owned files

- `src/core/cognition-contract.ts`（新建：全部导出类型、Zod schema 与 3 个真实外部 Port 定义）
- `src/core/cognition-module.ts`（新建：`CognitionModule` 实现 + 内部 `Dreamer` 增量整理与防复生校验）
- `test/cognition-module.test.ts`（新建：接口级黑盒测试，使用内存 SQLite + 假时钟 + 假模型 + 假电源适配器）

## Inline Contracts

### 3 个显式 Port 接缝（仅在存在生产 + 测试双适配器处设立）

```ts
export interface ClockPort { now(): Date; }
export interface SystemPowerSnapshot {
  idleSeconds: number;
  idleState: 'active' | 'idle' | 'locked' | 'unknown';
  onBattery: boolean;
  suspended: boolean;
}
export interface SystemPowerPort {
  snapshot(): SystemPowerSnapshot;
  onInterrupt(listener: (reason: 'suspend' | 'user_active') => void): () => void;
}
export interface ModelInferencePort {
  completeJson(input: {
    systemPrompt: string;
    userPrompt: string;
    modelOverride?: PiModelSelection | null;
    signal: AbortSignal;
    usageTag: 'cognition:dreamer';
  }): Promise<{ rawText: string; usage?: { inputTokens: number; outputTokens: number; totalTokens: number } }>;
}
```

### `CognitionModule` 唯一对外接口（4 方法）

```ts
export interface CognitionModule {
  buildTurnContext(input: {
    sessionId: string;
    scopeHint?: { projectKey?: string };
    maxCodePoints?: number; // 默认 700
  }): { runtimeContextText: string | null; appliedItemIds: string[] };

  applyUserAction(cmd: CognitionActionCommand): CognitionActionResult;

  inspect(): CognitionInspectionSnapshot;

  consolidate(signal: AbortSignal, options?: { manual?: boolean }): Promise<DreamRunReport>;
}
```

### `DreamRunReport`

```ts
export type DreamRunReport = {
  status: 'skipped_disabled' | 'skipped_no_delta' | 'skipped_daily_cap' | 'skipped_power' | 'committed' | 'aborted' | 'discarded_conflict' | 'failed';
  ranAt: string;
  processedTurns: number;
  addedInferred: number;
  narrowedCount: number;
  expiredCount: number;
  discardedByTombstone: number;
  error?: string;
};
```

## Acceptance Criteria

- [x] **A02-1 (`src/core/cognition-contract.ts`)**：零导入 `electron` / `src/electron/` / `src/renderer/`；`cognitionActionSchema` 与 Dreamer 模型输出校验 schema 全部使用 Zod `.strict()`，非法输入抛出可定位的校验错误。
- [x] **A02-2 (`src/core/cognition-module.ts` · `buildTurnContext`)**：纯读零副作用；按 `temporary > explicit > inferred`（同层 `project/scene > global`）排序装配带 `[条件]` 标签的活跃偏好与关注；总输出严格不超过 `maxCodePoints`（默认 700，按 Unicode 码点计，超预算整条省略不截断半句）；当 `cognitionSettings.enabled === false` 时返回 `{ runtimeContextText: null, appliedItemIds: [] }`。
- [x] **A02-3 (`src/core/cognition-module.ts` · L1 撤销声明)**：当某 `sessionId` 下存在近期 `retraction_tombstones` 时，`buildTurnContext` 在预算内自动附带最小撤销声明（防止当前会话中助手复述继续带偏下一轮模型）。
- [x] **A02-4 (`src/core/cognition-module.ts` · `applyUserAction`)**：统一校验并执行 `remember / correct / retract / track_attention / resolve_attention`；所有用户写入自动置 `origin = 'explicit'` 并推进 `version`；`correct` / `resolve_attention` 版本冲突返回 `{ ok: false, code: 'version_conflict' }`；重复提交相同内容具备幂等性不产生重复条目。
- [x] **A02-5 (`src/core/cognition-module.ts` · `consolidate` 零空转与电源/上限门禁)**：自上次 `watermark` 无新增对话时直接返回 `skipped_no_delta` 且 `ModelInferencePort` 调用次数为 **0**；非手动触发时超出 `maxDreamsPerDay` 或电池模式且 `allowOnBattery === false` 返回对应 `skipped_*` 且 **0 模型调用**。
- [x] **A02-6 (`src/core/cognition-module.ts` · `consolidate` 收窄、墓碑防复生、CAS 与中断)**：
  - 回放「汇报催短 + 学原理要例子 + 一次性细节要求 + 明确撤回」增量样本时，产出带场景 `condition` 的 `inferred` 偏好，忽略一次性例外；
  - 命中 `retraction_tombstones` 的候选项被强制丢弃并计入 `discardedByTombstone`，绝不复生；
  - 绝不覆写 `origin = 'explicit'` 条目；整理期间若用户调用 `applyUserAction` 修改了同条目，冲突草稿被丢弃；
  - 模型推理途中 `AbortSignal` 触发时立即返回 `aborted` 且数据库与 `watermark` 零脏写。
- [x] **A02-7 (`src/core/cognition-module.ts` · `inspect`)**：返回完整只读投影（按 `explicit` / `inferred` 区分偏好并附 `evidenceRefs`、活跃 `attentions` 与 `lastDreamReport`），供「WALLA 眼中的我」直接渲染。
- [x] **A02-8 (`test/cognition-module.test.ts`)**：仅通过 `CognitionModule` 外部 4 接口编写黑盒测试（内存 SQLite + 假适配器），运行 `node --test test/cognition-module.test.ts` 与 `npm run check` 全绿。

## Verification Evidence

| Item ID | Automated test / command | Result | Date |
| --- | --- | --- | --- |
| A02-1..A02-8 | `node --test test/cognition-module.test.ts` → 23/23 通过（内存 SQLite + 假时钟/电源/模型黑盒驱动 4 个公开接口）；`npm run check` 全通过；`npm run test:tear` 的 `cognition-dreamer-invariants` 300/300（TEAR 全量 13/13、PBT 9/9）。覆盖排序优先级与码点整条省略、L1 撤销声明会话隔离/重启保留/7 天窗口、CAS 冲突与幂等、墓碑丢弃、explicit 防覆写、整理中用户改写丢弃草稿、Abort 零脏写、损坏输出 failed 不动水位线、电池/每日上限/无增量 0 模型调用、高量推测/墓碑下 Dreamer 提示词仍 ≤32000 字符；关闭认知拒绝写入、300 字符长偏好可撤回、索引墓碑不受 100 条展示上限影响、失败计入当日尝试上限、手动不占自动额度、推理途中关闭认知不提交、跨天失败/提交重置额度、按 80 条顺序分批消费且删除任务 rowid 回退后不漏读、跳过态不覆盖有效报告。 | 2026-12-13 |

## Comments
