# CodeLead 当前任务与状态

> 唯一状态源。历史归档均保留在 Git 历史中。

## 已完成：项目大幅精简（2026-11-22）

- [x] **清理冗余实现**：删除 14 个未打通实际执行链路的 REQ-030 代码、探针脚本与测试文件（6,994 行），并将 26 个受影响文件恢复至 `10e5ff7` 稳定基线（保留 `main.ts` 退出 `setImmediate` 与 UI 测试 `stdout` 刷写 2 处真实修复）。
- [x] **精简文档体系**：从 61 份 Markdown（12,047 行）收敛为职责清晰的 8 份核心文档（[AGENTS](../AGENTS.md)、[README](../README.md)、[PRODUCT](../PRODUCT.md)、[DESIGN](../DESIGN.md)、[requirements](../docs/requirements.md)、[architecture](../docs/architecture.md)、本文件与 [bugs](../docs/bugs.md)），并在 `AGENTS.md` 建立防跑偏铁律。
- [x] **基线验证通过**：`npm run check`、`npm run build`、`npm test`（Vitest **146/146**、Node/Electron/Chromium **304/304**，无失败/跳过）与 `git diff --check` 全部退出 0。

## 模块 1：`browser-bridge` 已完成验收（2026-11-23）

- **能力地图进度**：`browser-bridge`（已完成验收）→ `playwright-driver`（已完成验收）→ `visual-workspace` → `parallel-wall`；规格详见 [requirements](../docs/requirements.md)。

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

## 模块 2：`playwright-driver` 已完成验收（2026-11-23）

- **规格**：[requirements 第四节](../docs/requirements.md)；三项决议已确认（新增 `playwright-core`、当步删除旧 Python 链路、screencast 归模块 3）。
- **依赖顺序**：`Task 1` → `Task 2` → `Task 3` → `[Checkpoint A]` → `Task 4` → `Task 5` → `Task 6` → `[Checkpoint B]`。

| 风险 | 影响 | 缓解策略 |
| --- | --- | --- |
| 单标签中转不满足 Playwright 浏览器级握手 | 高 | Task 2 先用真实 Chromium + 真实 `connectOverCDP` 验证；不足时补应答而非改 Playwright |
| OOPIF / worker 子会话需要 `sessionId` | 中 | Task 1 扩展与桥接透传 `sessionId` |
| `aria-ref` 在页面变化后失效 | 中 | 工具返回明确“请重新 observe”错误码，提示模型重新取快照 |
| 删除旧链路波及打包与安装脚本 | 中 | Task 5 前检索全部调用者（`PiHost.browserProject`、`agentOpen.browserRuntime`、打包配置、README） |

- [x] **Task 1：扩展与桥接透传 CDP `sessionId`**（Scope: S · 4 文件 / 约 80 行）
  - **Acceptance**：`debugger_send` 可带 `sessionId`，`cdp_event` 回传 `sessionId`；旧调用不受影响。
  - **Verify**：`node --check extensions/chromium/background.js && npm run check && node --test test/browser-bridge.test.ts`。
  - **Files**：`extensions/chromium/background.js`、`src/browser-bridge-contract.ts`、`src/browser-bridge.ts`、`test/browser-bridge.test.ts`。
  - **验证记录**：上述检查通过；回环集成测试使用实际扩展脚本与 Chrome API 替身覆盖带及不带 `sessionId` 的命令与事件。真实 Chromium 子会话尚未验证，Task 2 继续验证中转链路。

- [x] **Task 2：`CdpRelay` 浏览器级 CDP 中转**（Scope: M · 3 文件 / 约 200 行 + `package.json` 依赖）
  - **Acceptance**：真实 `chromium.connectOverCDP` 经中转连上单个标签并读到 `page.title()`；只绑定 `127.0.0.1`、错误路径口令被拒、`close()` 仅 detach。
  - **Verify**：`npm run check && node --test test/cdp-relay.test.ts`。
  - **Files**：`src/cdp-relay.ts`、`test/cdp-relay.test.ts`、`package.json`（`playwright-core` 入 `dependencies`）。
  - **验证记录**：隔离 Chromium 加载真实扩展并通过实际配对界面连接桥接；`connectOverCDP` 经中转读取页面标题及跨站 iframe 内容，收到真实 iframe 子会话事件和 worker 附加事件；关闭中转后原标签保留。错误路径、页面 Origin 和子会话路由另有自动测试。用户日常浏览器及真实模型尚未验证。

- [x] **Task 3：`BrowserDriver` 原子动作（主进程）**（Scope: M · 2 文件 / 约 250 行）
  - **Acceptance**：`observe`（ai 快照 + 可选截图）、`click`/`fill`（返回中心坐标）、`navigate`、`press`、`scroll`、`wait_for` 在真实 Chromium 上通过；失效 `ref` 返回明确错误码。
  - **Verify**：`npm run check && node --test test/browser-driver.test.ts`。
  - **Files**：`src/browser-driver.ts`、`test/browser-driver.test.ts`。
  - **验证记录**：隔离 Chromium 加载真实扩展，经真实桥接及中转验证快照、PNG、填写、点击与坐标、导航、按键、滚动、等待、非法输入和失效引用；关闭驱动后测试标签保留。测试浏览器禁用了后台窗口节流；用户日常浏览器后台标签及真实模型尚未验证。

- [x] **Checkpoint A**：`npm run check && npm run build && npm test && git diff --check` 全绿，驱动层冻结后再接入 Agent。
  - **验证记录**：类型检查、构建通过；UI 测试 146 项、Node 测试 321 项通过；未进行独立审阅或人工验收。

- [x] **Task 4：`browser` peer 动作接入主进程**（Scope: M · 契约、驱动接线、事件与测试）
  - **Acceptance**：`peerActionSchema` 新增 `browser`（Zod `.strict()`，URL 仅 `http(s):`）；Workbench 调用注入的驱动并把结构化事件写入 `agent_events`；`main.ts` 接线；任务停止或会话关闭时 detach。
  - **Verify**：`npm run check && npm run build && node --test --test-concurrency=1 test/browser-peer.test.ts test/browser-driver.test.ts test/workspace.test.ts test/workspace-store.test.ts test/electron-ipc.test.ts test/electron-profile.test.ts && git diff --check`。
  - **Files**：`src/agent-contract.ts`、`src/domain.ts`、`src/browser-peer.ts`、`src/workbench.ts`、`src/electron/main.ts`、对应测试及 `docs/architecture.md` 数据字典。
  - **验证记录**：上述检查通过，相关测试 54 项；隔离 Chromium 加载真实扩展，经 Workbench peer 请求完成观察、截图登记与读取、点击及坐标记录，结束后原标签保留。另验证非法参数、失效引用、并发动作、取消与释放失败；Electron 测试夹具将运行依赖设为外部模块。已补充外部调试器断开自动重连、释放失败不锁死切换、结构化错误码与防填写文本外泄校验的动作摘要、16 MiB 帧上限与 `browserAction` 未知结果保护门禁，全量 `npm test` 通过。Pi 固定工具与真实模型尚未接入，未进行独立审阅或人工验收。

- [x] **Task 5：Pi 固定原子工具替换 `browser_exec` 并删除旧链路**（Scope: M · 约 4 文件改动 + 旧链路整体删除，净减行数）
  - **Acceptance**：`pi-browser.ts` 注册固定工具；系统提示与 `browser-use` 技能说明改为 observe → ref 操作流程；删除 `browser_exec`、`src/worker-runtime.ts`、`src/worker-local.ts`、`workers/browser/` 及其测试与调用点。
  - **Verify**：`npm run check && npm run build && npm test && git diff --check`；`rg "browser_exec|worker-local|workers/browser"` 无残留。
  - **Files**：`src/pi-browser.ts`、`src/pi-session.ts`、`src/agent-skill-catalog.ts`、`src/pi-host.ts` / `src/agent-contract.ts`（移除 `browserRuntime`），以及删除清单。
  - **验证记录**：已注册 10 个固定原子工具并更新系统提示、`browser-use` 技能与过渡期 UI 截图兼容；彻底删除 `src/worker-runtime.ts`、`src/worker-local.ts`、`workers/browser/` 与旧 Python 测试夹具并同步打包脚本；跨进程 `residentProcess` ↔ `residentWorker` 及真实 Electron 启动桥接截图/暂停/崩溃恢复回归全部打通。`git grep` 零残留、`node --check extensions/chromium/background.js`、`npm run check`、`npm run build`、`npm test`（Vitest **146/146**、Node/Electron/Chromium **290/290**，0 失败/跳过）及 `git diff --check` 全绿；真实日用 Chrome + 真实 LLM 闭环留待 Task 6。

- [x] **Task 6：真实闭环与收口**（Scope: S · 文档为主）
  - **Acceptance**：真实 Chrome + 真实模型跑通两条闭环；工作记录可直接看到动作与失败摘要；关闭 BUG-0172 / BUG-0173；同步 README / architecture / requirements。
  - **Verify**：人工实测 + 全量 `npm run check && npm run build && npm test && git diff --check`。
  - **验证记录**：
    - **Loop 1（「已有百度页查北京今日天气」）**：在真实 GoalLead 桌面端（隔离目录 `GoalLead-v8`，复用 `kimi-coding/kimi-for-coding`）+ 已配对真实 `extensions/chromium` MV3 扩展 + 已有百度页（`tabId=1712419564`）上由用户端到端实测通过：`list_tabs` → `observe` → `fill(e38, submit: true)` `(603, 218)` → 识别「百度安全验证」并留存截图 → 两次通过 `request_user_input` 请求人工滑动完成验证（首次校验失败亦如实复检），人工完成后自动续跑返回今日北京天气并在界面展示结果页截图（`browser-cbbe2a79-a29d-4637-a5b1-8487ddf07466.png`），写入 13 条真实用量记录。
    - **Loop 2（「从零新开页调研北京周三天气」）**：真实 Electron + 有头 Chromium（未禁用后台节流）+ `extensions/chromium` + 真实 `kimi-coding/kimi-for-coding` 跑通 `list_tabs` → `open_tab`（`weather.com.cn`）→ `observe(screenshot: true)`，界面 `#task-events` 与 `#task-screenshots img` 加载通过；关闭 Electron 后所有测试标签 100% 保留。
    - **实测发现与当步加固**：针对隔离 Chromium 无 Cookie 首次在百度触发滑块验证时模型一度尝试绕过的问题，在 `src/pi-session.ts` 与 `src/agent-skill-catalog.ts` 明确规定遇验证码/滑块/登录拦截严禁绕过并须立即 `request_user_input` 求助；在 `src/workbench.ts` 失败事件文案中补充 `[CODE]` 并由 `test/browser-peer.test.ts` 断言覆盖。
    - **缺陷与文档收口**：`BUG-0172 / BUG-0173` 已关闭；`README.md`、`PRODUCT.md`、`docs/architecture.md`、`docs/requirements.md`、`docs/bugs.md` 与本文件已同步；全量回归（Vitest 146/146，Node/Electron/Chromium 290/290）、扩展语法检查、`git grep` 残留检查与 `git diff --check` 全部退出 `0`。

- [x] **Checkpoint B（模块 2 完成验收）**
  - 2026-11-23 完成人工确认验收：两条真实闭环（已有百度页查北京今日天气 + 滑块人机协同续跑；从零新开页调研北京周三天气）、工作记录动作/坐标/截图/`[CODE]` 失败摘要、退出保标签、`BUG-0172 / BUG-0173` 关闭及全量回归（Vitest 146/146，Node/Electron/Chromium 290/290）均已通过，待后续推进模块 3（`visual-workspace`）。
