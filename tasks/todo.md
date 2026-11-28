# CodeLead 当前任务与状态

> 唯一状态源。历史归档均保留在 Git 历史中。

## 审查问题修复（2026-11-28）

- [x] **第 1 处实现与自动验证**：扩展同步最近聚焦窗口，自动选页优先匹配该窗口；焦点不明确时不猜测。快速指令发送前重读目标，发生变化时保留草稿并要求重新核对。模型侧 `list_tabs` 不暴露新增焦点字段。
- **验证**：先以测试复现选错窗口、轮询期间目标过期和模型侧严格契约不兼容，再修复；`npm run check`、桥接与浏览器工具测试 37/37、`npm test`（UI 176/176、Node/Electron 246/246，包含隔离 Chromium 扩展闭环及两档 Electron 界面场景）通过。首次全量运行发现模型侧契约问题及一次界面夹具点击断言失败；修复契约后全量重跑通过。
- [x] **第 2 处实现**：先以点击失败后交付截图及同页其他点击复现误折叠，再移除无法证明恢复的折叠逻辑；失败保留在主时间线。现有事件没有记录重试关联或操作目标，因此实际成功重试也暂不折叠。
- **第 2 处验证**：新增回归先失败后通过；`npm run check` 与 `npm test` 通过（UI 177/177、Node/Electron 246/246，含隔离 Chromium 和两档 Electron 场景）。
- [x] **第 3 处实现**：胶囊复用发送入口的浏览器结果核对门禁；当前运行已核对时不再提示待核对，其他执行失败仍保留提醒。
- **第 3 处验证**：新增回归先失败后通过，覆盖当前运行待核对、旧运行已核对及当前运行已核对但仍有模型失败；`npm run check`、`npm test` 通过（UI 178/178、Node/Electron 246/246，含隔离 Chromium 和两档 Electron 场景）。
- **待验证与后续**：未在真实日常 Chrome 做双窗口快捷键实测，未独立复审或人工验收；多个浏览器同时连接且各有候选页时不会自动猜测，需手动选页。

## 路线 B 模块 1：`companion-browser-flow`（Task 1–6 已实现，待 Checkpoint B 验收）

- **能力地图与规格**：详见 [requirements 第六节](../docs/requirements.md)（本阶段推进 `companion-browser-flow`；模块 2 `parallel-companion` 留待本模块人工验收后再行细化）。

### Phase 2：技术方案、依赖顺序与风险矩阵

- **依赖顺序**：`Task 1` → `Task 2` → `Task 3` → `[Checkpoint A]` → `Task 4` → `Task 5` → `Task 6` → `[Checkpoint B]`。
- **可并行说明**：Task 1–3 为扩展、驱动与工作台串行基石；`Checkpoint A` 冻结主进程/IPC 契约后，Task 4（Electron 宿主三态窗口与热键/托盘）与 Task 5（前端三态核心组件）可沿同一契约接口衔接推进；Task 6 统一接管主入口并拆除旧大画布 UI 与测试。
- **关键架构决策**：
  - 沿用现有纯 TypeScript 桥接与 13 个受控工具，不新增运行时依赖、不改 SQLite v8、不放宽 `csp.mjs`；
  - 将 `click` 衍生新标签追踪收口在主进程 `BrowserPeerSession` + `BrowserBridgeServer.onTabUpserted`，通过 `openedTab` 返回给模型并写入 `browserAction.openedTabId`，同时在 `request_user_input` 前及 Run 成功结束前自动尽力留存 1 张高清 PNG（不主动新开调试会话）；
  - 彻底拆除 `screencast` / `LiveViewHub` / `VisualWorkspacePage` / `LiveViewport` / `BrowserTreeRail`，让 Electron 主窗收敛为实色圆角单轻窗（`pill` / `command` / `expanded` / `wide`），配合 `Option+Space` 全局热键与托盘实现“有事轻提醒、绝不抢焦点”。

| 风险 | 影响 | 缓解策略 |
| --- | --- | --- |
| `click` 后 Chrome 创建 `target="_blank"` 新标签与 `tab_upserted` 推送存在异步时序差 | 中 | 点击前快照既有标签集并立即监听 `onTabUpserted`，点击完成后设置 150ms 短兜底窗口等待 `openerTabId === action.tabId` 的新标签；超时不阻塞动作返回 |
| 底部居中单轻窗从 `pill` 切换至 `command`/`expanded`/`wide` 时贴底裁剪或跨屏越界 | 中 | 在 `companion-window.ts` 以当前窗口底边锚点向上重算 `y`，并基于所在显示器 `workArea` 做全包围钳制；`data/window-state.json` 损毁自动回退默认居中位 |
| 全局快捷键 `Alt+Space`（macOS `Option+Space`）与第三方启动器冲突 | 中 | 注册失败捕获并返回 `hotkeyConflict: true` 降级，不报错阻塞启动；设置页提供白名单预设快捷键切换或关闭，菜单栏托盘始终兜底可达 |
| 拆除 `VisualWorkspacePage`/`LiveViewport`/`BrowserTreeRail` 波及 152 项 Electron 测试与 Vitest 夹具 | 高 | Task 4–5 先保持既有壳体正常编译运行，Task 6 集中接管入口并逐项按行为迁移 Vitest 与 `electron-real-*`、`react-workspace-ui.mjs`（预先说明超文件数） |
| 后台 Run 完成或人工待办弹窗抢走 Chrome/编辑器焦点，或切去 Chrome 过滑块导致轻卡闪退 | 高 | 宿主在 Run 完成/待办时只发 `companionEvent` 变更胶囊色态，严禁调 `window.focus()`；仅用户热键/点托盘/点胶囊聚焦，且 `blur` 事件不自动收起 `expanded`/`wide` 卡片 |

### Phase 3：有序任务拆解（单步 `≤ 3–5` 源码文件，先验收再推进）

- [x] **Task 1：扩展与桥接透传 `openerTabId` 及标签更新内部订阅**（Scope: S · 3 源码 + 1 测试 · Depends on: None）
  - **Description**：在 MV3 扩展 `sanitizeTab` 中透传正整数 `openerTabId`；更新 `browserTabSchema`（可选 `openerTabId`）并在 `BrowserBridgeServer` 暴露仅供主进程内部消费的 `onTabUpserted(listener) => unsubscribe`（不进 IPC）。
  - **Acceptance**：扩展回传新建衍生标签时 `BrowserTreeSnapshot` 与 `onTabUpserted` 均包含正确 `openerTabId`；缺失或非正整数时安全忽略；非法字段仍被 Zod `.strict()` 拒绝。
  - **Verify**：`node --check extensions/chromium/*.js && npm run check && node --test test/browser-bridge.test.ts && git diff --check`。
  - **Files**：`extensions/chromium/background.js`、`src/browser-bridge-contract.ts`、`src/browser-bridge.ts`、`test/browser-bridge.test.ts`。
  - **验证记录（2026-11-27）**：已完成 `sanitizeTab` 正整数 `openerTabId` 透传、`browserTabSchema` 与 `BrowserTabUpsertedEvent` 契约扩展、`BrowserBridgeServer.onTabUpserted` 监听器隔离/谱系保留（同 `tabId` 后续 `tab_upserted` 省略 `openerTabId` 时保留原 `openerTabId`）及单测/回环集成测试；同步完成旧路线文档冲突清理并删除 6 份废弃 `v2-demo-*` 原型文件。已通过 `node --check extensions/chromium/*.js`、`npm run check`（`tsc --noEmit` + `Pi SDK check passed (1.6.0)`）、`node --test test/browser-bridge.test.ts`（**25/25**，0 失败/跳过）、`npm run test:ui -- test/ui/design-tokens.test.tsx`（**5/5**）及 `git diff --check`。**未覆盖边界**：尚未在真机日常 Chrome 跑真实网页点击弹窗、未运行全套无关后端/UI 回归（待后续 `Checkpoint A` 全量运行），未执行 `git commit`。

- [x] **Task 2：`click` 自动跟随新标签、`STALE_REF` 源头防抖与关键节点高清 PNG 截图**（Scope: M · 6 处契约/驱动/提示词联动 + 2 测试，预先说明因跨进程契约与提示词同步略超 5 文件 · Depends on: Task 1）
  - **Description**：为 `browserResultDataSchema` 新增可选 `openedTab`、为 `eventSchema.browserAction` 新增可选 `openedTabId`；在 `BrowserPeerSession.execute('click')` 捕获同 `openerTabId` 衍生新标签并返回 `openedTab`；新增可选 `BrowserPeer.captureScreenshot()`（仅复用已连接 `BrowserDriver`，不主动 `attach`）；`Workbench` 在进入 `request_user_input` 前及 Run 成功收尾前（该 Run 用过浏览器且最新目标页无截图时）尽力自动补采 1 张 PNG 并写入工作记录；同步 `pi-session.ts`、`pi-browser.ts`、`agent-skill-catalog.ts` 提示词明确“新开/切页/跨轮先 `observe` 防 `STALE_REF`”与“无网页可纯对话”。
  - **Acceptance**：真实 Chromium 点击 `target="_blank"` 链接后 `click` 返回新 `openedTab` 且 `agent_events.browserAction` 记录 `openedTabId`；无新页时不受影响；Run 交付前与 `request_user_input` 前自动留存可读取的高清 PNG（已有截图时不重复抓，失败不阻断流程）；提示词不再强制纯对话调 `list_tabs`。
  - **Verify**：`npm run check && npm run build && node --test --test-concurrency=1 test/browser-peer.test.ts test/workspace.test.ts test/pi-session.test.ts && git diff --check`。
  - **Files**：`src/agent-contract.ts`、`src/domain.ts`、`src/browser-driver.ts`、`src/browser-peer.ts`、`src/workbench.ts`、`src/pi-session.ts`、`src/pi-browser.ts`、`src/agent-skill-catalog.ts`、`test/browser-peer.test.ts`、`test/pi-session.test.ts`。
  - **验证记录（2026-11-27）**：已完成 `openedTab` / `openedTabId` 契约扩展、`BrowserDriver.screenshot()`、`BrowserPeerSession.executeClick`（点击前记录既有标签集 + 监听 `onTabUpserted` + 150ms 异步兜底等待、`close()` 唤醒、`summarizeBrowserAction` 新标签摘要）与 `captureScreenshot()`（仅复用已连接驱动、PNG 写盘复用 `saveScreenshot`）、`Workbench` 在 `request_user_input` 前与交付前自动尽力补采 PNG（同页未变更且已有截图时不重复抓、失败不阻断、纯对话零触碰驱动，`open_tab` 同步记录 `tabId`），以及 `pi-browser.ts` / `pi-session.ts` / `agent-skill-catalog.ts` 提示词更新。已通过 `npm run check`（`tsc --noEmit` + `Pi SDK check passed (1.6.0)`）、`npm run build`、`node --test --test-concurrency=1 test/browser-peer.test.ts test/browser-driver.test.ts test/workspace.test.ts test/pi-session.test.ts test/pi-browser-runtime.test.ts test/agent-skills.test.ts`（**67/67**，0 失败/跳过）与 `git diff --check`。**未覆盖边界**：`click` 测试使用隔离 Chromium + 模拟扩展推送 `tab_upserted`，尚未在真机日常 Chrome 与真实外部大模型端到端跑 `target="_blank"` 衍生弹窗（规划归 `Checkpoint A` / `Checkpoint B`）；暂未跑前端 Vitest 与 Electron 全套回归，未执行 `git commit`。

- [x] **Task 3：彻底删除持续 `screencast` 推流与 `LiveViewHub`（替换即删旧）**（Scope: M · 删 2 文件 + 驱动/IPC 清理与测试同步，预先说明涉及主进程与 IPC 胶水及测试清理 · Depends on: Task 2）
  - **Description**：删除 `src/live-view.ts` 与 `test/live-view.test.ts`；移除 `BrowserDriver` 的 `startScreencast`/`stopScreencast`/`captureSettleFrame`/`jpegSize`、移除 `BrowserPeer.onFrame`、移除 `CdpRelay` 中仅服务于 screencast 生命周期的残留；清理 `Workbench` 活跃 peer 监听、`contract.ts`/`ipc-channels.ts`/`preload.ts`/`ipc-actions.ts`/`main.ts` 中的 `subscribeLiveView`/`unsubscribeLiveView`/`liveView` 与 `toggleMaximize`（同时将 `LiveViewport.tsx`/`trajectory.ts` 清理为仅保留静态图证与失败标记的过渡壳体以确保编译通过，完整替换留待 Task 6）。
  - **Acceptance**：代码库零 `LiveViewHub`、`startScreencast`、`subscribeLiveView`、`onLiveView`、`toggleMaximize` 残留引用；IPC 通道审计与全量后端测试全绿；断开/退出后用户浏览器标签 100% 保留。
  - **Verify**：`npm run check && npm run build && node --test --test-concurrency=1 test/browser-driver.test.ts test/browser-peer.test.ts test/cdp-relay.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts && git diff --check`。
  - **Files**：删除 `src/live-view.ts`、`test/live-view.test.ts`；修改 `src/browser-driver.ts`、`src/browser-peer.ts`、`src/cdp-relay.ts`、`src/workbench.ts`、`src/electron/{contract.ts,ipc-channels.ts,preload.ts,ipc-actions.ts,main.ts}`、`src/renderer/features/live/{LiveViewport.tsx,trajectory.ts}`、`test/{browser-driver.test.ts,browser-peer.test.ts,cdp-relay.test.ts,browser-bridge.test.ts,electron-ipc-channels.test.ts,electron-ipc.test.ts,electron-profile.test.ts,electron-real-screenshot.test.js,react-workspace-ui.test.js,fixtures/react-workspace-ui.mjs,ui/*}`。
  - **验证记录（2026-11-27）**：已彻底删除 `src/live-view.ts` 与 `test/live-view.test.ts`；清理 `BrowserDriver`（去除 `startScreencast`/`stopScreencast`/`captureSettleFrame`/`jpegSize`）、`BrowserPeerSession`（去除 `onFrame`/`BrowserPeerFrame`/`syncScreencast`，保留 `currentTarget()` 与 `captureScreenshot()`）、`CdpRelay`（去除 `browserSessionId`/`screencastSession`/`streamHandling`/`isStreamLifecycle` 及 `Target.attachToTarget` 伪会话分支，保留 FIFO `commandHandling` 与真实 `children` 子会话路由）、`Workbench`（去除 `#browserPeers`/`activeBrowserPeer`/`onBrowserPeerChange`/`assertTask`）、Electron IPC（去除 `toggleMaximize`/`subscribeLiveView`/`unsubscribeLiveView`/`IPC_EVENTS.liveView`/`onLiveView`，通道数从 37→34、事件从 1→0）及 `LiveViewport.tsx`/`trajectory.ts` 过渡形态（去除实时订阅与双击最大化，保留静态截图查看与失败码徽标）。已通过：`rg` 残留审计（`LiveViewHub|startScreencast|stopScreencast|captureSettleFrame|activeBrowserPeer|onBrowserPeerChange|\bscreencast\b|...` 零命中，仅剩测试中的否定存在断言与过渡期 `.live-viewport` CSS 选择器）；`npm run check`（`tsc --noEmit` + `Pi SDK check passed (1.6.0)`）；`npm run build`；`npm run test:ui`（**12 文件 / 197 用例全绿**）；`node --test --test-concurrency=1 test/browser-driver.test.ts test/browser-peer.test.ts test/cdp-relay.test.ts test/browser-bridge.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/electron-profile.test.ts test/electron-real-screenshot.test.js`（**58/58**，0 失败/跳过）；`GOALLEAD_UI_SIZES=1440x900 node --test test/react-workspace-ui.test.js`（**25/25**，含 24 场景真实 Electron + CSP 校验）；以及 `git diff --check`。**未覆盖边界**：未跑其余无关后端全量单测、六档全尺寸 `react-workspace-ui`（仅抽测 `1440x900`）与真机日常 Chrome + 真实模型实测（规划统一在 `Checkpoint A` 全量运行），未执行 `git commit`。

- [ ] **Checkpoint A（After Tasks 1–3，自动检查已完成，真实闭环未完成）**
  - `node --check extensions/chromium/*.js && npm run check && npm run build && npm test && git diff --check` 全部退出 `0`。
  - **自动化门禁记录（2026-11-27）**：定位并修复 [command-dock.test.tsx](../test/ui/command-dock.test.tsx) 在并发 Vitest 下的既有测试竞态（收起工作记录 `rAF` 异步回焦与 `#dock-pause`/`#dock-stop` 未取消查询重取冲突）；复跑全套门禁 `node --check extensions/chromium/*.js && npm run check && npm test && git diff --check` 全部退出 `0`：`npm run check`（`tsc --noEmit` + `Pi SDK check passed (1.6.0)`）、`npm run build`（经 `pretest`）、`npm run test:ui`（**12/12 文件、197/197 用例**，含此前连续两次独立全量复跑）与全量 Node/Electron 34 个测试文件 `node --test --test-concurrency=1 test/*.test.ts test/*.test.js`（**338/338**，含六档尺寸真实 Electron 24 场景 + `cross-breakpoint-resize` `146` 项，0 失败/跳过/取消）全部通过，`git diff --check` 无告警。**未覆盖边界**：本条保持未勾选，因尚未执行下方真机日常 Chrome + 真实外部大模型手工闭环验收，且未执行 `git commit`。
  - 待真实 Chrome + 真实模型实测验证：`openerTabId` 衍生新标签跟随、`STALE_REF` 处理、关键节点 PNG 留证与纯对话；后续 Task 4–6 已实施，真实闭环仍在 Checkpoint B 验收范围内。

- [x] **Task 4：Electron 单轻窗三态悬浮宿主 + 全局热键与菜单栏托盘**（Scope: M · 新建 1 状态机模块 + 5 处 IPC/宿主胶水 + 测试，预先说明 IPC 胶水与单测同步 · Depends on: Checkpoint A）
  - **Description**：新建 `src/electron/companion-window.ts`，实现四档尺寸（`pill: 260×48`、`command: 520×160`、`expanded: 460×640`、`wide: 760×680`）的底边锚定向上变形与 `workArea` 钳制、`data/window-state.json`（`0o600`，Zod `.strict()`）位置与白名单快捷键持久化；在 `main.ts` 改造主窗口为默认置顶可拖动圆角单轻窗（不再启动最大化）、注册 `globalShortcut`（默认 `Alt+Space`，冲突降级不报错）与菜单栏 `Tray`；新增白名单 IPC `getCompanionState`/`setCompanionMode`/`setCompanionHotkey` 与单向事件 `IPC_EVENTS.companionEvent`（`preload.ts` 仅暴露 `onCompanionEvent`）；确保后台事件绝不抢占焦点、切去 Chrome 不闪退展开卡。
  - **Acceptance**：`companion-window` 几何与持久化单测通过；IPC 安全审计无禁用词（`cdp`/`debugger`/`close`/`remove`）且不泄露原始事件或文件路径；真实 Electron 启动即呈底部居中悬浮态，热键/托盘可正常唤出并切换模式。
  - **Verify**：`npm run check && npm run build && node --test --test-concurrency=1 test/companion-window.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts && git diff --check`。
  - **Files**：新增 `src/electron/companion-window.ts`、`test/companion-window.test.ts`；修改 `src/electron/{contract.ts,ipc-channels.ts,preload.ts,ipc-actions.ts,main.ts}`、`test/{electron-ipc-channels.test.ts,electron-ipc.test.ts,electron-profile.test.ts,ui/mock-api.ts}`。
  - **验证记录（2026-11-27）**：已新建 [companion-window.ts](../src/electron/companion-window.ts)（四档尺寸底部居中锚定与向上变形、多屏 `workArea` 全包围钳制、`data/window-state.json` 原子 `0o600` 持久化、损坏/越界安全回退、白名单快捷键与冲突降级、仅用户唤出时聚焦），并完成 [contract.ts](../src/electron/contract.ts)、[ipc-channels.ts](../src/electron/ipc-channels.ts)、[preload.ts](../src/electron/preload.ts)、[ipc-actions.ts](../src/electron/ipc-actions.ts)、[main.ts](../src/electron/main.ts) 接入无边框置顶实色圆角单轻窗（`#f5f5f7`、取消启动最大化、`before-quit` 在 `lead.shutdown()` 确认后再注销快捷键与销毁托盘）及 `globalShortcut`/`Tray` 菜单；同步新增 [companion-window.test.ts](../test/companion-window.test.ts) 与更新 IPC/Profile/UI Mock 测试。已通过：`npm run check`（`tsc --noEmit` + `Pi SDK check passed (1.6.0)`）、`npm run build`、`node --test --test-concurrency=1 test/companion-window.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/electron-profile.test.ts`（**16/16**，含通道审计 37 invoke / 1 event 与真实 Electron 启动至 `260×48` 底部悬浮及四档切换/状态持久化）、`npm run test:ui`（**12 文件 / 197 用例**）及 `git diff --check`。**未覆盖边界**：[electron-real-pause.test.js](../test/electron-real-pause.test.js)、[electron-real-screenshot.test.js](../test/electron-real-screenshot.test.js) 与 [react-workspace-ui.test.js](../test/react-workspace-ui.test.js) 仍面向旧全屏工作台并依赖原 `1500×960` 大窗假设，按计划留待 Task 6 随三态 UI 入口一并迁移；未运行与窗口无关的其余后端测试，尚未在真实桌面会话手按 `Option+Space` 验证系统热键与日常 Chrome 联调，未执行 `git commit`。

- [x] **Task 5：极轻悬浮三态前端核心组件（`CompanionPill`、`TabPicker`、`CompanionShell`）**（Scope: M · 4 源码 + 1 新测试 · Depends on: Checkpoint A（契约接口就绪即可推进））
  - **Description**：在 `src/renderer/stores/shell.ts` 增加悬浮模式镜像与全局热键偏好配合状态（保留全部草稿/发送事务/待办答案隔离）；新建 `CompanionPill.tsx`（极简拖拽胶囊 + 任务执行步数、绿色完成提示与琥珀色待办提示）、`TabPicker.tsx`（默认自动带入当前 Chrome 活跃页，支持 `@` 搜索切换任意已连接浏览器标签、配对授权徽标或点 `×` 切为纯文本对话）与 `CompanionShell.tsx`（整合四态视图切换：胶囊态 / 快速命令条 / `460×640` 展开轻卡 / `760×680` 宽读态；展开态包含左上角轻量任务列表切换、顶部任务关联 Chrome 标签条点击调用 `focusBrowserTab` 直达真页面、自然排版的步骤时间线与自愈重试折叠降噪、关键节点高清 PNG 缩略卡点击放大、复用 `CommandDock`/`ResultCard`/`PendingForms`/`ModelFailureRecovery`/`UsagePage`/`SettingsDialog`）。
  - **Acceptance**：Vitest 单测覆盖胶囊四态切换与颜色/文字提醒、自动感知活跃页与 `@` 选页/`×` 转纯对话、任务关联标签条回跳、`STALE_REF` 等自愈重试折叠隐藏、高清图证卡片放大、`Esc` 收回且失去窗口焦点不自动收起展开卡。
  - **Verify**：`npm run check && npm run test:ui`（含新增 `test/ui/companion-shell.test.tsx`）。
  - **Files**：新增 `src/renderer/features/companion/{CompanionPill.tsx,TabPicker.tsx,CompanionShell.tsx}`、`src/renderer/styles/companion.css`、`test/ui/companion-shell.test.tsx`；修改 `src/renderer/stores/shell.ts`。
  - **验证记录（2026-11-27）**：已完成 [shell.ts](../src/renderer/stores/shell.ts) 悬浮模式/热键冲突镜像与目标选择模式（`auto` / `manual` / `none`）扩展（完整保留既有草稿与发送事务持久化）、新建 [CompanionPill.tsx](../src/renderer/features/companion/CompanionPill.tsx)（多态颜色+文案提示、拖拽手柄、冲突/热键标识）、新建 [TabPicker.tsx](../src/renderer/features/companion/TabPicker.tsx)（自动感知 Chrome 活跃页、`@` 搜索选页、`×` 纯对话锁定、CSP 安全 `data:image/` 图标与域名首字降级、4 位核对码配对审批）、新建 [CompanionShell.tsx](../src/renderer/features/companion/CompanionShell.tsx)（`pill`/`command`/`expanded`/`wide` 四态调度、`TaskHistory`、`deriveTaskTabs` 任务内关联标签跳回 Chrome、`buildCompanionTimeline` 自愈 `STALE_REF` 折叠、自动读取/校验并放大高清 PNG 静态截图卡、分层 `Esc` 与失焦不闪退、`UsagePage`/`PendingForms`/`ModelFailureRecovery`/`CommandDock` 复用）、新建 [companion.css](../src/renderer/styles/companion.css)（遵循 4px 栅格、`[8px, 40px]` 圆角、`>= 14px` 字号与纯中性令牌）及新建 [companion-shell.test.tsx](../test/ui/companion-shell.test.tsx)。已通过 `npm run check`（`tsc --noEmit` + `Pi SDK check passed (1.6.0)`）、`npm run build`（Electron 主进程、preload 与前端全量打包，**注：`App.tsx`/`app.css` 尚未切换至 `CompanionShell`，仍保持现有入口构建**）、`npm run test:ui`（**13/13 文件、203/203 用例全绿**，含 `companion-shell.test.tsx` 6/6 与既有 12 份 UI 回归 197/197）及 `git diff --check`。**未覆盖边界**：`CompanionShell` 与 `companion.css` 尚未接入 `App.tsx`/`app.css`/`SettingsDialog.tsx` 热键设置，未运行 Node/Electron 后端与真实窗口运行时测试（归 Task 6 接管入口与删旧迁移后全量验证），未执行 `git commit`。

- [x] **Task 6：接管主入口、接入热键设置并拆除旧大画布 UI 与迁移回归测试**（Scope: M · 入口切换 + 删旧大画布 + 迁移全部受影响 UI/Electron 测试，预先说明涉及删旧与全套 UI 回归夹具同步 · Depends on: Task 4, Task 5）
  - **Description**：将 `App.tsx` 切换为单一 `CompanionShell` 入口；在 `SettingsDialog.tsx` 的通用设置加入全局唤出热键预设选择与冲突状态提示（保留已有供应商滚动无遮挡与确认弹窗收紧微修复）；在 `ResultCard.tsx` 优化关键节点图证展示与噪声步折叠；**当步彻底删除** `VisualWorkspacePage.tsx`、`LiveViewport.tsx`、`BrowserTreeRail.tsx`、`trajectory.ts`、`TaskStatusIsland.tsx`、`visual-workspace.css` 与 `test/ui/{live-viewport,browser-tree-rail}.test.tsx`，同步迁移 `test/ui/*`、`test/fixtures/react-workspace-ui.mjs`、`test/electron-real-pause.test.js`、`test/electron-real-screenshot.test.js` 适配三态轻窗与零 CSP 报错。
  - **Acceptance**：旧大画布与伪直播组件零残留；全部 Vitest UI 测试、CSP 审计、三态尺寸下的真实 Electron 运行态测试与 `electron-real-*` 全绿；保留原有供应商滚动与确认弹窗修复断言。
  - **Verify**：`npm run check && npm run build && npm test && npm run test:ui:runtime && git diff --check`；核对 `rg "VisualWorkspacePage|LiveViewport|BrowserTreeRail|trajectory|TaskStatusIsland|visual-workspace|--vw-" src/ test/` 零残留。
  - **Files**：修改 `package.json`、`src/renderer/app/App.tsx`、`src/renderer/stores/shell.ts`、`src/renderer/features/tasks/task-message-gate.ts`、`src/renderer/features/companion/{CompanionShell.tsx,TabPicker.tsx}`、`src/renderer/features/live/{CommandDock.tsx,ResultCard.tsx,TaskHistory.tsx}`、`src/renderer/features/settings/SettingsDialog.tsx`、`src/renderer/pages/UsagePage.tsx`、`src/renderer/styles/{app.css,base.css,companion.css}`、`test/{electron-real-pause.test.js,electron-real-screenshot.test.js,react-workspace-ui.test.js,fixtures/react-workspace-ui.mjs}`、`test/ui/{app-shell,command-dock,companion-shell,design-tokens,interactions,result-card,settings-regressions,task-lifecycle,usage-page}.test.tsx`；删除 `src/renderer/pages/VisualWorkspacePage.tsx`、`src/renderer/features/live/{LiveViewport.tsx,BrowserTreeRail.tsx,trajectory.ts,TaskStatusIsland.tsx}`、`src/renderer/styles/visual-workspace.css`、`test/ui/{live-viewport,browser-tree-rail}.test.tsx`。
  - **验证记录（2026-11-27）**：已完成 [App.tsx](../src/renderer/app/App.tsx) 单一 `CompanionShell` 入口切换与 `⌘/Ctrl+,` / `⌘/Ctrl+K` 自动从胶囊/命令条展开至 `expanded` 卡片、[SettingsDialog.tsx](../src/renderer/features/settings/SettingsDialog.tsx) `#setting-companion-hotkey` 五档预设热键与 `#settings-hotkey-conflict` 冲突提示（保留供应商工具栏防遮挡与 `<= 420px` 紧凑弹窗）、[TabPicker.tsx](../src/renderer/features/companion/TabPicker.tsx) `#browser-pairing-dialog` 配对管理（零端口/Token 暴露、`.requestAnimationFrame` 防误抢焦点与关闭恢复过滤）、[CompanionShell.tsx](../src/renderer/features/companion/CompanionShell.tsx) 集成 [ResultCard.tsx](../src/renderer/features/tasks/ResultCard.tsx) 与分层 `Esc`/创建期保护、[base.css](../src/renderer/styles/base.css) `.icon-button:disabled` 对比度修复与 [companion.css](../src/renderer/styles/companion.css) 样式收敛；并当步物理删除 8 个旧文件（`VisualWorkspacePage.tsx`、`LiveViewport.tsx`、`BrowserTreeRail.tsx`、`trajectory.ts`、`TaskStatusIsland.tsx`、`visual-workspace.css`、`test/ui/live-viewport.test.tsx`、`test/ui/browser-tree-rail.test.tsx`），迁移全部 UI 与 Electron E2E/运行态夹具至 `260×48` / `520×160` / `460×640` / `760×680`。已通过：`rg -n "VisualWorkspacePage|LiveViewport|BrowserTreeRail|trajectory|TaskStatusIsland|visual-workspace|--vw-" src/ test/`（**0 命中**）、`node --check extensions/chromium/*.js`（退出 `0`）、`npm run check`（`tsc --noEmit` + `Pi SDK check passed (1.6.0)`）、`npm run build`、`npm test`（`npm run test:ui` **11/11 文件、174/174 用例全绿** + `node --test --test-concurrency=1 test/*.test.ts test/*.test.js` **246/246 全绿，含 `electron-real-pause` 与 `electron-real-screenshot`**）、`npm run test:ui:runtime`（`460×640` 25 场景含 `companion-modes` + `760×680` 24 场景共 **50/50 全绿**，零控制台/渲染/CSP 报错）及 `git diff --check`（退出 `0`）。**未覆盖边界（Checkpoint B 待办）**：真机日常 Chrome + 真实外部大模型手工闭环验收尚未执行（`Option+Space` 呼出、`target="_blank"` 衍生页总结与跳回 Chrome、人工登录/滑块保活、纯对话与停止退出保页），`git commit` / `git push` 未执行，等待用户确认后推进 Checkpoint B。

- [ ] **Checkpoint B（模块 1 完成验收）**
  - `node --check extensions/chromium/*.js && npm run check && npm run build && npm test && npm run test:ui:runtime && git diff --check` 全部退出 `0`。
  - 真机 Chrome + 真实模型手工验收 3 条黄金闭环：① `Option+Space` 自动带入百度页 → 点击热搜弹新页自动跟随总结 + 双标签跳回 Chrome + 高清截图卡 + 零 `[STALE_REF]` 红框；② 滑块/登录拦截胶囊琥珀提醒 → 去 Chrome 处理期间卡片不闪退 → 继续交付；③ `×` 清除目标完成纯对话与从零 `open_tab` 调研，停止与退出 100% 保留用户 Chrome 与标签。
  - 验收通过后同步 `PRODUCT.md`、`docs/architecture.md` 与 `docs/bugs.md`，进入模块 2（`parallel-companion`）规划。

---

## 历史微修复：供应商遮挡与旧画布双击（2026-11-27）

> 以下为当时的验证记录；旧画布及其双击行为已随 Task 6 删除，不能作为当前悬浮窗行为。

- [x] **供应商列表遮挡**：取消分组标题的第二层 `sticky`，保留搜索工具栏固定，消除工具栏与分组标题之间露出裁切文字/按钮的 13px 缝隙；新增 32 个未配置供应商的真实 Electron 滚动回归与截图。
- [x] **仅内侧框缩放窗口**：顶栏与空状态顶栏不再响应双击，同时移除标题的原生 drag 区域；双击 `.live-viewport__stage` 才调用既有 `toggleMaximize`，内部按钮保持原行为。
- [x] **启动显示逻辑核对（未改代码）**：`npm run start` 构建后启动 Electron；渲染层默认回工作台，优先恢复 `localStorage` 中仍存在的最后任务，否则选最近更新的未归档任务；无任务才显示首次使用页。已有任务只恢复界面与结果，不自动续跑 Agent。
- [x] **确认弹窗收紧与提示降噪**：删除/首次执行确认框统一最大宽 420px，删除框去除重复 padding 与按钮区多余间距；删除文案仅保留停止执行、永久删除和用量保留，首次授权仅保留真实网页后果、模型数据边界与不关闭用户浏览器。首次授权仍持久化，未取消安全确认。
- **验证**：新增回归在修复前失败、修复后通过；`npm run check`、`npm run test:ui`（202/202）、CSP 4/4、六档真实 Electron 152/152 与 `node --test test/electron-real-screenshot.test.js`（2/2，含真实双击放大→还原→放大）均退出 0；已自评供应商滚动及两种确认框在 1500×960、390×610 的截图，弹窗宽度/越界/重复 padding 有运行时断言。一次组件组合跑批的既有原标识重试用例未出现按钮，单独复跑与最终组件全量均通过。未重跑无改动后端全套测试，未做独立审阅或人工验收，未提交 Git。

---

## 历史已验收基线摘要（完整记录见 Git 历史）

- [x] **2026-11-22 项目大幅精简**：删除旧 REQ-030 冗余链路（6,994 行），收敛为 8 份核心文档并写入 [AGENTS.md](../AGENTS.md) 防跑偏铁律。
- [x] **2026-11-23 模块 1 `browser-bridge`**：完成 RFC 6455 本机回环 WS 服务端（`127.0.0.1:37219`）、Chromium MV3 扩展同步 `Browser → Tabs` 及单标签 `chrome.debugger` 转发并验收。
- [x] **2026-11-23 模块 2 `playwright-driver`**：完成 `CdpRelay`、`BrowserDriver`（10 个固定原子浏览器工具）并删除旧 Python `workers/browser/` 与 `browser_exec`，实机跑通双闭环并关闭 `BUG-0172 / BUG-0173`。
- [x] **2026-11-25 应用内一键授权升级**：扩展配对升级为 4 位核对码应用内一键审批与每浏览器独立持久凭证（`data/bridge.json`，`0o600`）。
- [x] **2026-11-26/27 模块 3 `visual-workspace` 与视觉系统重构**：完成旧 v2 单页视觉工作台替换、`Geist` + `reicon-react` + WCAG AA 90/10 中性令牌重构（Vitest 202/202、Node/Electron 346/346）；原旧模块 4 `parallel-wall`（2×2 监看墙）已于 2026-11-27 取消并由上方路线 B 替代。
