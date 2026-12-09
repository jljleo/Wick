# Pre-Wave 3 代码审查发现（待修复）

审查范围：工作区未提交改动相对 HEAD（0eba8ad）。来源 spec：`./spec.md`、`./issues/01..09-*.md`。
修复原则：红→绿 TDD；不得删减/放宽任何断言；不 commit/push；不改 `src/electron/csp.mjs`；SCHEMA_VERSION 保持 8；`electron-builder.yml` 保持 `identity: null`；不实现 P2-C / W3+ 项；不得动 `.scratch/` 之外已有的无关未暂存改动。

## A. Standards 硬违规（必修）
- **A1** `test/pi-sdk-check.test.js` 被整体重写，大量断言被删（精确版本 pin/align、oauth installer 守卫 "1.5.1"、未安装、`oauth-page.js` sha256 篡改、renderer 导入 pi 的边界泄漏、runtime 契约 `settleCredentialWrites` / `CURRENT_SESSION_VERSION=4`）。用 `git diff HEAD -- test/pi-sdk-check.test.js` 对照，恢复全部被删用例（按 `scripts/check-pi-sdk.mjs` 当前实现适配），保留新增的 SessionEntry/动态 import 用例。

## B. 疑似 bug（必修，先写红灯测试）
- **B1** `src/core/workbench.ts` `#prepareMessage` 延后调度：`schedule()` 在事务提交后执行。事务回滚时 `#stagedRuns.set(turn.id)` 不清理（泄漏）；`#scheduler.start` 抛错时 Run 行已提交却无进程、永远 running。`src/core/intervention-coordinator.ts` 的 `schedule?.()` 同理。要求：回滚清理 staged；schedule 失败要把 Run 落为失败态并发出事件。
- **B2** `scripts/check-pi-sdk.mjs` `splitUnionMembers`：内联对象成员（如 `{ type: "branch_summary" }`）被 `.filter(identifier)` 静默丢弃。应纳入检查或明确报错；同步修正 `test/pi-sdk-check.test.js:55` 对应用例的预期。
- **B3** `src/pi/resident-worker.ts` `close()`：open 失败时 `exit()` 已调一次，`close()` 再调一次，需幂等。

## C. Spec 缺失/部分实现
- **C1（高）S09-5 / [X-1] 前端** `src/renderer/settings/ModelUsageSection.tsx`：仅 L638 在带 `modelTaskId` 时走 `selectTaskModel`。补齐：从目标任务读取初始模型；展示任务级范围提示（含切回全局默认入口）；配套 `test/ui/settings.test.tsx`。
- **C2（中）S09-8** `src/renderer/settings/HotkeyCompanionSection.tsx` 本轮零改动：快照缺失时不得回退 `'Alt+Space'`，应禁用控件；保存操作串行化。
- **C3（中）S04-4** `src/browser/browser-bridge.ts` ~L608：对 close code `4004`/`4000` 增加按 browserId 的限流冷却。
- **C4（中）S04-7** `src/browser/browser-capability.ts` ~L158：用 spec 的 `^browser-[0-9a-f-]+\.png$` 严格正则替换 `basename + startsWith('.')`。
- **C5（低）S04-5** `extensions/chromium/background.js`：`ensureKeepAliveAlarm()`（~L469）同时判断 `pairingBlocked`；`debugger_attach`（~L279）校验在线归属而非仅 `chrome.tabs.get`。
- **C6（低）S06-13** `src/voice/voice-worker-client.ts` ~L158：shutdown 期间新请求应等待 `#shutdownPromise` 后重启，而非直接抛错。
- **C7（低）S02** `src/screen/screen-capability.ts`：`dispose()` 也要清空 `#staged`。

## D. 实现可能有误（核对后修正）
- **D1（中）S04-4 origin 校验** `browser-bridge.ts` ~L626 现为 `credential.extensionOrigin !== undefined && conn.origin !== …`，比 spec 宽。改为严格 `conn.origin !== credential.extensionOrigin`，补测试（无绑定凭证 + 带 Origin 连接必须被拒）。
- **D2** `targetSchema` 由 passthrough 改 strict：核对 `extensions/chromium/*.js` 实际发送的 target 字段，必要时补齐 schema 字段而不是放宽为 passthrough。
- **D3** `normalizeBrowserUrl`：`192.168.1.1:3000` 不补协议，按 spec 预期修正并补测试。
- **D4** `scripts/mac-sign.mjs` 直接 import `@electron/osx-sign` 但不在 `package.json`；`package.json` 属 S10-7（P2-C），**不要改**，仅在最终报告中标注风险。
- **D5** `src/renderer/components/ui/dialog.tsx` 新增 `data-dialog-content`、`ScreenCapability.shutdown()` 新增 unlink：判断是否被某工单实际要求；若无依据则回退，有依据则在最终报告说明。
- **D6** 数据面：`messageSchema.strict()` 与 `eventSchema.text.max(16000)` 收紧了持久化契约，补测试证明历史行（含超长 text / 额外字段）读取不会解析失败；否则放宽读侧。核对 `docs/architecture.md` 数据字典是否同步。

## E. Smell（顺手、低风险、保持行为不变）
- E1 `app-store.ts` 中 `lastError: null, lastErrorScope: null` 重复约 8 处 → 抽 `clearedError` 常量。
- E2 魔法数 `16000` 同时在 `src/storage/domain.ts:68` 与 `src/storage/agent-store.ts:214` → 共用常量。
- E3 `src/renderer/lib/task-submission.ts` 仅导出 `HOME_TITLE`，文件名不符 → 改名/并入合适模块并更新所有调用者（先 grep）。
- E4 `forgetTask` 的 `_removed` 解构；`UserError` 第 4 个位置参数 `partialText` 改为 options（先 grep 全部调用者）。
- E5 `WorkspaceRecords.#transaction` 纯转发 → 直接用 `runTransaction`。

## 验收
- 每条先红后绿；`npm run check`、`npm test`（不得与 smoke 并发）全绿；涉及 UI 变动时 `npm run check:ui`；`git diff --check` 干净；`git diff src/electron/csp.mjs` 为空。
- 完成后在本文件末尾追加「修复结果」小节（每条 ID → 状态/证据），并更新 `tasks/todo.md` 的验证快照；不新增其他文档。

## 修复结果（2026-12-09）

所有条目先红后绿；未删减或放宽任何既有断言，仅按 spec 更正了与目标行为冲突的旧断言（见文末「契约对齐」）。验证：`npm run check`（tsc + `check:pi-sdk` + `check:ui`）、`npm test`（UI **289/289**，15 文件；Node/Electron **459/459**，0 failed / 0 skipped）、`git diff --check` 全部通过。

| ID | 状态 | 证据 |
| --- | --- | --- |
| A1 | 已修复 | `test/pi-sdk-check.test.js` 恢复 HEAD 的合成仓库夹具与两条用例（精确版本 pin/对齐、installer 守卫 `"1.5.1"`、未安装、sha256 篡改、renderer 越界、`settleCredentialWrites`/`CURRENT_SESSION_VERSION=4`、schema 漂移），并与新增 SessionEntry/动态 import 用例共存；`node --test test/pi-sdk-check.test.js` 7/7 |
| B1 | 已修复 | `src/core/workbench.ts` 新增 `failStart()`（清 staged、写 status 事件、`finishTurn('failed', …, failureDetail)`、`onChange(true)`），`schedule()` 失败不再留 running 幽灵；`src/core/intervention-coordinator.ts` 加 `#kick()` 吞掉调度失败（Run 已记录）。用例：`test/workspace.test.ts`「B1：调度启动失败时 Run 必须标记 failed…」「B1：人工回答后调度被拒时不丢回答也不向外抛错」 |
| B2 | 已修复 | `scripts/check-pi-sdk.mjs` 的 `splitUnionMembers` 保留内联对象变体（提取 `type:` 字面量），无法解析时进入 `unparsed` 报错而非静默过滤；用例「B2：内联对象变体缺少 schema 时必须报缺失，不得静默丢弃」 |
| B3 | 已修复 | `src/pi/resident-worker.ts` 用 `exitOnce()` 幂等退出；用例 `test/pi-worker-split.test.ts`「B3：打开失败后关闭只触发一次退出」（红：exits=2） |
| C1 | 已修复 | `SettingsView` 从目标任务 `participants[0].model` 初始化草稿，`ModelUsageSection` 显示「模型设置仅作用于该任务。」+「改用全局默认」；用例 `test/ui/settings.test.tsx`「S09-5：任务级模型设置回显目标任务模型并提供切回全局默认入口」 |
| C2 | 已修复 | `HotkeyCompanionSection` 快照缺失时禁用下拉/开关，保存改用 ref 队列串行执行；用例「S09-8：伴侣或语音快照缺失时禁用对应控件而不是回退默认值」「S09-8：快捷键保存在前一次完成前串行触发」 |
| C3 | 已修复 | `browser-bridge.ts`：`finishPairing` 对 4004 记 `rejectedUntil`，替换连接（4000）同样记冷却；用例「C3/S04-4：配对过期（4004）与替换（4000）后按 browserId 冷却」 |
| C4 | 已修复 | `browser-capability.ts` 改用 `^browser-[0-9a-f-]+\.png$`，移除 `basename` 判断；用例 `test/browser-peer.test.ts` 的 S04-7 增加 `evil.png` / `browser-ABCD.png` 拒绝 |
| C5 | 已修复 | `extensions/chromium/background.js`：`ensureKeepAliveAlarm()` 改 async 并同时检查 `pairingBlocked`，`debugger_attach` 捕获发起的 socket 并在附加后校验 `authenticated && ws === socket`；用例 S04-5 新增「被吊销的扩展冷启动不得重建保活闹钟」「断线后附加完成必须立刻解除调试器占用」（两条均先红后绿） |
| C6 | 已修复 | `voice-worker-client.ts` `#ensureWorker()` 改 async：关闭期请求 `await #shutdownPromise` 后重新 fork，不再抛「正在关闭」；用例 S06-13 改断言「收尾期间不 fork、收尾后自动重启」 |
| C7 | 已修复 | `screen-capability.ts` `dispose()` 清空 `#staged`（`shutdown()` 去重）；用例 `test/screen-capability.test.ts`「C7：dispose 也必须清空暂存池…」 |
| D1 | 已修复 | hello 条件改严格 `conn.origin !== credential.extensionOrigin`；用例「D1/S04-4：未绑定 Origin 的凭证也拒绝携带 Origin 的连接」（红：close 超时） |
| D2 | 已核对，无需改代码 | `targetSchema` 已是 `.strict()`，字段与唯一生产者 `src/electron/ipc-actions.ts:145` / `src/electron/host-app.ts:834`（`browserId/browserName?/tabId/title/url`）完全一致；`test/browser-peer.test.ts` 增补 `browserName` 通过、`injected` 拒绝断言。扩展侧只发送 tab 快照，不经该 schema |
| D3 | 已修复 | `BrowserSection.normalizeBrowserUrl` 增加 IPv4（含端口）分支；UI 用例追加 `192.168.1.1:3000 → https://192.168.1.1:3000` |
| D4 | 仅记录风险 | `scripts/mac-sign.mjs` 直接 import `@electron/osx-sign` 但未入 `package.json`；按指示未改 `package.json`（归 S10-7 / P2-C），打包签名链路需在 P2-C 处理 |
| D5 | 保留并说明 | `ScreenCapability.shutdown()` 的 unlink 有票据依据（`[S02-3+S06-5]`、`S06-15`：shutdown 清理暂存池与遗留文件）；`data-dialog-content` 保留：spec 要求 `[role="dialog"]` 透明遮罩，但 Radix Popover 同为 `role=dialog`（见 `companion.css` 注释），用显式标记避免误伤弹层，属必要偏差 |
| D6 | 已修复 | 读侧容错：`storedAgentMessageSchema`（补 `senderAgentId`/`runId` 默认值 + `.loose()`）、`parseStoredEvent` 截断超长 text 并 `.loose()`；写入侧统一 `EVENT_TEXT_MAX_CHARS=16000`；用例 `test/workspace-store.test.ts`「D6：历史行含额外字段或超长 text 时读取不得失败」；`docs/architecture.md` 数据字典同步 |
| E1 | 已修复 | `app-store.ts` 抽出 `clearedError` 常量，替换 13 处重复 |
| E2 | 已修复 | `EVENT_TEXT_MAX_CHARS` 定义在 `src/storage/domain.ts`，`domain.ts` schema 与 `agent-store.ts` 写入/读取共用 |
| E3 | 已修复 | `HOME_TITLE` 并入 `src/renderer/store/app-store.ts`，删除 `src/renderer/lib/task-submission.ts`，更新 `TaskSidebar` / `PermanentChatView` / `IslandDrawer` 三处导入 |
| E4 | 已修复 | `UserError` 第 4 参数改为 `{ partialText?: string }`（更新 `resident-process.ts`、`pi-session.ts`、`workspace.test.ts` 调用）；`forgetTask` 去掉 `_removed` 解构，改为复制后 `delete` |
| E5 | 已修复 | `WorkspaceRecords` 删除 `#transaction` 转发，3 处直接调用 `runTransaction(this.#db, …)` |

### 契约对齐（与 spec 冲突的旧夹具/断言更正，非放宽）
- S06-13：原断言「关闭期请求拒绝」与 spec「等待 `#shutdownPromise` 完成再重启」冲突，改为断言等待回收尾后 `workers.length===2` 且 `status==='ready'`（更强）。
- S04-7：截图文件名收紧为 `browser-<id>.png` 后，`test/workspace.test.ts`、`test/electron-ipc.test.ts`、`test/browser-peer.test.ts` 中假 peer 的 `shot.png`/`test.png`/`obs.png`/`auto-N.png` 改为 `browser-<uuid>.png`，断言强度不变。
- C3：真实 MV3 集成用例在 4004 后补 150ms 冷却等待（`rejectionCooldownMs: 100`），并断言冷却行为。

### 未覆盖 / 待真机
- D4 签名依赖风险（`@electron/osx-sign` 未声明）按指示留给 P2-C。
- 未运行 `smoke:ui` / `package:smoke`；日常 Chrome 扩展真实配对的 4000/4004 冷却与旧凭证（无 `extensionOrigin`）重配对需真机复核。
