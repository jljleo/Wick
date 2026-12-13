# Ticket 03 — 会话认知 Tool、`runtimeContext` 注入与控制面推理适配器

Status: ready-for-agent
Blocked by: 02
Spec: [spec.md](../spec.md)

## Goal

把 `CognitionModule` 接入 `Workbench`、`PiSession` 与 `PiHost` 控制面：
1. 让主对话模型在正常回答轮次顺手调用受控认知 Tool `manage_memory`（即时生效，无需宿主正则硬猜口语）；
2. 在每轮发送前把 `buildTurnContext()` 精简条件认知安全注入 `runtimeContext`（严守 4,000 码点总上限、绝不写进 `session.jsonl`）；
3. 通过现有 `pi-control-worker.ts` 提供轻量单次 JSON 推理适配器（`ModelInferencePort`），并将后台 Dreamer 的 Token 独立记入 `usage_records`。

## Owned files

- `src/core/agent-contract.ts`（修改：`peerActionSchema` / `peerResultSchema` 新增 `kind: 'cognition'`）
- `src/core/task-interaction.ts`（修改：新增 `createCognitionTools`，维持 Pi SDK 5 文件白名单不扩张）
- `src/pi/pi-session.ts`（修改：为 `home` 及可选 `task` 角色挂载 `manage_memory` 工具，明确系统提示词禁止把网页/翻译/选区摘录或自身复述写入记忆）
- `src/core/workbench.ts`（修改：可选注入 `CognitionModule`；处理 `peerAction.kind === 'cognition'`；在 `#homeRuntimeContext` / `#taskRuntimeContext` 中按剩余码点预算拼入 `buildTurnContext`）
- `src/pi/pi-contract.ts`、`src/pi/pi-control-worker.ts`、`src/pi/pi-host.ts`（修改：控制面新增 `complete_json` 单次结构化推理原语与 `ModelInferencePort` 工厂）
- `test/cognition-integration.test.ts`（新建）

## Inline Contracts

### `peerActionSchema` / `peerResultSchema` 扩展（`src/core/agent-contract.ts`）

```ts
// peerActionSchema 新增分支
z.object({ kind: z.literal('cognition'), command: cognitionActionSchema }).strict()

// peerResultSchema 新增分支
z.object({
  kind: z.literal('cognition'),
  ok: z.boolean(),
  message: z.string().max(400),
  itemId: z.uuid().optional(),
  version: z.number().int().min(1).optional(),
}).strict()
```

### 控制面单次结构化推理（`src/pi/pi-contract.ts`）

```ts
// piWorkerInputSchema 新增分支
z.object({
  kind: z.literal('complete_json'),
  directory: z.string(),
  provider: z.string().min(1).max(160),
  model: z.string().min(1).max(200),
  thinkingLevel: thinkingLevelSchema.default('low'),
  systemPrompt: z.string().min(1).max(8000),
  userPrompt: z.string().min(1).max(32000),
}).strict()

// piWorkerOutputSchema 新增分支
z.object({
  kind: z.literal('complete_result'),
  rawText: z.string().max(64000),
  usage: z.object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
  }).strict().optional(),
}).strict()
```

### `runtimeContext` 码点总预算护栏（`src/core/workbench.ts`）

- `agent-protocol.ts` 中 `runtimeContext` 硬上限为 **4,000 Unicode 码点**；
- 拼装顺序：`既有任务/桌面上下文` 优先保留，剩余空间分配给 `CognitionModule.buildTurnContext({ maxCodePoints: Math.min(700, remaining) })`；若剩余空间 `< 80` 码点，整块省略认知上下文（绝不触发协议 4,001 码点拒绝错误）。

## Acceptance Criteria

- [x] **A03-1 (`src/core/agent-contract.ts` & `src/core/task-interaction.ts`)**：`manage_memory` 工具入参与返回经 Zod `.strict()` 校验；`npm run check:pi-sdk` 保持通过（不新增直接导入 Pi SDK 的文件）。
- [x] **A03-2 (`src/core/workbench.ts`)**：`peerAction.kind === 'cognition'` 直接委派至 `CognitionModule.applyUserAction()`，并将 `sessionId` / `turnId` 作为 `evidenceRef` 补齐；未注入 `CognitionModule` 时返回明确受控错误而不崩溃。
- [x] **A03-3 (`src/core/workbench.ts` & `src/pi/pi-session.ts`)**：`buildTurnContext()` 产物仅通过 `runtimeContext` 注入当轮模型输入，**绝不写入 `session.jsonl`**；当桌面上下文已占 3,600 码点时自动收窄或省略认知段，最终 `runtimeContext` 始终 `<= 4000` 码点。
- [x] **A03-4 (`src/pi/pi-session.ts`)**：系统指令明确约束 `manage_memory` 仅用于用户明确表达的长期/临时偏好、纠正、撤回或关注安排，严禁将翻译原文、网页摘录、选区内容或助手复述写入。
- [x] **A03-5 (`src/pi/pi-contract.ts` / `pi-control-worker.ts` / `pi-host.ts`)**：控制面 `complete_json` 支持 `AbortSignal` 取消、不污染任何对话 `session.jsonl`、且在返回 `usage` 时由宿主以独立标识（`session_id = 'cognition:dreamer'`）记入 `usage_records`。
- [x] **A03-6 (`test/cognition-integration.test.ts`)**：使用模拟 Pi 响应端验证「对话写入 → 下轮注入生效 → L1 撤回后同会话带撤销声明且重启不复生 → 4,000 码点预算保护 → Dreamer 控制面记账」全链；运行 `node --test test/cognition-integration.test.ts test/pi-session.test.ts test/chat-lifecycle.test.ts` 与 `npm run check` 全绿。

## Verification Evidence

| Item ID | Automated test / command | Result | Date |
| --- | --- | --- | --- |
| A03-1..A03-6 | `node --test test/cognition-integration.test.ts test/pi-session.test.ts test/chat-lifecycle.test.ts` → 51/51 通过；`npm run check` 全通过（含 `check:pi-sdk` 5 文件白名单）。真实 faux SDK 验证 `manage_memory` 工具注册与 peer `cognition` 契约、系统提示词禁止摘录/复述入库、`runtimeContext` 仅投影不写 `session.jsonl`；Workbench 端验证对话写入即时生效、下轮注入、未注入模块时受控错误、3600/3970 码点下认知段收窄或省略且始终 ≤ 4000；`completePiJson` 与 `PiHost.modelInferencePort` 返回用量并以 `session_id = cognition:dreamer` 记入 `usage_records`，AbortSignal 取消后不记账；翻译/网页摘录轮次经真实 faux SDK 回放不产生任何宿主自动认知写入；后台 Task 轮次被拒绝写入且 Task 工具集不含 manage_memory；manage_memory 参数表接受 track_attention.summary。 | 2026-12-13 |

## Comments
