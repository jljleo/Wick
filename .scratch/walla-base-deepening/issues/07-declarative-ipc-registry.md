# 07: 收口声明式 IPC 注册表（零 UI 改动）

**What to build:** 用单一纯数据声明式 IPC 注册表替代分散在 `ipc-channels.ts`、`preload.ts` 机械转发与 `ipc-actions.ts` 的 5 层浅层胶水，并将游离在 `main.ts` 外侧的 `revealBrowserExtension` 与 `showCompanionMenu` 纳入统一声明与 Zod 校验；保持 `GoalLeadApi` 对 `src/renderer/` 100% 兼容。

**Blocked by:** 06: 抽出 ExecutionScheduler、收口单一超时并修复空闲锁

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/electron/ipc-manifest.ts` (new), `src/electron/ipc-channels.ts`（移除机械重复，若无外部残留即删除，否则由调用方直接引用 `ipc-manifest.ts` 后删除）, `src/electron/preload.ts`, `src/electron/ipc-actions.ts`, `src/electron/main.ts`（移除外漏的 `revealBrowserExtension` / `showCompanionMenu` 手写注册，改交 `ipc-actions.ts` 统一注册）, `test/electron-ipc-channels.test.ts`
- Untouched: `src/electron/contract.ts`（`GoalLeadApi` 方法名、参数与返回类型 100% 不变）、`src/renderer/`、`src/core/`、`src/storage/`、`src/pi/`、`src/browser/`

**Canonical contracts:**
- `IPC_MANIFEST`（`src/electron/ipc-manifest.ts`）：纯数据静态常量（严禁导入 `zod`、`electron`、`node:*` 或宿主业务模块，确保 `preload.cjs` 打包轻量且兼容沙箱 preload），为 `GoalLeadApi` 全部 48 个 invoke 方法声明：
  - `channel: string`（保持既有 `goallead:*` 命名不变）；
  - `packArgs?: 'none' | 'single' | 'provider' | 'providerAuthType' | 'authReply' | 'optionalEmptyObject'`（兼容 `connectProvider(provider, authType)`、`replyProviderAuth(value)`、`disconnectProvider(provider)`、`openProviderAuth(provider)` 与 `getUsage(input?)` 等既有参数形态）；
  - `syncScope?: 'workspace' | 'agent' | 'browser'`（统一驱动成功返回后的 `companion.broadcastSync(scope)`）。
- `IPC_EVENTS`：`{ companionEvent: 'goallead:companion-event' }`。
- `IpcActionDependencies`（`src/electron/ipc-actions.ts`）：补入 `revealBrowserExtension(): Promise<void>` 与 `showCompanionMenu(): Promise<void>`，全部 48 条动作均通过同一 `register` + Zod `.strict()` 注册。

- [ ] `src/electron/ipc-channels.ts` 已删除（替换即删旧），`preload.ts` 基于 `IPC_MANIFEST` 映射暴露全部 48 个方法与 `onCompanionEvent`，`window.goallead` 形状与参数调用行为对 Renderer 零变化。
- [ ] `revealBrowserExtension` 与 `showCompanionMenu` 统一在 `ipc-actions.ts` 注册并经过 Zod 校验（拒绝多余非法参数），`main.ts` 不再存在手写绕过 `ipc-actions.ts` 的 `ipcMain.handle`。
- [ ] `test/electron-ipc-channels.test.ts` 验证：`IPC_MANIFEST` 与 `GoalLeadApi` 方法集合精确双射（无遗漏、无多余）、channel 字符串全局唯一，且 `registerIpcActions` 注册的 handler 集合 100% 覆盖 `IPC_MANIFEST` 全部 48 条通道。
- [ ] Verification commands pass: `npm run check && npm run build && npm test`
