# WALLA 当前架构与数据结构

> 当前渲染层处于极简空白占位壳状态；下文真实描述仓库现有已验证的宿主与引擎代码结构。未来向双窗形态、并发调度与 SQLite v9+ 演进的设计见 [ADR-0001](./adr/0001-dual-window-companion-topology.md)、[ADR-0002](./adr/0002-local-capability-sandbox-and-approval.md) 与 [规划地图](../.scratch/walla-desktop-assistant/map.md)。

## 当前模块分层

```text
Electron 主进程（可信宿主：src/electron/main.ts）
  ├─ CompanionWindow（src/electron/companion-window.ts）：当前单悬浮窗几何、位置与热键状态
  ├─ Preload + Typed IPC（contract.ts / ipc-channels.ts / ipc-actions.ts）
  ├─ Workbench（src/core/workbench.ts）：当前单执行互斥、任务生命周期与停止/归档/删除协调
  │    └─ BrowserPeerSession（src/browser/browser-peer.ts）→ BrowserDriver（src/browser/browser-driver.ts）→ CdpRelay（src/browser/cdp-relay.ts）
  ├─ Store（src/storage/store.ts / agent-store.ts / workspace-store.ts）：SQLite schema v8
  ├─ BrowserBridgeServer（127.0.0.1 回环 WS）：src/browser/{browser-bridge-contract,loopback-ws,browser-bridge}.ts ↔ extensions/chromium/
  └─ PiHost / PiSession（src/pi/pi-host.ts / pi-session.ts，运行在 utilityProcess）
       ├─ 固定原子浏览器工具（src/pi/pi-browser.ts，经 peer_request{kind:'browser'} 调主进程）
       ├─ submit_plan / request_user_input（src/core/task-interaction.ts）
       └─ load_skill（src/pi/agent-skills.ts）

React Renderer（不可信呈现边界：src/renderer/）
  └─ 极简空白 WALLA 占位壳（App.tsx / main.tsx / index.html）
```

## SQLite 存储结构（`tasks.sqlite`，`user_version = 8`）与用户数据隔离

| 表名 / 文件 | 所有者 / 位置 | 职责与保留策略 |
| --- | --- | --- |
| `agents` / `agent_messages` / `agent_turns` / `agent_events` | `AgentRecords` | 会话、消息、执行轮次与结构化动作/截图事件 |
| `workspace_tasks` / `task_participants` | `WorkspaceRecords` | 当前任务记录与参与者快照（待 v9+ 解耦固定 `Browser Agent`） |
| `usage_records` | `WorkspaceRecords` | 无外键快照表，按 `session_id + entry_id` 去重；**任务删除或库迁移时严格保留** |
| `data/pi/settings.json`、`auth.json`、`models*.json` | `PiHost` / `ModelRuntime` | 独立于任务库之外的用户模型与认证状态，严禁清理 |
| `data/bridge.json`、`data/window-state.json` | 主进程 | `0o600` 每浏览器独立授权凭证与窗口/热键状态 |

## 已知安全边界

- **Browser 工具与调试隔离**：浏览器工具经 TypeBox + `peerActionSchema`（Zod `.strict()`）双重校验，仅放行无凭据 `http:` / `https:` URL；`BrowserBridgeServer`（校验 `Origin: chrome-extension://`、4 位核对码与独立凭证）与 `CdpRelay`（随机端口与路径口令）把原始 CDP 严锁在主进程内；断连或退出绝不关闭用户浏览器或标签。
- **CSP 与文件校验**：`src/electron/csp.mjs` 维持严格 nonce CSP（生产态 `connect-src 'none'`、`img-src 'self' data:`）；静态截图读取校验事件归属、相对路径、`realpath` 边界、`<= 10 MiB` 与 PNG 魔数。

## Pi SDK 依赖与升级维护

- **锁版与薄适配边界**：`package.json` 中的 `@earendil-works/pi-ai` 与 `@earendil-works/pi-coding-agent` 严格锁定同一精确版本（`1.6.0`），仅允许 5 个适配文件直接导入 Pi SDK：`src/pi/pi-agent.ts`、`src/pi/pi-session.ts`、`src/pi/pi-browser.ts`、`src/core/task-interaction.ts`、`src/pi/agent-skills.ts`。
- **核心运行时契约（由 `npm run check:pi-sdk` 自动校验）**：包括 `ModelRuntime.prototype.settleCredentialWrites`、`CURRENT_SESSION_VERSION = 3` 与 `scripts/install-oauth-page.mjs` 的 SHA-256 回调页安装校验。
