# CodeLead 当前任务与状态

> 唯一状态源。历史归档均保留在 Git 历史中。

## 已完成：项目大幅精简（2026-11-22）

- [x] **清理冗余实现**：删除 14 个未打通实际执行链路的 REQ-030 代码、探针脚本与测试文件（6,994 行），并将 26 个受影响文件恢复至 `10e5ff7` 稳定基线（保留 `main.ts` 退出 `setImmediate` 与 UI 测试 `stdout` 刷写 2 处真实修复）。
- [x] **精简文档体系**：从 61 份 Markdown（12,047 行）收敛为职责清晰的 8 份核心文档（[AGENTS](../AGENTS.md)、[README](../README.md)、[PRODUCT](../PRODUCT.md)、[DESIGN](../DESIGN.md)、[requirements](../docs/requirements.md)、[architecture](../docs/architecture.md)、本文件与 [bugs](../docs/bugs.md)），并在 `AGENTS.md` 建立防跑偏铁律。
- [x] **基线验证通过**：`npm run check`、`npm run build`、`npm test`（Vitest **146/146**、Node/Electron/Chromium **304/304**，无失败/跳过）与 `git diff --check` 全部退出 0。

## 模块 1：`browser-bridge` 已完成验收（2026-11-23）

- **能力地图进度**：`browser-bridge`（已完成验收）→ `playwright-driver`（下一步）→ `visual-workspace` → `parallel-wall`；规格详见 [requirements](../docs/requirements.md#L25-L87)。

### Phase 2：技术方案与关键决策

- **依赖顺序**：`Task 1（护栏与死代码清理）` → `Task 2（零依赖回环 WS + 协议契约）` → `Task 3（BrowserBridgeServer 多浏览器树与 CDP 转发）` → `[Checkpoint 1]` → `Task 4（Electron 主进程与白名单 IPC 接入）` → `Task 5（极薄 Chromium MV3 扩展）` → `[Checkpoint 2]`。
- **模块内分层**：将零依赖 RFC 6455 回环服务（`src/loopback-ws.ts`）、桥接领域状态/CDP 转发（`src/browser-bridge.ts`）与 Zod 契约（`src/browser-bridge-contract.ts`）拆开，各自独立单测。
- **纵深安全边界**：仅绑定 `127.0.0.1`；非 `chrome-extension://` 的 `Origin` 握手返回 `403`；5 秒内通过首帧 `hello` 校验持久化配对码（`data/bridge.json`，权限 `0o600`）；全部帧经 Zod `.strict()` 校验；`openBrowserTab` 仅放行 `http:`/`https:`；原始 CDP 绝不暴露给 Renderer。
- **端口冲突显式上浮**：`BrowserBridgeServer.start()` 在 `EADDRINUSE` 时抛出 `UserError`；`main.ts` 捕获后记录 `browser_bridge.start.failed`，通过 `getBrowserTree()` / `getBrowserBridgeInfo()` 返回 `running: false` 与错误信息而不阻断桌面壳启动；`before-quit` 等待 `browserBridge.close()`。
- **MV3 扩展保活与护栏**：在 `chrome.storage.local` 持久化 `browserId` 与配对码，依据 `userAgentData`/`userAgent` 识别 `Chrome`/`Edge`/`Arc`/`Brave`/`Chromium`，利用 `chrome.alarms` 保活重连，扩展代码严禁出现 `tabs.remove` / `windows.remove`。

| 风险 | 影响 | 缓解策略 |
| --- | --- | --- |
| MV3 Service Worker 休眠导致断连 | 中 | `chrome.alarms` 周期唤醒保活 + 断线自动重连与全量 `tabs` 同步 |
| 端口 `37219` 被占用或测试并行干扰 | 中 | 支持 `GOALLEAD_BRIDGE_PORT` 覆盖与测试随机端口 `0`；冲突上浮错误；退出必 await `close()` |
| IPC 通道与测试替身签名漂移 | 低 | Task 4 同步更新 `electron-ipc-channels.test.ts`、`test/ui/mock-api.ts` 与 `electron-ipc.test.ts` |

### Phase 3：有序任务拆解（单步 `≤ 3–5` 文件，逐项确认验收）

- [x] **Task 1：写入微迭代护栏并清理 `repository.ts` 死代码**（Scope: S · 4 文件 / 净减约 240 行 · Depends on: None）
  - **Description**：在 `AGENTS.md` 写入 4 条微迭代护栏（单步 `≤ 3–5` 文件/`200–300` 行、1 个可见成果、人工确认后推进、替换即删旧代码）；将 `exec` 内联进 `src/process.ts`，移除 `src/pi-agent.ts` 的 `createRepositoryTools` 并删除 `src/repository.ts` 与 `test/repository.test.js`。
  - **Acceptance**：`AGENTS.md` 含 4 条护栏；代码库零 `repository.ts` / `createRepositoryTools` 引用；既有测试无回退。
  - **Verify**：`npm run check && npm run build && npm test && git diff --check`；核对 `git grep` 零残留引用。
  - **Files**：`AGENTS.md`、`src/process.ts`、`src/pi-agent.ts`、`test/process.test.ts`、删除 `src/repository.ts` & `test/repository.test.js`。

- [x] **Task 2：实现桥接 Zod 契约与零依赖 RFC 6455 回环 WebSocket 服务端**（Scope: S · 3 文件 / 约 220 行 · Depends on: Task 1）
  - **Description**：定义扩展与主进程间协议 Schema、`BrowserTreeSnapshot` 类型及 `validateHttpUrl`；实现绑定 `127.0.0.1` 的纯 Node RFC 6455 `LoopbackWsServer`。
  - **Acceptance**：非 `chrome-extension://` `Origin` 握手返回 `403`；支持短/126/127/分片帧、ping/pong、close 与上限保护，拒绝未掩码客户端帧；实机 `127.0.0.1:0` 回环测试通过。
  - **Verify**：`npm run check && node --test test/browser-bridge.test.ts`；确认零新增运行时依赖。
  - **Files**：`src/browser-bridge-contract.ts`、`src/loopback-ws.ts`、`test/browser-bridge.test.ts`。

- [x] **Task 3：实现 `BrowserBridgeServer`（多浏览器父子树、标签操作与主进程内 CDP 转发）**（Scope: S · 2 文件 / 约 250 行 · Depends on: Task 2）
  - **Description**：持久化 `data/bridge.json` 配对码（`0o600`），强制 5s `hello` token 认证；维护 Chrome/Edge 多浏览器 `Browser → Tabs` 父子树实时增删改与断连清理；实现 `focusTab`、`openTab`（仅 `http(s):`）与主进程内 `attachDebugger`/`sendCdpCommand`/`detachDebugger`/`onCdpEvent`/`detachAll`/`close`。
  - **Acceptance**：Chrome+Edge 并发连入与断连互不串扰；非法 token/Zod/URL 均被拒绝；CDP 往返通畅；断连与 `close()` 绝不发出关闭用户标签或窗口指令。
  - **Verify**：`npm run check && node --test test/browser-bridge.test.ts`（真实 Node 24 `WebSocket` 回环测试全绿）。
  - **Files**：`src/browser-bridge.ts`、`test/browser-bridge.test.ts`。

- [x] **Checkpoint 1（After Tasks 1–3）**
  - `npm run check` 无错误，`test/browser-bridge.test.ts` 真实回环与 CDP 转发测试全绿。
  - 核心传输与域模型已冻结，待用户确认后进入宿主接入与扩展端。

- [x] **Task 4：接入 Electron 主进程生命周期与白名单 IPC**（Scope: M · 5 处极薄 IPC 胶水 + 3 处测试同步 / 约 95 行 · Depends on: Task 3）
  - **Description**：在 `window.goallead` 暴露 `getBrowserTree`、`getBrowserBridgeInfo`、`focusBrowserTab`、`openBrowserTab`（绝不暴露原始 CDP）；在 `main.ts` 按 `GOALLEAD_BRIDGE_PORT ?? 37219` 启动桥接并在端口冲突时上浮错误状态，在 `before-quit` 等待 `close()`。
  - **Acceptance**：通道目录、Preload 白名单、`ipc-actions.ts` Zod 校验与测试替身完全一致；Electron IPC 与 UI 单测全绿，主进程退出不报错不阻塞。
  - **Verify**：`npm run check && npm run build && node --test test/electron-ipc-channels.test.ts test/electron-ipc.test.ts && npm run test:ui`；核对 `window.goallead` 无原始 CDP 通道。
  - **Files**：`src/electron/{contract.ts,ipc-channels.ts,preload.ts,ipc-actions.ts,main.ts}`、`test/{electron-ipc-channels.test.ts,electron-ipc.test.ts,ui/mock-api.ts}`。

- [x] **Task 5：实现极薄 Chromium MV3 扩展与静态安全校验**（Scope: M · 4 扩展文件 + 1 测试校验 / 约 200 行 · Depends on: Task 4）
  - **Description**：编写最小化 MV3 扩展（`manifest.json`、`background.js`、`popup.html`、`popup.js`），通过 `chrome.tabs` 同步全量快照与实时事件，执行 `focusTab`/`openTab` 与单标签 `chrome.debugger` 转发，并通过弹窗保存一次配对码后自动保活重连。
  - **Acceptance**：扩展语法检查与 Manifest 安全/禁删标签页静态校验通过；代码中零 `tabs.remove` / `windows.remove` 调用；全量自动化测试退出 `0`。
  - **Verify**：`node --check extensions/chromium/*.js && npm run check && npm run build && npm test && git diff --check`；人工加载未打包扩展到 Chrome（及 Edge）粘贴配对码实测验证。
  - **Files**：`extensions/chromium/{manifest.json,background.js,popup.html,popup.js}`、`test/browser-bridge.test.ts`。

- [x] **Checkpoint 2（模块 1 完成验收）**
  - `node --check extensions/chromium/*.js && npm run check && npm run build && npm test && git diff --check` 全部退出 `0`。
  - 真机 Chrome 与 Edge 均完成一次配对、弹窗状态即时刷新、真实 `Browser → Tabs` 标签增删改同步、`openBrowserTab` 与实际界面 `focusBrowserTab` 切换，且断开扩展与退出 GoalLead 均 100% 保留原有标签页与浏览器。
  - 待后续决定推进模块 2（`playwright-driver`）规划与实施。
