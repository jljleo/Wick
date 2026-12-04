# WALLA 当前架构与数据结构

> 双窗伴侣与经典工作台前端已落地，下文真实反映当前已验证的宿主、引擎与渲染层结构。未来向 Phase 2–4（按需看屏、本地能力沙箱、不限并发调度与 SQLite v9+）演进的设计见 [ADR-0001](./adr/0001-dual-window-companion-topology.md)、[ADR-0002](./adr/0002-local-capability-sandbox-and-approval.md) 与 [规划地图](../.scratch/walla-desktop-assistant/map.md)。

## 当前模块分层

```text
Electron 主进程（可信宿主装配：src/electron/main.ts → createHostApp，src/electron/host-app.ts）
  ├─ HostOsAdapter（main.ts）：唯一接触 Electron 原语的薄适配，注入窗口/托盘/菜单/对话框/快捷键/IPC 绑定与 utilityProcess
  ├─ HostApp（src/electron/host-app.ts）：可注入 OS 端口的组装 seam，无模块级可变状态，start()/shutdown() 生命周期与 IPC 校验路由
  │    └─ DeliveryObserver（src/electron/delivery-observer.ts）：纯函数投递判定（deliveryKeys / collectUnreadDeliveryIds / shouldShowDelivery / createDeliveryObserver）
  ├─ DualWindowController（src/electron/window-topology.ts）：无框桌面伴侣 Panel 与主工作台双窗生命周期、窗口几何/热键/主题持久化（data/window-state.json v2）
  ├─ 声明式 IPC（ipc-manifest.ts → preload.ts / ipc-actions.ts）：单一纯数据注册表同时驱动 Preload 暴露、Zod `.strict()` 入参校验与成功后的同步广播作用域
  ├─ Workbench（src/core/workbench.ts）：任务生命周期、停止/归档/删除协调与能力/协同/调度委托
  │    ├─ InterventionCoordinator（src/core/intervention-coordinator.ts）：Plan/Input 的唯一阻塞等待状态机、一次性应答校验与取消清理；Approval 仅内部类型预留，无 producer/IPC
  │    ├─ ExecutionScheduler（src/core/execution-scheduler.ts）：Run 串行互斥、常驻进程池回收与唯一权威 timeoutMinutes 计时器（人工等待期间暂停）
  │    └─ CapabilityHub（src/core/capability-hub.ts）
  │         └─ BrowserCapability（src/browser/browser-capability.ts，首个 adapter）→ BrowserPeerSession → BrowserDriver → CdpRelay
  ├─ Store（src/storage/store.ts / agent-store.ts / workspace-store.ts / workspace-view.ts / domain.ts）：SQLite schema v8 + 版本化迁移 runner seam
  ├─ BrowserBridgeServer（127.0.0.1 回环 WS）：src/browser/{browser-bridge-contract,loopback-ws,browser-bridge}.ts ↔ extensions/chromium/
  └─ PiHost（src/pi/pi-host.ts）分别驱动两个独立 utilityProcess 入口
       ├─ 控制面 src/pi/pi-control-worker.ts：登录、目录刷新、模型探测，只接受 piWorkerInputSchema
       └─ 常驻会话 src/pi/pi-session-worker.ts → src/pi/pi-session.ts：只接受 residentInputSchema
            ├─ 能力工具装配（src/pi/pi-browser.ts browserToolkit，经 peer_request{kind:'capability', capability:'browser'} 调主进程；agent_turn 每轮携带当前 maxTurns）
            ├─ submit_plan / request_user_input（src/core/task-interaction.ts）
            └─ load_skill（src/pi/agent-skills.ts，SkillRegistry：静态技能目录 + 工具装配，无运行时 Pi SDK 加载）

React Renderer（不可信呈现边界：src/renderer/）
  ├─ companion/：无框桌面 WALLA 伴侣、投喂口 CommandBar 与 GlanceBubble
  ├─ workbench/：左栏导航、常驻对话、Run 执行时间轴、Artifact 画廊与 Intervention 面板
  ├─ settings/：七分组设置页（4 个可用基础/浏览器分组 + 3 个后续能力预览）
  ├─ store/app-store.ts：双窗同步 Zustand 状态管理
  └─ components/：SafeMarkdown、QuickLookView 与共享 UI 原语
```

### 执行、恢复与宿主关闭契约

- `ExecutionScheduler` 是 `timeoutMinutes` 的唯一 Run 执行计时器。暂停/取消先给正常 abort 1.5 秒交接窗口；Worker 仍不响应时复用常驻进程的有界关闭，无法确认退出返回可重试的 409，保留 PID 与执行门禁，不提前 settle。正常 abort 后仍复用空闲 Worker。
- Plan/Input 在回答成功落库后同步消费 live waiter；持久化失败保留可重试等待项，同一 Session 仍有其他阻塞等待时不恢复 Run 计时。暂停任务不能通过历史待办隐式启动 Run，须先取消待办再走明确的「调整并继续」。崩溃恢复保留持久化有效待办及其回答能力，不追加伪终态事件。
- 浏览器 `cleanupSession()` 无论 detach 成败都失效旧 peer 缓存；当前 Run 保留真实释放失败，后续 Run 按需建立新 peer。空闲 Worker 回收与手动退出共享退出记账，自动回收持久化 `exitReason='idle'`。
- `HostApp.shutdown()` 与 `before-quit` 共用唯一幂等资源关闭流程，清理 IPC、快捷键、托盘、监听器、Workbench、PiHost、BrowserBridge 与 Store；公开 shutdown 不调用 `app.quit()`，失败可重试，原生 before-quit 成功后才继续退出。

## SQLite 存储结构（`tasks.sqlite`，`user_version = 8`）与用户数据隔离

全新空库在同一事务中建立 v8 schema 与 `PRAGMA user_version=8`，再执行注入的增量迁移；任一步失败均完整回滚。默认实际版本仍为 v8，模拟 v9 仅用于迁移 seam 测试。

| 表名 / 文件 | 所有者 / 位置 | 职责与保留策略 |
| --- | --- | --- |
| `agents` / `agent_messages` / `agent_turns` / `agent_events` | `AgentRecords` | 会话、消息、执行轮次与结构化动作/截图事件 |
| `workspace_tasks` / `task_participants` | `WorkspaceRecords` | 当前任务记录与参与者快照（待 v9+ 解耦固定 `Browser Agent`） |
| `usage_records` | `WorkspaceRecords` | 无外键快照表，按 `session_id + entry_id` 去重；**任务删除或库迁移时严格保留** |
| `data/pi/settings.json`、`auth.json`、`models*.json` | `PiHost` / `ModelRuntime` | 独立于任务库之外的用户模型与认证状态，严禁清理 |
| `data/bridge.json`、`data/window-state.json` | 主进程 | `0o600` 每浏览器独立授权凭证与窗口/热键状态 |

### `data/window-state.json`（v2）字段字典

`DualWindowController`（`src/electron/window-topology.ts`）维护的持久化 JSON，通过 `persistedStateSchema` 校验，首次读取 v1 或写入时统一写为 `version: 2`（权限 `0o600`）：

| 字段 | 类型 | 默认值 | 生命周期与语义 |
| --- | --- | --- | --- |
| `version` | `2`（字面量） | `2` | 契约版本号；读取旧版或写入时强制写为 `2` |
| `x`、`y` | `int`（`[-32768, 32768]`，成对可选） | 主屏幕工作区右下角伴侣锚点（边距 `24px`，`124x124`） | 伴侣悬浮头像屏幕坐标；拖拽结束或重置位置后写入 |
| `hotkey` | `'Alt+Space' \| 'CommandOrControl+Shift+Space' \| 'CommandOrControl+Shift+K' \| 'Alt+Shift+Space' \| 'disabled'` | `'Alt+Space'` | 全局唤起伴侣热键；用户在「快捷键与伴侣」修改时重注册并持久化 |
| `visible` | `boolean` | `true` | 伴侣窗当前是否展示；用户切换显隐或呼出伴侣时更新 |
| `theme` | `'dark' \| 'light'` | `'dark'` | 全局主题（深色石墨 / 温润浅色）；主窗与伴侣共享并实时同步 |
| `reduceMotion` | `boolean` | `false` | 减弱动态效果；开启后关闭伴侣眼神跟随与位移动画 |
| `homeTaskId` | `string (uuid) \| null`（可选） | `null` | 绑定 WALLA 常驻对话任务 ID（该任务不计入普通工作列表与待办队列） |
| `mainBounds` | `{ x, y, width, height }`（可选，`width >= 960`、`height >= 640`） | 未设置（初始居中 `1220x780`） | 主工作台窗口正常态尺寸与位置；`resize`/`move` 防抖 `300ms` 后保存，启动时钳位到可见工作区 |
| `todoPanelOpen` | `boolean`（可选） | 未设置（渲染层默认 `true`） | 工作台右侧任务与待办栏展开/收起偏好；用户点击开关或按 `Cmd+\` 时持久化 |
| `suggestionDismissed` | `boolean`（可选） | 未设置（等价 `false`） | 工作台空态示例建议胶囊是否已被用户关闭；关闭后跨重启保持隐藏 |

## 已知安全边界

- **能力与调试隔离**：跨进程能力动作仅携带通用 `peerActionSchema`（`kind:'capability'` + 能力 ID），浏览器动作 schema 在 `BrowserCapability` adapter 边界按 `.strict()` 校验，仅放行无凭据 `http:` / `https:` URL；`BrowserBridgeServer`（校验 `Origin: chrome-extension://`、4 位核对码与独立凭证）与 `CdpRelay`（随机端口与路径口令）把原始 CDP 严锁在主进程内；断连或退出绝不关闭用户浏览器或标签。
- **CSP 与文件校验**：`src/electron/csp.mjs` 维持严格 nonce CSP（生产态 `connect-src 'none'`、`img-src 'self' data:`）；静态截图读取校验事件归属、相对路径、`realpath` 边界、`<= 10 MiB` 与 PNG 魔数。

## Pi SDK 依赖与升级维护

- **锁版与薄适配边界**：`package.json` 中的 `@earendil-works/pi-ai` 与 `@earendil-works/pi-coding-agent` 严格锁定同一精确版本（`1.6.0`），仅允许 5 个适配文件直接导入 Pi SDK：`src/pi/pi-agent.ts`、`src/pi/pi-session.ts`、`src/pi/pi-browser.ts`、`src/core/task-interaction.ts`、`src/pi/agent-skills.ts`。
- **核心运行时契约（由 `npm run check:pi-sdk` 自动校验）**：包括 `ModelRuntime.prototype.settleCredentialWrites`、`CURRENT_SESSION_VERSION = 3` 与 `scripts/install-oauth-page.mjs` 的 SHA-256 回调页安装校验。
