# 06: v1 死代码收口（Contract）、真实 Electron 与双主题视觉验收、macOS 打包烟测及文档同步

**What to build:** 完成 Expand–Contract 的最终 Contract 收缩：彻底清理全部 v1 桌面浮窗小方盒死代码与过渡期 IPC 兼容别名（保留 `WallaBuddySvg.tsx` 供主工作台空态继续使用，严守 SQLite v8、`data/pi/`、`usage_records`、`csp.mjs` 与日常浏览器安全边界）；在 `test/electron-ipc-channels.test.ts` 锁定精简后的 **57** 条 `IPC_MANIFEST` 精确双射；升级真实 Electron E2E、双主题 `smoke:ui` 视觉回归（并实际目检产出截图）及 macOS `package:smoke` Swift Helper 打包可执行与真实握手验证；同步更新 `docs/architecture.md`（`window-state.json` v3 字段字典与模块分层）和 `tasks/todo.md`（含人工真机硬件抽查清单）。

**Blocked by:** 04: 刘海贴合 [对话 | 任务 N] 统一抽屉、三段式底栏与跨窗多模态交接, 05: 单卡 FIFO 待办、短结果交付、岛内 QuickLook 与「快捷键与伴侣」设置同步

**Status:** done

**Spec & references:** [spec.md](../spec.md) · [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md) · [GLOSSARY.md](../../../GLOSSARY.md) · [DESIGN.md](../../../DESIGN.md) · [CODING_STANDARDS.md](../../../CODING_STANDARDS.md)

## Scope & File Ownership

- **Delete**:
  - `src/renderer/companion/CommandBar.tsx`
  - `src/renderer/companion/GlanceBubble.tsx`
- **Modify**:
  - `src/electron/window-topology.ts`、`src/electron/contract.ts`、`src/electron/ipc-manifest.ts`、`src/electron/ipc-actions.ts`、`src/electron/host-app.ts`（删除过渡期 6 个 v1 IPC 方法及旧字段/桥接代码）
  - `src/renderer/companion/companion.css`（清理 `.buddy-*`、`.command-*`、`.glance-bubble` 死样式，保留主工作台 `WallaBuddySvg` 与岛内 `IslandQuickLook` 所需 `.artifact-gallery` / `.artifact-dialog` 样式）
  - `test/electron-ipc-channels.test.ts`、`test/electron-ipc.test.ts`、`test/window-topology.test.ts`、`test/companion-window.test.ts`、`test/ui/companion.test.tsx`、`test/ui/helpers/fake-bridge.ts`（移除全部 v1 bridge stub 与断言，补齐 v2 灵动岛全链断言）
  - `scripts/ui-smoke.mjs`（切换至顶部灵动岛全部活态、主窗聚焦共存不遮挡与更新后「快捷键与伴侣」的双主题截图与几何/裁切断言）
  - `scripts/package-smoke.mjs`（新增校验 `Contents/Resources/native/walla-helper` 存在、具备可执行权限并能完成 `ready` → `ping` → `shutdown` NDJSON 握手）
  - `docs/architecture.md`（更新模块分层图与 `data/window-state.json` v3 字段字典）
  - `tasks/todo.md`（记录 Wave 1 验证快照、未覆盖项与人工真机硬件验收清单）
- **Untouched**:
  - `src/renderer/companion/WallaBuddySvg.tsx`、`src/storage/*`、`src/pi/*`、`src/browser/*`、`src/electron/csp.mjs`

## Canonical Contracts

### 1. Contract 收缩后的精确 IPC 契约

- 删除的 6 个 v1 方法及通道：`setCompanionMode`、`setCompanionVisible`、`resetCompanionPosition`、`moveCompanion`、`resizeCompanion`、`showCompanionMenu`。
- 最终 `IPC_MANIFEST` 精确包含 **57** 个 invoke 方法（`59 - 6 + 4`），与 `Exclude<keyof GoalLeadApi, 'onCompanionEvent' | 'getPathForFile'>` 精确双射；`IPC_EVENTS` 为 `{ companionEvent: 'window:companion-event' }`；全部 key 与 channel 不含 `cdp` / `debugger` / `close` / `remove`。
- 同步删除的废弃类型、Schema 与方法：`COMPANION_MODES`、`CompanionMode`、`companionModeSchema`、`COMPANION_WINDOW_SIZES`、`setCompanionModeInputSchema`、`setCompanionVisibleInputSchema`、`moveCompanionInputSchema`、`resizeCompanionInputSchema`、`CompanionWindowState.{mode, visible}`、`DualWindowController.{setMode, setVisible, moveCompanion, resizeCompanion, resetPosition, handleCompanionMoved}`、`HostApp` 的 `showCompanionMenu` 弹窗构造与 `SummonEvent` 中的旧 `mode` 兼容字段。

### 2. 文档同步契约

- `docs/architecture.md`：
  - 模块分层中体现 `MacosHelperSupervisor`（`src/electron/macos-helper.ts`）与 `island-machine.ts`，将 `DualWindowController` 更新为 `data/window-state.json` v3；
  - 将 `data/window-state.json` 字段字典升级为 **v3**（`version: 3`、`hotkey`、`stealth`、`theme`、`reduceMotion`、`homeTaskId`、`mainBounds`、`todoPanelOpen`、`suggestionDismissed`，明确移除 `x`/`y` 与 `visible` 并说明 v1/v2 向后兼容迁移与 `0o600` 原子写入）。
- `tasks/todo.md`：
  - 将 Wave 1 标记完成并记录精确测试数字与实际截图目检结论；
  - 明确列出需人工真机抽查的硬件级项目（MacBook 物理刘海精准贴合、外接屏插拔迁移、系统开启自动隐藏菜单栏与原生全屏 Space 顶边表现、真实 Finder 文件拖近刘海唤醒、系统菜单栏与托盘点击穿透）。

## Acceptance Criteria

- [x] `src/renderer/companion/CommandBar.tsx` 与 `src/renderer/companion/GlanceBubble.tsx` 已删除；全仓库 `src/` 与 `test/` 检索零残留 `setCompanionMode`、`setCompanionVisible`、`moveCompanion`、`resizeCompanion`、`resetCompanionPosition`、`showCompanionMenu`、`COMPANION_WINDOW_SIZES` 引用；`WallaBuddySvg.tsx` 完整保留且主工作台空态显示正常。
- [x] `test/electron-ipc-channels.test.ts` 通过精确双射断言（57 个 invoke 方法、`registerIpcActions` 全覆盖、零禁用词）。
- [x] 真实 Electron E2E（`test/companion-window.test.ts`）验证：伴侣窗物理顶边定位 `bounds.y === display.bounds.y`（不被 `workArea.y` 夹紧）、`'status'` 层级、`hiddenInMissionControl`、全态切换期间固定画布尺寸零变化、主工作台聚焦时灵动岛保持可见且不遮挡工作台顶栏、专注隐身 `hide()` 与唤醒恢复、`window-state.json` v3 原子落盘（`0o600`）以及 `Esc` / 脏草稿 / IME 组合态保护。
- [x] 双主题视觉回归 `npm run smoke:ui -- --preset all --theme both --size 960x640` 全绿：覆盖灵动岛静息、两翼实况、`[对话 | 任务 N]` 抽屉（含模型选择器、6 图暂存与跨窗 `handoff-ack`）、单卡待办、短结果交付、岛内预览、主窗共存及全量可用设置页（含更新后的「快捷键与伴侣」），零 console/page error、零横向溢出、零裁切，且对生成截图完成实际目检确认。
- [x] macOS 打包烟测（`npm run package:dir && npm run package:smoke`）确认 `Contents/Resources/native/walla-helper` 存在、具可执行权限并通过真实 `ready` → `ping` → `shutdown` NDJSON 握手，同时既有 Chrome 扩展目录与 Electron 启动断言保持全绿。
- [x] 工程不变式完整保留：SQLite 保持 `user_version = 8`、`data/pi/` 与 `usage_records` 未被破坏、`src/electron/csp.mjs` 保持严格 nonce CSP、`BrowserCapability` 绝不关闭用户浏览器、Phase 2A 看屏 `setOpacity(0)` 避让逻辑完好。
- [x] `docs/architecture.md` 与 `tasks/todo.md` 同步完成（仅更新既有核心文档，未违规新增散落说明文件）。
- [x] Verification commands pass (macOS 串行执行): `npm run check && npm run build && npm test && npm run smoke:ui -- --preset all --theme both --size 960x640 && git diff --check`（以及 macOS 打包验证 `npm run package:dir && npm run package:smoke`）。

## 验证记录（2026-12-07）

- **Contract 收缩**：`CommandBar.tsx`、`GlanceBubble.tsx` 已删除；`src/` 与 `test/` 对 7 个废弃标识零引用。`WallaBuddySvg` 保留并继续用于 `WorkbenchView.tsx` 与 `PermanentChatView.tsx` 主工作台空态。
- **IPC**：`test/electron-ipc-channels.test.ts` 锁定 **57** 个 invoke 方法，`IPC_MANIFEST` 与 `GoalLeadApi` 精确双射，`registerIpcActions` 全覆盖，禁用词检查通过。
- **真实 Electron**：`test/companion-window.test.ts` **1/1** 通过；覆盖物理顶边、`CGWindowLayer === 25`（`NSStatusWindowLevel`）、`hiddenInMissionControl`、固定画布活态切换零 `setBounds`、主窗聚焦可见且 OS 坐标不压顶栏标题/分段/状态按钮、隐身与唤醒、`Esc`/脏草稿/IME，以及 v3 `0o600` 原子落盘。
- **双主题视觉**：`npm run smoke:ui -- --preset all --theme both --size 960x640` 通过，生成 **60** 张截图，零 console/page error；10 张联系表已实际目检，覆盖全部 60 张，新增 `[对话 | 任务 N]` 的任务标签截图与断言。另修复岛内 Artifact 预览未居中：移除 `companion.css` 重复定位覆盖，并在 `scripts/ui-smoke.mjs` 断言弹层四边均在视口内。
- **macOS 打包**：`npm run package:dir && npm run package:smoke` 通过，产物 `release/mac-arm64/GoalLead.app`；`Contents/Resources/native/walla-helper` 存在、`rwxr-xr-x`、Mach-O arm64，并完成真实 `ready` → `ping` → `shutdown` 握手。Chrome 扩展目录、双窗口 URL、Pi Worker 模型目录与浏览器桥接断言均通过。输出 `skipped macOS notarization`，属未配置公证，不是烟测失败。
- **全量门禁**：`npm run check`、`npm run build`、`npm test`、`git diff --check` 通过；UI **238/238**（13 文件）、Node/Electron **296/296**（0 skipped、0 failed）。
- **独立双轴审阅修复**：
  - 宿主：审批卡 `Esc` / 「收起」只抑制当前待办集合，新待办重新出现；`open_drawer` / `open_preview` 显式聚焦时退出隐身并同步托盘与持久化；表面切换清理 `dragInWakeZone`、`hovering`、`previewTaskId` 等陈旧状态；启动失败统一释放 Helper、全局热键、运行时、桥接、IPC 与存储资源。
  - Renderer：审批草稿只经单一回调上报并在卸载/待办清零时复位；`--text-muted` 统一为 `#948E84`；暂停追问 4000 字、普通消息 20000 字并在落库前校验、超过 80% 显示计数；`IslandDeliveryCard` 与 `ArtifactGallery` 共用有界成功态截图缓存；删除 v1 死代码并修复 `.island-icon-button` 选择器冲突；补齐 `MutationObserver` / `keydown` 依赖与统一 `ISLAND_OVERLAY_SELECTOR`（含 `[role="listbox"]`）。
  - 文档：`shouldShowDelivery` 更新为 `summarizeIslandEnvironment`，修正 `灵动岛位置`，并将 PRODUCT / ADR-0001 / DESIGN §2/§4.7 对齐到 Wave 1 已落地、Wave 2–7 待实施。
- **抽屉失焦时序回归**：任务按钮卸载导致焦点落到 `body` 时，指针仍在岛内或已移出都不得触发 120ms 自动收起；`pauseOrCancel` 在慢刷新前先收回抽屉焦点，新增 UI 回归用例锁定该行为。
- **宿主表面状态补漏**：`summonCommand()` 与任务抽屉切换清理陈旧 `previewTaskId` / `dragInWakeZone` / `hovering`，进入隐身清理悬停与拖拽唤醒态，避免 QuickLook 或投放区压住聊天抽屉。
- **未覆盖的真机项**：MacBook 物理刘海精准贴合、外接屏插拔迁移、系统自动隐藏菜单栏 / 原生全屏 Space 顶边、真实 Finder 文件拖近刘海唤醒、系统菜单栏与托盘点击穿透仍需人工验收。
