# 01: Vision-Only 模型目录收口与 `CapabilityHub` 看屏接管（闭环 `S02-14`）

**What to build:**
1. 全应用模型目录与选择接口统一只开放视觉模型（`supportsImage === true`），并同步精简 4 处 Composer 与 `ImageContextBar` 的非视觉降级分支（后端 `pi-session.ts` 保留 `supportsImage` 防线，绝不破坏已有 `data/pi/*` 或 `usage_records`）。
2. 将 `Workbench` 中仍直接持有的 `ScreenCapability` 运行期生命周期（暂存消耗、中止回滚、提交、截图读取、停机释放）全部收口进 `CapabilityHub`，把看屏设置/暂存/权限 IPC 在 `ipc-actions.ts` 直接路由到 `ScreenCapability`，清除 `Workbench` 纯透传壳、重复 `resolveBrowserTarget` 与无用死接口（彻底闭环 `S02-14`）。
3. 将独立持久化配置 `data/screen-settings.json` 升级至 `version: 2`（兼容读取 `version: 1`），提前落定 `autoContextEnabled`、`desktopControlEnabled`、`ephemeral` 三个开关契约供后续 Ticket 05 / 06 / 07 共用。

**Blocked by:** None (can start immediately)

**Status:** done

**Scope & file ownership:**
- **Owned files**:
  - `src/pi/pi-agent.ts`
  - `src/pi/pi-host.ts`
  - `src/screen/screen-contract.ts`
  - `src/screen/screen-preferences.ts`
  - `src/screen/screen-capability.ts`
  - `src/core/capability-hub.ts`
  - `src/core/workbench.ts`
  - `src/electron/contract.ts`
  - `src/electron/ipc-manifest.ts`
  - `src/electron/ipc-actions.ts`
  - `src/electron/preload.ts`（仅随 `IPC_MANIFEST` 保持一致）
  - `src/renderer/store/app-store.ts`（仅精简无用 `modelSupportsImage` 消费与死接口调用）
  - `src/renderer/components/ComposerModelPicker.tsx`
  - `src/renderer/components/ImageContextBar.tsx`
  - `src/renderer/workbench/PermanentChatView.tsx`
  - `src/renderer/workbench/TaskComposer.tsx`
  - `src/renderer/workbench/WorkbenchView.tsx`
  - `src/renderer/companion/IslandDrawer.tsx`
  - `test/pi-catalog-lifecycle.test.ts`、`test/pi-host.test.ts`、`test/screen-capability.test.ts`、`test/workspace.test.ts`、`test/electron-ipc-channels.test.ts`、`test/ui/screen-context.test.tsx`、`test/ui/workbench.test.tsx`、`test/ui/island-drawer.test.tsx`
- **Untouched areas (owned by parallel Tickets 02 / 04)**:
  - `src/electron/host-app.ts` 窗口壳/托盘/热键拆分（仅允许适配 `Workbench` 构造参数与 `ipc-actions` 传入 `screen` 引用，禁止修改热键/窗口壳逻辑）
  - `native/macos-helper/*`、`src/electron/macos-helper*`、`src/desktop/*`
  - `src/core/intervention-coordinator.ts`、`src/storage/domain.ts`（Ticket 03）
  - `src/renderer/settings/ScreenSettingsSection.tsx`（仅保持类型编译通过，UI 改版与 `S09-9` 归 Ticket 07）
  - `src/electron/csp.mjs`、SQLite `SCHEMA_VERSION`（保持 v8）

**Canonical contracts:**
```ts
// src/screen/screen-contract.ts
export const screenSettingsV1Schema = z.object({
  version: z.literal(1),
  ephemeral: z.boolean(),
}).strict();

export const screenSettingsSchema = z.object({
  version: z.literal(2),
  autoContextEnabled: z.boolean(),
  desktopControlEnabled: z.boolean(),
  ephemeral: z.boolean(),
}).strict();
export type ScreenSettings = z.infer<typeof screenSettingsSchema>;

export const screenSettingsPatchSchema = z.object({
  autoContextEnabled: z.boolean().optional(),
  desktopControlEnabled: z.boolean().optional(),
  ephemeral: z.boolean().optional(),
}).strict();
export type ScreenSettingsPatch = z.infer<typeof screenSettingsPatchSchema>;

// src/core/capability-hub.ts — optional hooks added to CapabilityAdapter
export type CapabilityPreparedAttachments = {
  images: PromptImage[];
  event: AgentEvent | null;
  ephemeral: boolean;
  /** Non-null only when attachments were consumed and need commit/rollback tracking. */
  consumedIds: string[];
};

export interface CapabilityAdapter {
  // ...existing members...
  prepareRunAttachments?(
    run: { session: CapabilitySession; runId: string },
    attachmentIds: string[],
    options?: { ephemeral?: boolean },
  ): Promise<CapabilityPreparedAttachments | null>;
  commitRunAttachments?(runId: string): void;
  rollbackRunAttachments?(runId: string): Promise<void>;
  shutdown?(): Promise<void> | void;
}
```
- `CapabilityHub` exposes matching aggregate methods: `prepareRunAttachments`, `commitRunAttachments`, `rollbackRunAttachments`, `shutdown`.
- `ScreenPreferences.load()` reads both `version: 1` (defaulting `autoContextEnabled: true`, `desktopControlEnabled: true`, preserving `ephemeral`) and `version: 2`, and writes `version: 2` atomically with `0o600`.
- `IPC_MANIFEST` retains backward compatibility for `setScreenSettings` accepting either full `ScreenSettings` patch fields (`autoContextEnabled?`, `desktopControlEnabled?`, `ephemeral?`) via `screenSettingsPatchSchema`; dead `getStagedImages` channel is removed across `IPC_MANIFEST` / `GoalLeadApi` / `ipc-actions.ts` / `FakeGoalLeadBridge` only after confirming zero live callers.

## Acceptance Criteria

- [x] `src/pi/pi-agent.ts`：`piCatalog()` 仅返回 `supportsImage === true` 的模型，且过滤掉视觉模型数为 `0` 的供应商；OpenAI OAuth 缓存与刷新列表同样只保留视觉模型。
- [x] `src/pi/pi-host.ts`：`selectModel()` 与 `selectTaskModel()` 拒绝非视觉模型并返回 `UserError`（`400`），且不删除或覆盖 `data/pi/auth.json`、`data/pi/settings.json` 与 `usage_records`；`src/pi/pi-session.ts` 原有后端 `supportsImage` 防线保持不变。
- [x] `src/renderer/components/ComposerModelPicker.tsx`、`ImageContextBar.tsx`、`PermanentChatView.tsx`、`TaskComposer.tsx`、`WorkbenchView.tsx`、`IslandDrawer.tsx`：移除非视觉模型禁发与「当前模型不支持视觉」降级 UI 分支；手动看屏、选窗口、粘贴、拖入与预览功能保持正常。
- [x] `src/screen/screen-contract.ts` 与 `src/screen/screen-preferences.ts`：支持 `version: 2` 契约并平滑读取既有 `version: 1` 文件（缺失新字段回退 `autoContextEnabled: true`、`desktopControlEnabled: true`），非法键被 `.strict()` 拒绝，落盘保持 `0o600` 原子写入。
- [x] `src/screen/screen-capability.ts` 与 `src/core/capability-hub.ts`（`S02-14`）：`ScreenCapability` 实现 `prepareRunAttachments` / `commitRunAttachments` / `rollbackRunAttachments` / `resolveArtifactPath` / `shutdown`；`CapabilityHub` 聚合调用且任意适配器 `shutdown` 失败仍确保其余适配器获释并抛出首个错误。
- [x] `src/core/workbench.ts`（`S02-14`）：完全移除 `#screen` 直接字段、`#stagedRuns`、`#screenEvents` 及 10 个看屏纯透传方法；Run 启动/中止/完成/取消排队/截图读取/`shutdown()` 全量经由 `CapabilityHub` 完成，且不回归暂存回滚与 inode 隔离删除。
- [x] `src/electron/ipc-actions.ts`、`contract.ts`、`ipc-manifest.ts`、`preload.ts`（`S02-14`）：看屏配置/权限/窗口/暂存 IPC 直接路由至 `ScreenCapability`；统一 `resolveBrowserTarget` 消除重复实现；验证无调用者后清理 `getStagedImages` 死通道并保持 `IPC_MANIFEST` 与 handler 精确双射。
- [x] `src/renderer/store/app-store.ts`：同步移除 `getStagedImages` 与不再使用的非视觉判断死代码，保持状态同步与图片提交对账全绿。
- [x] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui -- test/ui/screen-context.test.tsx test/ui/workbench.test.tsx test/ui/island-drawer.test.tsx`
  - `node --test test/pi-catalog-lifecycle.test.ts test/pi-host.test.ts test/screen-capability.test.ts test/workspace.test.ts test/electron-ipc-channels.test.ts`

## Evidence（ID → 自动化测试 / 验证命令）

| 验收项 / ID | 证据 |
| --- | --- |
| AC1 目录仅视觉模型（`pi-agent.ts`） | `test/pi-worker-split.test.ts`:「模型目录只保留支持视觉输入的模型并保留账号目录字段」；`test/pi.test.ts` 6/6；`test/pi-catalog-lifecycle.test.ts` 9/9（OpenAI OAuth 刷新只留视觉模型） |
| AC2 非视觉模型 400（`pi-host.ts`） | `test/pi-host.test.ts`:「视觉目录收口：非视觉模型被 400 拒绝且不写坏 pi 配置」（`configure` + `normalizeModelSelection` 均返回 `status: 400`，且 `settings.json` 未创建）；`data/pi/*`、`usage_records` 未触碰：`test/electron-screen-e2e.test.ts`「Phase 2A …」末尾仍断言 `data/pi/protected-user-config.json` 原样保留 |
| AC3 渲染层去除降级分支 | `test/ui/screen-context.test.tsx`:「目录内模型统一支持看图：粘贴图片直接随消息发送且无设置跳转提示」「任务 Composer 粘贴与一次拖入多张图片时不设数量上限」「图片芯片可放大预览并独立移除」；`test/ui/island-drawer.test.tsx` 全绿；`vitest run` 277/277 |
| AC4 屏幕偏好 v2 + v1 兼容 | `test/screen-capability.test.ts`:「屏幕偏好从 v1 平滑升级并在缺字段时回退默认开关」「屏幕偏好缺失时使用默认值，首次写入以 0600 权限原子保存」「屏幕偏好损坏时明确报错且绝不静默覆盖原文件」 |
| AC5 `ScreenCapability` hooks + Hub 聚合/停机首个错误（`S02-14`） | `test/screen-capability.test.ts`:「S06-5 & S06-15：consumeForRun 与 restoreOnAbort 串行互斥防丢图与孤儿文件，shutdown 清理暂存池」「C7：dispose 也必须清空暂存池」（`prepareRunAttachments`/`commitRunAttachments`/`rollbackRunAttachments`/`shutdown`）；`test/workspace.test.ts`:「CapabilityHub：与浏览器无关的内存 adapter 即可完成分发、上下文与副作用判定」新增 prepare/commit/rollback 路由与「screen 停机失败仍释放 folder 并抛首个错误」断言（修复前 `shutdown` 同步抛出会跳过后续适配器） |
| AC6 `workbench.ts` 去透传（`S02-14`） | `git diff src/core/workbench.ts`：`#screen`、`#stagedRuns`、`#screenEvents` 与 10 个透传方法全部删除，`#runResident`/`finally`/`#cancelQueued`/`shutdown()` 改走 `CapabilityHub`；`test/workspace.test.ts` 全量通过（含「旧 Run 的延迟清理不得删除新 Run 同名替换文件」inode 隔离）；`test/screen-capability.test.ts`「旧 Run 的延迟清理不得删除新 Run 同名替换文件」 |
| AC7 IPC 直连能力 + 死通道清理（`S02-14`） | `test/electron-ipc-channels.test.ts`:「IPC_MANIFEST 与 GoalLeadApi 精确双射，channel 全局唯一且不含危险动作」（总数 73→72，`getStagedImages` 已移除）「registerIpcActions 覆盖 IPC_MANIFEST 全部通道」；`test/electron-ipc.test.ts` 全量通过（`screen:*` 通道生效、`{ ephemeral: true }` 补丁与 v2 返回）；`resolveBrowserTarget` 在 `src/electron/ipc-actions.ts:158` 保持唯一实现 |
| AC8 `app-store.ts` 死代码清理 | `git diff src/renderer/store/app-store.ts`（删 `modelSupportsImage`、`getStagedImages`、`PiModelSelection`）；`vitest run` 277/277 覆盖状态同步与图片提交对账 |
| AC9 验证命令 | `npm run check` ✅（tsc ×2 + `check:pi-sdk` 1.6.0 + `check:ui`）；`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` 510/510（需 `dist/`：`electron-vite build` 产物 + 预置 `dist/native/walla-helper`）；`CI=1 vitest run` 277/277；`test/ui/screen-context.test.tsx test/ui/workbench.test.tsx test/ui/island-drawer.test.tsx` 全绿 |

红线核对：`SCHEMA_VERSION = 8`（`src/storage/store.ts:8`）未变；`src/electron/csp.mjs`、`electron-builder.yml`、`native/macos-helper/*`、`src/desktop/*`、`src/pi/pi-session-worker*` 零改动；`check:pi-sdk` 仍只允许 5 个文件导入 Pi SDK。
