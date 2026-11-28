# CodeLead 当前架构与数据结构

## 模块分层

```text
Electron 主进程（可信宿主：src/electron/main.ts）
  ├─ Preload（preload.ts，暴露 onLiveView(listener) => unsubscribe）+ Typed IPC（contract.ts / ipc-channels.ts / ipc-actions.ts，含 window:maximize-toggle 等 37 项 invoke 通道）
  ├─ Workbench（src/workbench.ts）：全局单执行互斥、任务生命周期、暂停/核对继续、停止/归档/删除协调
  │    ├─ BrowserPeerSession（src/browser-peer.ts）→ BrowserDriver（src/browser-driver.ts）→ CdpRelay（src/cdp-relay.ts）
  │    └─ LiveViewHub（src/live-view.ts）：延迟 ack 背压帧与轨迹推送（IPC_EVENTS.liveView / browser:live-view）
  ├─ Store（src/store.ts / agent-store.ts / workspace-store.ts）：SQLite schema v8
  ├─ BrowserBridgeServer（127.0.0.1 回环 WS）：browser-bridge-contract.ts / loopback-ws.ts / browser-bridge.ts ↔ extensions/chromium/
  └─ PiHost / PiSession（src/pi-host.ts / pi-session.ts，运行在 utilityProcess）
       ├─ 固定原子浏览器工具（src/pi-browser.ts，经 peer_request{kind:'browser'} 调主进程）：
       │    list_tabs / open_tab / focus_tab / navigate / observe / click / fill / press / scroll / wait_for
       ├─ submit_plan
       ├─ request_user_input
       └─ load_skill

React Renderer（不可信呈现边界：src/renderer/）
  ├─ AppShell（App.tsx / stores/shell.ts）
  ├─ VisualWorkspacePage（src/renderer/pages/VisualWorkspacePage.tsx，v2 单页视觉工作台）
  │    ├─ hooks/use-browser-tree.ts（标签树轮询共享 Hook）
  │    └─ features/live/（BrowserTreeRail / LiveViewport / trajectory / TaskStatusIsland / CommandDock / ResultCard / PendingForms / ModelFailureRecovery / TaskHistory）
  └─ UsagePage / SettingsDialog
```

## 核心边界与身份

- **三层身份分离**：`Task`（工作对象）→ `Session`（参与者会话，`task_participants` 关联）→ `Run`（`agent_turns` 中的单次执行）。宿主在每次消息、审批、方案、截图与用量操作前校验身份归属。
- **固定工具与工作区**：每个 Task 原子创建一个内置 `Browser Agent`，固定授予 13 个工具——10 个固定原子浏览器工具（`list_tabs`、`open_tab`、`focus_tab`、`navigate`、`observe`、`click`、`fill`、`press`、`scroll`、`wait_for`）及 `submit_plan`、`request_user_input`、`load_skill`；Browser 工作区位于用户数据目录下的 `browser-tasks/<sessionId>`（用于保存该 Session 登记的 `observe` 静态截图），Pi 会话文件位于 `sessions/<sessionId>`。
- **停止与生命周期**：暂停、取消、归档与删除均经 `Workbench` 串行协调并等待进程确认退出及调试会话 `detach`；活动任务归档先取消执行与待办并等待停止成功后才写入 `archivedAt`。
- **CSP 与通信**：主进程生产与开发模式统一使用每次启动生成的 UUID nonce CSP（`src/electron/csp.mjs`，兼容内联 `data:image/` favicon 兜底与实时画面渲染）；Renderer 仅通过白名单 `window.goallead` 调用 IPC（含 `onLiveView(listener) => unsubscribe` 实时订阅），不暴露文件系统或任意 CDP 能力，且目标标签 `target` 元数据与执行绑定仅由主进程/Workbench 持有校验。

## SQLite 存储结构（`tasks.sqlite`，`user_version = 8`）

| 表名 | 所有者 | 职责与保留策略 |
| --- | --- | --- |
| `agents` | `AgentRecords` | 会话记录、状态、进程 PID、代数与 `sessionFile` 引用 |
| `agent_messages` | `AgentRecords` | 任务内对话消息（级联随 Session 删除） |
| `agent_turns` | `AgentRecords` | 每次执行 Run 的请求 ID、状态、耗时、结果与失败分类 |
| `agent_events` | `AgentRecords` | 自增执行事件、待办交互请求、方案与截图路径引用 |
| `workspace_tasks` | `WorkspaceRecords` | 任务标题、主 Session、暂停/归档标记与待核对 Run ID |
| `task_participants` | `WorkspaceRecords` | Task 与内置 Browser Agent 快照绑定关系 |
| `usage_records` | `WorkspaceRecords` | 按 `session_id + entry_id` 去重的真实 SDK 用量快照；**删除任务后保留** |

`agent_events.data` 的可选 `browserAction` 由主进程按当前 Session 和 Run 写入，随对应事件保留或删除。它记录固定动作名称、可选浏览器及标签身份、完成或失败状态、失败码、简短摘要、可选视口坐标与截图相对路径；不保存填写内容或页面快照。截图文件位于该 Session 的 Browser 工作区，读取时仍校验事件归属和文件边界。

以下文件默认位于 Electron `app.getPath('userData')` 根目录（macOS 默认 `~/Library/Application Support/GoalLead`，可通过 `GOALLEAD_USER_DATA_DIR` 覆盖），独立于 `tasks.sqlite`，不随任务删除或库重建而被清理：

- `data/pi/settings.json`、`data/pi/auth.json`：全局默认模型、思考等级与供应商认证凭证；
- `data/bridge.json`：权限 `0o600` 的 v2 每浏览器授权配置，保存独立 24 字节凭证、授权时扩展 `extensionOrigin` 与时间；旧版全局配对码启动时迁移为空授权列表，须经一次应用内「允许」重配；
- `logs/main.log`、`logs/pi-worker.log`：Pino JSONL 结构化日志；
- `scripts/oauth-page.mjs` 与 `scripts/install-oauth-page.mjs`：Pi OAuth 回调页面与安全安装器。

## 已知安全边界

- 固定原子浏览器工具在 Pi 工具层（TypeBox）与主进程 `peerActionSchema`（Zod `.strict()`）双重校验，仅放行无凭据 `http:` / `https:` URL 与白名单按键；禁止执行任意 JS/Python、禁止读写宿主文件系统、不提供关闭标签或窗口的工具；遇验证码、滑块安全验证或登录拦截时严禁绕过，须经 `request_user_input` 交由用户在浏览器手动处理。
- `BrowserBridgeServer`（绑定 `127.0.0.1`、校验证扩展 `Origin: chrome-extension://`、4 位核对码应用内审批与 v2 每浏览器独立凭证）与 `CdpRelay`（绑定 `127.0.0.1` 随机端口/随机路径口令、拒绝带 `Origin` 的浏览器页面连接）均将原始 CDP 限制在 Electron 主进程内部，不进入 Renderer 与 `utilityProcess`；真实 token 仅经扩展 WS 下发并保存在 `bridge.json` 与扩展本地存储，Renderer 只能读取待审批核对码和已授权摘要。
- 截图读取（`Workbench.readScreenshot`）必须校验已登记的 `finished` 事件或 `browserAction.screenshot`、相对路径、`realpath` 目录边界、`<= 10 MiB` 体积与 PNG 文件头魔数。

## 演进架构进展（当前运行模块 1–3 基线，下一阶段切换路线 B）

```text
Electron 主进程（可信宿主）
  ├─ PiHost / PiSession（保留模型目录、OAuth/API Key、思考等级与用量统计）
  │    └─ 10 个固定原子浏览器工具（list_tabs / open_tab / focus_tab / navigate / observe / click / fill / press / scroll / wait_for）
  │         └─ Playwright 驱动引擎（ariaSnapshot + 空间光标轨迹 + 延迟 ack 节流 screencast 实时帧流与停流定格帧）
  ├─ LiveViewHub（IPC_EVENTS.liveView / browser:live-view 推送；Preload onLiveView(listener) => unsubscribe）
  ├─ BrowserBridgeServer（127.0.0.1 回环 WS + Origin 绑定 + 应用内审批 + 每浏览器独立凭证）
  │    └─ 极薄 Chromium MV3 扩展（Chrome / Edge / Arc：一键请求连接 + 4 位核对码 + 标签父子树同步 + 单标签 chrome.debugger 转发）
  └─ VisualWorkspacePage（v2 单页视觉优先工作台，已替代过渡期旧三栏布局与 dockview-react）
```

- **信任与沙箱边界**：Renderer 生产模式保持 `connect-src 'none'`（兼容 `data:image/` favicon/实时画面内联展示），仅通过 `window.goallead` 白名单 IPC 读取标签树或请求聚焦/打开 `http(s):` 链接，绝不直接暴露文件系统或原始 CDP；浏览器授权仅开放 `browser:respond-pairing` / `browser:revoke-pairing` / `browser:reveal-extension`，`getBrowserBridgeInfo()` 不含 `pairingToken`，访达定位只使用宿主扩展目录；`target` 执行绑定与归属校验严格留在主进程/Workbench（不信任扩展传回的元信息覆盖目标权限）。
- **保护用户浏览器**：扩展与桥接在断开、停止、归档或退出应用时仅 `detach` 已附加的调试会话并关闭本机 WebSocket，严禁关闭用户日常浏览器进程或已有标签页。
- **渐进替换**：模块 2 已完成旧 Python `workers/browser/` 与 `browser_exec` 清理；模块 3 已完成持续 screencast 帧流、延迟 ack 背压、`CdpRelay` FIFO 调度及 v2 单页视觉工作台替换，并拆除过渡期旧三栏 UI 与 `dockview-react`；下一步将按 **路线 B** 推进：先由 `companion-browser-flow` 拆除 `screencast`/`LiveViewHub` 与大画布外壳、切入极轻悬浮单轻窗个人助手（含 `openerTabId` 新标签自动跟随与关键节点高清图证），验收后由 `parallel-companion` 解锁按标签页互斥多任务并发与独立 Chrome 任务窗（原旧模块 `parallel-wall` 2×2 监看墙已取消）。

## Pi SDK 依赖与升级维护

- **锁版与薄适配边界**：`package.json` 中的 `@earendil-works/pi-ai` 与 `@earendil-works/pi-coding-agent` 必须严格锁定同一精确版本（禁止 `^` / `~` / `*`）。仅允许 5 个适配文件直接导入 Pi SDK：`src/pi-agent.ts`、`src/pi-session.ts`、`src/pi-browser.ts`、`src/task-interaction.ts`、`src/agent-skills.ts`；Electron 主进程、Workbench 与 Renderer 一律通过内部契约层交互。
- **核心运行时契约（由 `npm run check:pi-sdk` 自动校验）**：
  - `ModelRuntime.prototype.settleCredentialWrites`：短生命周期 worker 退出与会话关闭前必须等待凭证写盘落盘，防止单次消费的 OAuth 刷新令牌丢失；
  - `CURRENT_SESSION_VERSION = 3`：与 `src/pi-session.ts` 中会话 JSONL header / message / entry 的 Zod schema 对齐；
  - `scripts/install-oauth-page.mjs`：通过精确 `pi-ai` 版本号与上游 `dist/utils/oauth-page.js` SHA-256 门禁校验后再覆盖安装 GoalLead 回调页 `scripts/oauth-page.mjs`；
  - 目录测试 fixture 约束：`test/pi-catalog-lifecycle.test.ts` 与 `test/fixtures/pi-worker-*` 须使用合成模型 ID 与动态未来 `Last-Modified`，避免与新版本内置模型快照产生覆盖冲突。
- **标准升级清单**：
  1. **同步锁版**：执行 `npm outdated @earendil-works/pi-ai @earendil-works/pi-coding-agent`，并用 `npm install --save-exact @earendil-works/pi-ai@<ver> @earendil-works/pi-coding-agent@<ver>` 同步升级。
  2. **审阅 OAuth 补丁**：对比 `node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js` 上游改动与 SHA-256，更新 `scripts/install-oauth-page.mjs` 与 `test/oauth-page.test.js`，随后执行 `npm run build` 重新安装回调页。
  3. **校验 SDK 契约**：执行 `npm run check:pi-sdk`；若 `CURRENT_SESSION_VERSION` 或 API 签名变动，同步更新 `src/pi-session.ts` 或对应适配文件。
  4. **定向回归**：执行 `npm run check && npm run build && node --test test/oauth-page.test.js test/pi-sdk-check.test.js test/pi.test.ts test/pi-catalog-lifecycle.test.ts test/pi-host.test.ts test/pi-session.test.ts test/pi-auth.test.ts test/pi-settings.test.ts test/pi-network.test.ts test/model-failure.test.ts test/pi-worker-runtime.test.js && npm run test:ui`。
  5. **打包烟测**：执行 `npm run package:dir && npm run package:smoke`，在隔离用户目录确认打包产物正常启动且模型目录可用。
