# CodeLead 需求基线

> 第一节与第六节记录当前基线和路线 B 规格；第三至五节保留历史模块规格，其旧配对方式、旧界面及实时流描述已被后续变更替代。实际进度和验证边界以 [tasks/todo.md](../tasks/todo.md) 为准。

## 一、当前有效基线

1. **无项目单任务工作台**：用户直接以自然语言目标创建 `Task`，原子生成固定内置 `Browser Agent` 会话；支持重命名、搜索、状态筛选、归档（先停再归档）、取消归档（不自动恢复执行）和停止后确认删除。
2. **身份、草稿与并发隔离**：严格隔离不同 Task 的对话、待办、草稿与截图归属；轮询或迟到响应不覆盖较新输入；全局同一时间只允许一个任务执行，首次执行前须确认本地权限披露。
3. **人机协同与未知结果保护**：支持结构化人工问答（`request_user_input`）、方案确认（`submit_plan`）与暂停后介入；创建、发送或浏览器动作结果未知时禁止自动重放，须先核对状态或工作记录。
4. **模型选择与用量账本**：新建任务可选模型与思考等级而不改写全局默认；SDK 用量按 `sessionId + entryId` 真实记录去重，任务删除后用量快照保留；模型失败按认证、额度、网络、中止分类并保留恢复入口。
5. **安全与交互底线**：支持设置页多供应商 API Key / OAuth 认证、UUID nonce CSP 及键盘/IME/焦点交互；静态截图须经归属与 PNG 魔数校验。
6. **悬浮伴侣**：四态单轻窗、快捷键与托盘、浏览器标签选择、纯对话及静态图证已接入；真实日常浏览器和模型的完整闭环仍待验收。

## 二、历史已实施模块总览（模块 1–3 已验收；旧模块 4 `parallel-wall` 已取消，路线 B 能力地图见第六节）

| Module id | 职责与交付边界 | 依赖（Depends on） |
| --- | --- | --- |
| `browser-bridge` | 极薄 Chromium MV3 扩展 + Electron 主进程本机回环桥接：实时同步 Chrome / Edge / Arc 的「浏览器 → 标签页」父子树，支持新开页/聚焦与单标签 `chrome.debugger` 通道转发（退出或断连绝不关闭用户浏览器或标签）；同时写入最小迭代护栏并清理 `createRepositoryTools` / `src/repository.ts` 死代码 | `—` |
| `playwright-driver` | 复用现成 `Playwright` 挂接 `browser-bridge` 的单标签调试通道，向 `Pi Agent` 注册固定原子浏览器工具（`list_tabs`、`open_tab`、`observe`、`click`、`fill`、`navigate` 等），每个动作输出元素坐标 `(x, y)` 结构化事件，`observe` 可附带截图；以原子工具替换 `browser_exec` 并当步删除旧 Python 链路；跑通两条闭环并收口 [BUG-0172 / BUG-0173](./bugs.md) | `browser-bridge` |
| `visual-workspace` | 历史 v2 单页视觉工作台与持续 screencast 帧流；大画布与推流外壳已由第六节悬浮伴侣替代 | `browser-bridge`, `playwright-driver` |

- **路线变更说明**：原计划的旧模块 4 `parallel-wall`（2×2 实时监看墙）已于 2026-11-27 经用户拍板正式取消，后续演进以第六节 **路线 B（`companion-browser-flow` → `parallel-companion`）** 为准。
- **文档约定**：能力地图与当前活跃模块规格直接维护在本文件，任务拆解与进度维护在 [tasks/todo.md](../tasks/todo.md)，严守 [AGENTS.md](../AGENTS.md) 的 8 文档铁律，不新增独立 `.md` 文件。

## 三、模块 1 规格：`browser-bridge`（已完成验收）

> 历史规格：其中手工配对码与旧 IPC 描述已由第五节应用内授权替代，当前悬浮伴侣入口见第六节。

### Objective
- 以极低摩擦连接用户日常 Chromium 浏览器（Chrome 起步，同一套 MV3 代码兼容 Edge / Arc / Brave）到 Electron 主进程，无需手查 PID 或带参重启日常浏览器。
- 实时同步 `Browser → Tabs` 父子树到主进程，支持安全聚焦或新开 `http(s):` 标签页，并向主进程内部暴露单标签 `chrome.debugger` CDP 转发通道供模块 2（`playwright-driver`）消费。
- 一并完成起步卫生清理：将最小迭代 4 条护栏写入 [AGENTS.md](../AGENTS.md)，迁移 [src/process.ts](../src/process.ts) 所需 `exec` 后删除确认无调用者的 `createRepositoryTools`、`src/repository.ts` 与 `test/repository.test.js`。
- **本模块不做（Non-goals）**：暂不接入 Playwright / Pi Agent 原子工具、暂不重构 v2 React UI、暂不删除 Python `workers/browser/`。

### Tech Stack
- Node `>=24.0.0`（仅内置 `node:http`、`node:crypto`）、Electron `44.9.0`、TypeScript（ESM）、Zod `4.6.7`、Chromium Manifest V3（`tabs`、`debugger`、`storage`、`alarms`）；**零新增第三方运行时依赖**。

### Boundary Contracts
- **数据结构**：
  - `BrowserTab`: `{ tabId: number, windowId: number, title: string, url: string, favIconUrl?: string, active: boolean, pinned: boolean, debuggerAttached: boolean }`
  - `BrowserInstance`: `{ browserId: string, browserName: string, connectedAt: number, tabs: BrowserTab[] }`
  - `BrowserTreeSnapshot`: `{ running: boolean, port: number | null, browsers: BrowserInstance[] }`
- **扩展 ↔ 主进程本机回环 WebSocket**：`ws://127.0.0.1:<port>/bridge`（默认 `37219`，支持 `GOALLEAD_BRIDGE_PORT` 覆盖，测试用 `0`）；非 `chrome-extension://` 的 `Origin` 握手返回 HTTP `403`；连入后 5 秒内须在首帧 `hello` 校验持久化本机配对码（`data/bridge.json`，`0o600`）；全部消息在主进程边界经 Zod 严格校验。
- **Renderer 安全 IPC（仅经 `window.goallead`，绝不暴露原始 CDP）**：
  - `getBrowserTree()`（`browser:tree`）→ 返回只读 `BrowserTreeSnapshot`
  - `getBrowserBridgeInfo()`（`browser:bridge-info`）→ 返回 `{ running, port, pairingToken, extensionPath }` 供首次配对使用
  - `focusBrowserTab({ browserId, tabId })`（`browser:focus-tab`）
  - `openBrowserTab({ browserId, url })`（`browser:open-tab`）→ Zod 校验后仅放行 `http:` / `https:` URL（拒绝 `javascript:`、`file:`、`chrome://` 等）
- **主进程内部 Relay 接口（仅模块 2 调用，不入 IPC）**：`attachDebugger(browserId, tabId)`、`sendCdpCommand(browserId, tabId, method, params?)`、`detachDebugger(browserId, tabId)`、`onCdpEvent(listener)`、`detachAll()`、`close()`。

### Commands
- 类型检查：`npm run check` · 构建：`npm run build` · 补丁检查：`git diff --check`
- 定向测试：`node --test test/browser-bridge.test.ts` · 全量回归：`npm test`

### Project Structure（已落地范围）
- 新增：`src/browser-bridge-contract.ts`、`src/loopback-ws.ts`、`src/browser-bridge.ts`、`extensions/chromium/{manifest.json,background.js,popup.html,popup.js}`、`test/browser-bridge.test.ts`
- 修改：`AGENTS.md`、`src/pi-agent.ts`、`src/process.ts`、`src/electron/{contract.ts,ipc-channels.ts,preload.ts,ipc-actions.ts,main.ts}`、`test/{electron-ipc-channels.test.ts,electron-ipc.test.ts,ui/mock-api.ts}`
- 删除：`src/repository.ts`、`test/repository.test.js`

### Code Style
沿用 [ipc-actions.ts](../src/electron/ipc-actions.ts) 的 `.ts` 显式导入、`z.object(...).strict()` 校验与 `UserError` 边界（禁用 `any`）：
```ts
const openTabSchema = z.object({ browserId: z.string().min(1).max(120), url: z.string().min(1).max(2048) }).strict();
const url = new URL(openTabSchema.parse(input).url);
if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
  throw new UserError('仅支持打开 http 或 https 网页链接。', 400);
}
```

### Testing Strategy
- 使用 `node:test` + `node:assert/strict` 启动绑定 `127.0.0.1:0` 的真实 `BrowserBridgeServer`，配合 Node 24 内置 `WebSocket` 客户端做真实回环集成测试（不 mock socket）。
- 覆盖范围：RFC 6455 帧编解码（短/扩展长度、ping/pong、close 与非法帧拒绝）、`Origin` / token / Zod 拒绝、`openBrowserTab` 危险协议拦截、Chrome + Edge 多浏览器标签 `create`/`update`/`remove`/`disconnect` 隔离、单标签 CDP `attach → sendCdpCommand → onCdpEvent → detach` 往返、断连与退出仅 `detach` 并关闭 WS 而不关闭用户标签或窗口，以及全量 `npm run check && npm run build && npm test`。

### Boundaries
- **Always**：主进程边界用 Zod 严格校验全部 WS 与 IPC 输入；每个实现任务控制在 `≤ 3–5 个文件 / ≤ 200–300 行新增代码`；如实运行验证且不放宽断言；保持文档与实现同步。
- **Ask first**：新增 `package.json` 运行时 `dependencies`；变更 SQLite 表结构（`user_version = 8`）；新增 8 份核心文档以外的 `.md` 文件；修改 [csp.mjs](../src/electron/csp.mjs)。
- **Never**：向 Renderer 暴露原始 CDP；允许 `openBrowserTab` 打开非 `http(s):` 协议；在断连、停止或退出时关闭用户浏览器或任何标签页；修改或清理 `data/pi/settings.json`、`data/pi/auth.json`、`usage_records`；未经用户明确指示执行 `git commit` 或 `git push`。

### Success Criteria
1. `extensions/chromium/` 可作为未打包 MV3 扩展在 Chrome（及 Edge）直接加载，无需 CLI 参数或重启浏览器即可连上 Electron 主进程回环桥。
2. `getBrowserTree()` 在 1 秒内反映多浏览器 `create` / `update` / `remove` / `activate` 父子树变化，并在浏览器断连后清理对应实例。
3. `focusBrowserTab` 与 `openBrowserTab`（仅 `http:`/`https:`）端到端可用；非法 `Origin`、错误 token、畸形帧与危险 URL 均被拒绝。
4. 主进程内部 CDP 转发接口通过真实回环集成测试，且 Renderer 无权调用。
5. 断连或退出 CodeLead 仅 `detach` 已附加调试会话并关闭 WS 服务端，绝不关闭用户浏览器或已有标签页。
6. `createRepositoryTools` / `src/repository.ts` / `test/repository.test.js` 已清理，`AGENTS.md` 已写入 4 条微迭代护栏，`npm run check && npm run build && npm test && git diff --check` 全部退出 `0`。

### 已确认决议
1. **首次配对认证**：采用「扩展弹窗首次粘贴一次本机配对码并永久存入 `chrome.storage.local`（之后自动重连）」，主进程同时校验 `Origin: chrome-extension://`（非扩展 Origin 握手返回 HTTP `403`）与首帧 `hello` 配对码，防止本机其他扩展越权。
2. **端口策略**：默认固定监听 `127.0.0.1:37219`（支持 `GOALLEAD_BRIDGE_PORT` 覆盖，测试用随机端口 `0`）；端口被占用时主进程不静默吞错、也不崩溃主应用，而是在桥接状态与日志中显式上报冲突错误。

## 四、模块 2 规格：`playwright-driver`（已完成验收）

### Objective
- 让 `Browser Agent` 通过**固定原子工具**操作用户日常浏览器中的真实标签页（含已有标签与新开标签），彻底取代“模型现写 Python 调 `browser-use`”的 `browser_exec`。
- 每个动作产出结构化事件（动作、目标、结果、光标坐标 `(x, y)`、失败码与摘要）写入工作记录，供模块 3 光标轨迹层直接消费。
- **本模块不做（Non-goals）**：持续 screencast 帧流与对应 IPC 通道（归模块 3）；多标签并发调度（归模块 4）；重构 React UI。

### 已核实的技术事实
- Pi 会话运行在 `utilityProcess`（[pi-worker.ts](../src/pi-worker.ts)），`BrowserBridgeServer` 在 Electron 主进程；二者间已有 Zod 校验的 `peer_request` / `peer_result` 往返通道（[agent-protocol.ts](../src/agent-protocol.ts)，主进程侧由 [workbench.ts](../src/workbench.ts) `#peer` 处理）。
- `chromium.connectOverCDP` 需要浏览器级 CDP 入口，而 `chrome.debugger` 只给单标签会话；参考 Playwright MCP Bridge 扩展的 `CDPRelayServer` 做法：中转层本地应答 `Browser.getVersion`、`Target.setAutoAttach`、`Target.getTargetInfo` 等浏览器级命令，其余命令按 `sessionId` 转发到标签（子会话需扩展透传 `sessionId`，Chrome ≥ 125 `chrome.debugger` 支持）。
- `playwright-core@1.64.1` 已提供 `page.ariaSnapshot({ mode: 'ai' })`（元素带 `ref`）与 `aria-ref=<ref>` 定位，模型只需引用快照中的 `ref`，无需猜选择器或 API。

### 架构
```
Pi 工具(utilityProcess) ──peer_request{kind:'browser'}──▶ Workbench#peer(Main)
   ──▶ BrowserDriver(Main, playwright-core)
        ──connectOverCDP──▶ CdpRelay(127.0.0.1:临时端口/随机路径)
             ──▶ BrowserBridgeServer.sendCdpCommand ──WS──▶ MV3 扩展 chrome.debugger ──▶ 用户标签页
```

### 工具集（固定，不执行任意代码）
| 工具 | 参数 | 说明 |
| --- | --- | --- |
| `list_tabs` | — | 返回 `Browser → Tabs` 树（`browserId`、`tabId`、标题、URL、是否激活） |
| `open_tab` | `browserId`, `url` | 仅 `http(s):`，返回新 `tabId` |
| `focus_tab` | `browserId`, `tabId` | 切换到已有标签 |
| `navigate` | `browserId`, `tabId`, `url` | 仅 `http(s):` |
| `observe` | `browserId`, `tabId`, `screenshot?` | `ariaSnapshot({mode:'ai'})`（截断上限）+ 标题/URL，可选截图登记 |
| `click` | `browserId`, `tabId`, `ref` | 返回元素中心坐标 `(x, y)` |
| `fill` | `browserId`, `tabId`, `ref`, `text` | 返回坐标；可选 `submit` 回车 |
| `press` | `browserId`, `tabId`, `key` | 白名单键名 |
| `scroll` | `browserId`, `tabId`, `direction` | `up` / `down` |
| `wait_for` | `browserId`, `tabId`, `text?` / `ms?` | 有上限超时 |

- 无关闭标签/窗口工具；会话结束、停止、取消或退出时仅 `detach` 调试会话。
- 所有工具参数在 Pi 工具层（TypeBox）与主进程 `peerActionSchema`（Zod `.strict()`）双重校验。

### Tech Stack
- 新增运行时依赖 `playwright-core@1.64.1`（用户已批准；不下载浏览器，只连接用户浏览器）。
- 其余沿用：Node ≥ 24、Electron 44、Zod 4、TypeBox、`node:test`。

### Testing Strategy
- 中转与驱动：测试内用 Playwright 启动真实 Chromium，以其 `CDPSession` 充当假桥接后端，经 `CdpRelay` 用真实 `connectOverCDP` 跑 `title/ariaSnapshot/click/fill`，断言坐标与事件。
- 协议：`peerActionSchema` 拒绝畸形参数与非 `http(s):` URL；Workbench 将动作事件写入 `agent_events`。
- 收口：真实 Chrome + 真实模型跑通两条闭环后才关闭 BUG-0172 / BUG-0173；全量 `npm run check && npm run build && npm test && git diff --check`。

### Boundaries
- **Always**：沿用模块 1 边界；CDP 中转只绑定 `127.0.0.1`、随机路径口令、拒绝带 `Origin` 的浏览器页面连接；原始 CDP 仍不进入 Renderer 与 utilityProcess。
- **Ask first**：除 `playwright-core` 外新增运行时依赖；变更 SQLite v8；新增工具类别（如文件下载、执行脚本）。
- **Never**：关闭用户浏览器或标签页；让模型执行任意 JS/Python；把未经真实闭环验证的缺陷标为已关闭。

### Success Criteria
1. `connectOverCDP` 经中转连上桥接中的单个真实标签，`page.title()`、`ariaSnapshot`、`click`、`fill` 可用。
2. Pi 会话只注册上述固定工具 + `submit_plan` / `request_user_input` / `load_skill`；`browser_exec`、`worker-runtime.ts`、`worker-local.ts`、`workers/browser/` 已删除。
3. 每个浏览器动作在工作记录中有结构化事件（含坐标与失败摘要）。
4. 真实 Chrome 跑通「已有百度页查今日天气」与「从零新开页调研周三天气」；断开或退出后用户标签 100% 保留。

### 已确认决议
1. 允许新增运行时依赖 `playwright-core`。
2. 删除 `browser_exec` 的同一步删除 `worker-runtime.ts`、`worker-local.ts` 与 `workers/browser/`（替换即删旧），模块 4 不再承担此项。
3. 持续 screencast 帧流放到模块 3；模块 2 仅提供 `observe` 截图与动作坐标事件。

## 五、模块 3 规格：`visual-workspace`（历史规格，已被悬浮伴侣替代）

> 本节旧画布、实时流与其测试描述为历史记录；其中配对协议经应用内授权升级后仍沿用，但旧 `BrowserTreeRail` 界面已替换为 `TabPicker`。

### Objective
- 按 [DESIGN.md](../DESIGN.md) v2 单页聚焦态替换过渡期旧三栏工作台：左侧可折叠「浏览器 → 标签页」树、全高主视口（44px 统一顶栏 + 实时画面 + 紫色光标轨迹层）、顶栏嵌入式灵动状态胶囊 `TaskStatusIsland`（原地承接状态、结果浮卡、待办、失败恢复与工作记录）及底部唯一悬浮命令框 `CommandDock`。
- 实现持续 screencast 帧流（源头节流背压 + 末帧定格缓存）与白名单推送 IPC；分步拆除被替代的 `TaskSpacePage`、`TaskSpaceConversation`、`AgentEvidencePreview`、`AppRail`、`AppTopbar`、`NewTaskDialog`、`TaskDetailDialog`、`dockview-react` 与旧 `prototype-alignment.css`（做到单一入口、替换即删旧）。
- 第一节全部基线能力不得回退：任务生命周期、身份/草稿隔离、按任务模型/思考等级选择、人工问答与方案确认、未知结果门禁、模型失败恢复、用量、五档响应式与无障碍。
- **本模块不做（Non-goals）**：多标签并发、2×2 监看墙、任务分组连线、单格人工介入（归模块 4）；把画面上的点击/键入转发到网页（远程操控）；结构化指标格、页面提取区域虚线框与模型生成式动态追问芯片；新增 Agent 工具；变更 SQLite v8；放宽 [csp.mjs](../src/electron/csp.mjs)。

### 技术实现说明（模块 3 已落地）
- `BrowserPeerSession` 原为 `Workbench.#sendMessage` 内的单次 Run 局部闭包（首次执行非标签类动作时才懒创建并经 `CdpRelay` 附加调试会话，Run 结束在 `finally` 中 `close()` 并 detach），已在模块 3 扩展 `onFrame` / `currentTarget`（`BrowserBridgeServer.attachDebugger` 幂等、detach 不计数）。帧流因此**不另行附加**，而是复用驱动持有的 Playwright `Page`，经 `newCDPSession(page)` 调 `Page.startScreencast`，并完成三项协同：
  1. 在 `Workbench` 增加按 `taskId` 挂接活跃 peer 的内部钩子，使 `LiveViewHub` 支持持久 `taskId` 订阅并在后续 Run 建连或切页时自动挂载；
  2. 将 `Page.screencastFrameAck` 改为令牌桶节流窗口延迟 ack 背压（≥ 125 ms 间隔，≤ 8 fps），并配合 `captureSettleFrame` 静默防自激护栏与 `CdpRelay` 普通命令 FIFO 串行调度，从源头避免 Chromium 与扩展 WS 无谓高频编码传输及主会话帧上下文竞态；
  3. `LiveViewHub` 为每个 `taskId` 缓存最新一帧（≤ 2 MiB），当 Run 结束或暂停释放调试会话时维持「画面已定格」/「画面暂停」底图，避免模型未调 `observe(screenshot: true)` 时画面闪退回空占位。
- 全局同一时间只允许一个任务执行，模块 3 同一时刻最多一路实时帧流。
- `IPC_CHANNELS`（[ipc-channels.ts](../src/electron/ipc-channels.ts)）通过 `satisfies Record<GoalLeadInvokeMethod, string>` 映射全部 `invoke` 请求/响应（含 `toggleMaximize: 'window:maximize-toggle'` 等 37 项），单向帧流与状态推送拆分到独立的 `IPC_EVENTS` 映射并纳入 [electron-ipc-channels.test.ts](../test/electron-ipc-channels.test.ts) 安全审计；CSP 已允许 `img-src 'self' data:`、`connect-src 'none'`，帧以 JPEG base64 经主进程推送并渲染为 `data:` URL，**未修改 `csp.mjs`**；同时远程 `http(s):` `tab.favIconUrl` 会被 CSP 拦截，因此仅 `data:image/` 形式的 favicon 可渲染为 `<img>`，其余一律降级为域名/首字色块徽标。
- `agent_events.browserAction` 含动作名、`browserId`/`tabId`、结果、失败码、摘要与视口坐标 `x`/`y`，轨迹层直接消费并结合帧 `viewport` metadata 映射；页面导航或 `scroll` 后淡出/清空旧轨迹点，避免错位残留。
- `main.ts` 的 macOS 红绿灯坐标阈值与现行样式统一使用 `<= 830px` 作为窄屏抽屉断点（覆盖 `600×800`、`390×844`、`390×610` 三档），模块 3 保持统一。
- 原待替换旧 UI（`TaskSpacePage`、`TaskSpaceConversation`、`AgentEvidencePreview`、`AppRail`、`AppTopbar`、`NewTaskDialog`、`TaskDetailDialog`、`dockview-react`、`prototype-alignment.css`）均已在模块 3 拆除；Vitest UI 用例从迁移前基线 146 项扩展并迁移至 **10 文件 / 174 项**，3 组真实 Electron 端到端测试（[test/fixtures/react-workspace-ui.mjs](../test/fixtures/react-workspace-ui.mjs) 25 主场景 × 五档尺寸、[test/electron-real-pause.test.js](../test/electron-real-pause.test.js) 与 [test/electron-real-screenshot.test.js](../test/electron-real-screenshot.test.js)）已同步迁移至 v2 界面与 `TaskStatusIsland` / `CommandDock`。

### 架构
```
BrowserDriver(Page) ──CDPSession Page.startScreencast / 延迟 ack(≤ 8 fps)──▶ CdpRelay ─▶ Bridge ─▶ 扩展
   └─ frame(jpeg + metadata) ─▶ BrowserPeerSession.onFrame
        ─▶ Workbench 活跃 peer 钩子 ─▶ LiveViewHub(Main：按 taskId 持久订阅、自动挂载、末帧定格缓存、零订阅停流)
             ──webContents.send('browser:live-view') (IPC_EVENTS)──▶ preload onLiveView ─▶ LiveViewport(实时帧/末帧定格/历史PNG + 轨迹层)
```

### 新增边界契约
- `subscribeLiveView({ taskId })`（`browser:live-subscribe`，Zod `.strict()`）→ `{ status: 'live' | 'frozen' | 'idle', browserId?, tabId?, lastFrame? }`；`unsubscribeLiveView({ taskId })`（`browser:live-unsubscribe`）。
- 独立推送事件 `IPC_EVENTS.liveView = 'browser:live-view'`，payload 为可辨识联合：
  - `{ kind: 'frame', taskId, browserId, tabId, data(base64 JPEG ≤ 2 MiB), width, height, viewport: { width, height, offsetTop, scale }, at }`
  - `{ kind: 'state', taskId, status: 'live' | 'frozen' | 'idle', browserId?, tabId? }`
- preload 仅暴露 `onLiveView(listener) => unsubscribe`，不泄露 `IpcRendererEvent`；窗口销毁自动清理订阅。
- 帧参数：JPEG quality 60、`maxWidth` 1280、源头延迟 ack 背压（≥ 125 ms 间隔，≤ 8 fps）；超限帧（> 2 MiB）丢弃不报错。
- **修正 `target` 契约**：仅加在 `sendTaskMessage` 与 `interveneTask`（不加在 `createTask`，因 `createTask` 不执行模型且不落库）：可选 `target: { browserId, tabId }`（Zod `.strict()`）。主进程校验目标存在于 `browserBridge.getTree()`（不存在则抛 `404` 明确报错，不静默偏离）；严禁污染 `turn.text`、`agent_messages`、`#existingRequest` 与 `taskSubmission`（保持用户原文），仅在送给 `entry.process.run()` 时附带受边界包裹、经长度截断（标题 ≤ 120、URL ≤ 512）且标注为不可信页面元数据的目标提示，防范 Prompt Injection。
- **窗口双击切换最大化**：新增 `toggleMaximize`（`window:maximize-toggle`），支持在画布 `44px` 统一顶栏空白处双击切换最大化/还原（交互子控件双击冒泡不触发），应用启动默认最大化并保留 macOS `hiddenInset` 交通灯位置。

### Testing Strategy
- 驱动：沿用 `test/browser-driver.test.ts` 真实 Chromium + 真实扩展夹具，断言收到 JPEG 帧与 metadata、源头延迟 ack 节流生效、`stopScreencast`/`close` 后不再出帧且标签保留。
- 主进程：`LiveViewHub` 单测覆盖先订后连自动挂载、Run 结束/暂停末帧定格（`frozen`）、节流、多订阅、退订停流、跨任务不串帧、超限丢帧、窗口销毁清理；`test/electron-ipc-channels.test.ts` 同时审计 `IPC_CHANNELS` 与 `IPC_EVENTS`；`test/electron-ipc.test.ts` 与 `test/workspace.test.ts` 覆盖 `target` 的 `404` 拒绝、用户原文/`turn.text`/`taskSubmission` 幂等保真及元数据截断隔离。
- Renderer：Vitest 覆盖坐标映射、轨迹层（含导航/滚动淡出清空）、标签树（含 `favIconUrl` CSP 降级与点击不抢焦点）、命令框（模型/思考等级、`create-uncertain`、IME/草稿隔离/未知结果门禁、运行中「暂停并纠偏」）、结果卡、完整记录/静态截图查看、`ModelFailureRecovery` 与人工请求表单；旧用例按行为迁移，仅随被拆除 UI 一并删除的断言须在当步验证记录逐项列出。
- 真实 Electron 回归：`test/electron-real-pause.test.js` 与 `test/electron-real-screenshot.test.js` 随 UI 替换步骤同步更新保持常绿；`test/fixtures/react-workspace-ui.mjs`（1768 行 / 25 场景）与 `test/react-workspace-ui.test.js` 在 Checkpoint C 前专步迁移并跑通 `npm run test:ui:runtime:full` 五档尺寸；真实 Chrome + 真实模型闭环可见实时画面、定格与轨迹。

### Boundaries
- **Always**：沿用模块 1–2 边界；每步严守 `≤ 3–5` 文件 / `≤ 200–300` 行新增（测试迁移与 IPC 胶水预先说明）；每步替换即删旧。
- **Ask first**：新增运行时依赖；修改 `csp.mjs`；变更 SQLite v8；把画面交互转发到网页。
- **Never**：向 Renderer 暴露原始 CDP 或任意标签的调试附加能力；关闭用户浏览器或标签；在旧三栏工作台上叠加新能力。

### Success Criteria
1. 任务执行中主视口 1 秒内出现被操作标签的实时画面（体感 ≥ 5 fps）；暂停/停止/Run 结束后平滑定格于最近帧且调试会话 detach、用户标签保留。
2. 每个 `click` / `fill` 在画面对应位置出现紫色光标、虚线轨迹与点击波纹，偏差 ≤ 画面边长 2%；导航或 `scroll` 后旧轨迹点淡出清空；失败动作显示 `[CODE]` 文字提示。
3. 底部唯一 `CommandDock` 可新建（含按任务选模型/思考等级、`confirmExecution` 与 `create-uncertain` 门禁）、发送、运行中「暂停并纠偏」（先 `pauseTask` 停稳再 `interveneTask`）、暂停、停止；`request_user_input`、`submit_plan`、未知结果门禁与 `ModelFailureRecovery` 均可在新界面完成。
4. `TaskStatusIsland` 与原地展开面板（`ResultCard`、`PendingForms`、`ModelFailureRecovery`、完整工作记录）展示最终回复、步骤轨迹、完整记录与对话、已登记静态 PNG 截图与确定性快捷追问芯片；左侧底栏保留「连接浏览器 / 用量 / 设置」入口；任务搜索/筛选/重命名/归档/取消归档/删除收进时钟「历史」浮层。
5. `dockview-react`、`TaskSpacePage`、`TaskSpaceConversation`、`AgentEvidencePreview`、`AppRail`、`AppTopbar`、`NewTaskDialog`、`TaskDetailDialog` 与冗余 CSS 已删除；五档尺寸（`<= 830px` 抽屉断点）无整页横向溢出且零 CSP console 报错；`npm run check && npm run build && npm test && git diff --check` 全部退出 `0`。

### 已确认决议（2026-11-23；2026-11-24 审阅补充）
1. **实时画面范围**：仅显示当前任务已接管的标签（含 Run 结束后末帧定格），其余标签显示最近截图或「实时画面尚未接入」；不为查看画面额外附加调试会话。
2. **任务管理入口**：任务搜索/筛选/重命名/归档/取消归档/删除收进结果卡/命令框旁的时钟「历史」浮层，左侧只保留浏览器标签树。
3. **目标标签芯片**：仅在 `sendTaskMessage` 与 `interveneTask` 新增可选 `target: { browserId, tabId }` 参数（不加在 `createTask`）；主进程校验标签存在（缺失报 `404`）并在保持 `turn.text` 原文的前提下将截断隔离的目标元数据告知模型。
4. **单一输入入口与顶栏拆除**：删除 `AppTopbar`、`NewTaskDialog` 与 `AgentEvidencePreview`；按任务选模型/思考等级、`confirmExecution` 与 `create-uncertain` 收进底部唯一 `CommandDock`。
5. **左侧栏底栏、点击语义、CSP 与断点**：`BrowserTreeRail` 底栏紧凑保留「连接浏览器 / 用量 / 设置」；单击标签仅设目标芯片与预览，不抢前台浏览器焦点，迷你地址栏「在浏览器打开」才调用 `focusBrowserTab`；远程 `http(s):` `favIconUrl` 一律降级为域名/首字色块徽标，仅 `data:image/` 走 `<img>`；抽屉断点统一为 `<= 830px`（与 `main.ts` 红绿灯阈值一致）。
6. **纠偏编排、记录/失败恢复与范围边界**：运行中 `CommandDock` 可随时编辑草稿，提交按钮为「暂停并纠偏」（顺序执行 `pauseTask` 确认停稳后再 `interveneTask`，暂停失败保留草稿不盲发）；`ModelFailureRecovery`、`browserOutcomeUncertain` 核对门禁、完整工作记录与静态 PNG 截图查看收进 `ResultCard` / 状态胶囊展开面板；模块 3 不做动态指标格与页面提取虚线框，追问芯片仅做确定性本地快捷动作。

---

### 补充规格（模块 3）：应用内一键授权浏览器连接（替代手工复制配对码）

#### Objective
- 替换当前暴露底层 `37219` 端口与长串 `pairingToken` 手工复制粘贴的调试式配对流程，为日常 Chromium 浏览器（Chrome / Edge / Arc / Brave）提供正式、低摩擦的**应用内一键「允许 / 拒绝」授权连接**体验。
- 安装扩展后无需输入或粘贴任何密钥：扩展自动向本地 GoalLead 发起连接请求，GoalLead 桌面端弹出带 4 位可视化核对码的授权卡片，用户点一下「允许」即签发该浏览器专属持久凭证，后续永久静默自动重连。
- 在桌面端「连接浏览器」弹窗提供正式的 3 步安装引导（含「在访达中打开扩展目录」直达按钮，替代手工复制 `.app/Contents/Resources/...` 路径）以及已授权浏览器列表与「取消授权」管理。
- 严格遵循「替换即删旧」：彻底移除主界面暴露的端口/密钥复制行与扩展弹窗的配对码输入框，未来上架 Chrome Web Store 后可直接无缝沿用本授权流（或平滑升级为 Native Messaging）。
- **本补充规格不做（Non-goals）**：Chrome Web Store 上架打包流程与 Native Messaging 传输层（后续独立发布阶段处理）；内置独立工作浏览器（路线 C）；变更 SQLite v8 或 `csp.mjs`；关闭用户浏览器或任何标签页。

#### Tech Stack
- 沿用现有纯 TypeScript 栈：Node `>=24.0.0`（`node:crypto`、`node:fs/promises`）、Electron `44.9.0`（`shell.showItemInFolder`）、Zod `4.6.7`、React `19` / TanStack Query、Chromium MV3 扩展；**零新增运行时依赖**。

#### Boundary Contracts

1. **WebSocket 协议扩展（[src/browser-bridge-contract.ts](../src/browser-bridge-contract.ts)）**：
   - `LoopbackWsConnection` 透传握手阶段已通过白名单校验的 `origin?: string`（`LoopbackWsServer` 仍强制仅绑定 `127.0.0.1` 且非 `chrome-extension://` 的 `Origin` 返回 HTTP `403`）。
   - 扩展 → 主进程（`extensionMessageSchema` 新增）：
     - `{ type: 'pair_request', browserId, browserName }`（未持有凭证或被吊销后发起授权申请）。
   - 主进程 → 扩展（`HostCommand` 新增）：
     - `{ type: 'pair_pending', requestId, verificationCode, expiresAt }`（4 位随机数字核对码，默认有效期 60 秒）；
     - `{ type: 'pair_approved', browserId, pairingToken }`（用户点击「允许」后下发该浏览器专属 24 字节随机凭证，下发后连接直接转入已认证态）；
     - `{ type: 'pair_rejected', reason: 'denied' | 'expired' | 'busy' }`（拒绝/超时/限流通知，随后以专用关闭码关闭：`4003` 拒绝、`4004` 超时、`4008` 限流）。
   - 已配对重连继续走 `{ type: 'hello', browserId, browserName, pairingToken }`：主进程使用 `timingSafeEqual` 校验该 `browserId` 对应的持久化凭证，且当连接携带 `Origin` 时强制校验与授权时记录的 `extensionOrigin` 一致；认证失败关闭码仍为 `4001`。

2. **每浏览器独立凭证持久化（`data/bridge.json`，权限 `0o600`）**：
   - 升级结构为 `{ version: 2, browsers: Record<browserId, { browserName, token, extensionOrigin?, approvedAt }> }`，原子写入（临时文件 `0o600` + 替换）。
   - 若读取到旧版 `{ pairingToken }` 文件，启动时兼容迁移为空 `browsers: {}`（不报错、不破坏其他数据目录文件），不再向 Renderer 暴露任何 `pairingToken`。

3. **防刷屏与防冒充保护（[src/browser-bridge.ts](../src/browser-bridge.ts)）**：
   - 未认证连接须在 `authTimeoutMs`（5 秒）内发出 `hello` 或 `pair_request`；进入待审批态后受 `pairTimeoutMs`（默认 60 秒）独立超时控制。
   - 同一 `browserId` 同时仅允许 1 条待审批请求（重复申请以 `4000` 替换旧等待连接）；全局待审批队列上限 5 条（超限返回 `pair_rejected(busy)` + `4008`）；被明确拒绝的 `browserId` 进入短冷却期（5 秒），避免恶意扩展死循环刷弹窗。

4. **白名单 Renderer IPC（严禁暴露 `pairingToken` 与原始 CDP，且通道名不含 `cdp`/`debugger`/`close`/`remove`）**：
   - `BrowserTreeSnapshot` 新增只读 `pendingPairings: PendingBrowserPairing[]`（`{ requestId, browserId, browserName, verificationCode, createdAt, expiresAt }`），使桌面端无需打开弹窗即可实时弹出授权卡片。
   - `BrowserBridgeInfo` **删除 `pairingToken` 字段**，改为 `{ running, port, error, extensionPath, pairedBrowsers: PairedBrowserSummary[] }`（`{ browserId, browserName, approvedAt, connected }`）。
   - 新增 3 个白名单 invoke 通道（全部 Zod `.strict()` 校验）：
     - `respondBrowserPairing`（`browser:respond-pairing`）：输入 `{ requestId: uuid, approved: boolean }`，执行允许/拒绝。
     - `revokeBrowserPairing`（`browser:revoke-pairing`）：输入 `{ browserId }`，删除该浏览器持久凭证、仅 `detach` 已附加调试会话并断开其 WS（绝不关闭浏览器或标签页）。
     - `revealBrowserExtension`（`browser:reveal-extension`）：无参数，主进程直接调用 `shell.showItemInFolder(extensionPath)` 打开扩展目录（不接收 Renderer 传入路径）。

5. **交互形态**：
   - **桌面端（历史 `BrowserTreeRail.tsx`，已替换）**：
     - 存在 `pendingPairings` 时，在左侧栏顶部与「连接浏览器」弹窗内均展示待授权卡片：**「`<browserName>` 请求连接 GoalLead」+ 4 位核对码 + 「允许」/「拒绝」**；
     - 「连接浏览器」弹窗改为正式 3 步引导（① 点「在访达中打开扩展目录」；② 在 Chrome/Edge 打开 `chrome://extensions` 并开启开发者模式；③ 点击「加载未打包的扩展程序」并选择该文件夹即可自动请求连接）+ 已授权浏览器列表（含在线状态与「取消授权」），彻底删除端口与配对密钥复制区域。
   - **扩展端（[extensions/chromium/](../extensions/chromium/manifest.json)）**：
     - 删除 `#token-input` 配对码输入框；状态清晰区分 `unpaired` / `pending_approval`（显示 4 位核对码与“请在 GoalLead 桌面端点击允许”）/ `connected` / `rejected` / `expired` / `revoked`；
     - 首次安装（`onInstalled`）自动发起一次 `pair_request`；收到拒绝（`4003`）、超时（`4004`）或被取消授权（`4001`）后停止自动重连，等待用户点击弹窗「连接 GoalLead」/「重新申请」再触发；
     - 端口配置收进折叠的 `<details>`「高级选项」（默认 `37219`），不干扰常规用户，同时保留自定义端口排障与自动化测试能力。

#### Commands
- 扩展语法检查：`node --check extensions/chromium/*.js`
- 类型检查：`npm run check`
- 构建：`npm run build`
- 定向单测/集成：`node --test --test-concurrency=1 test/browser-bridge.test.ts test/cdp-relay.test.ts test/browser-driver.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts`
- UI 单测：`npm run test:ui`
- 五档 Electron 运行态验证：`npm run test:ui:runtime:full`
- 全量回归：`npm run check && npm run build && npm test && git diff --check`

#### Project Structure（已落地范围）
- 桥接与协议：`src/browser-bridge-contract.ts`、`src/loopback-ws.ts`、`src/browser-bridge.ts`
- Electron IPC 边界：`src/electron/{contract.ts,ipc-channels.ts,preload.ts,ipc-actions.ts,main.ts}`
- MV3 扩展：`extensions/chromium/{background.js,popup.html,popup.js}`
- 桌面端 UI：`src/renderer/features/live/BrowserTreeRail.tsx`、`src/renderer/styles/visual-workspace.css`
- 测试同步：`test/{browser-bridge.test.ts,cdp-relay.test.ts,browser-driver.test.ts,electron-ipc-channels.test.ts,electron-ipc.test.ts,ui/mock-api.ts,ui/browser-tree-rail.test.tsx,fixtures/react-workspace-ui.mjs}`、`scripts/package-smoke.mjs`

#### Code Style
沿用仓库 Zod `.strict()` + `UserError` + 无 `any` 约定：
```ts
export const respondBrowserPairingInputSchema = z.object({
  requestId: z.uuid(),
  approved: z.boolean(),
}).strict();

export const revokeBrowserPairingInputSchema = z.object({
  browserId: browserIdSchema,
}).strict();
```

#### Testing Strategy
- **桥接与安全边界（`test/browser-bridge.test.ts`）**：真实 `127.0.0.1:0` 回环测试覆盖 `pair_request → pair_pending(4 位核对码) → approve → pair_approved → tabs_snapshot`、重启后凭独立 token 自动重连、跨 `extensionOrigin` 盗用 token 被拒、`reject(4003)` / `expire(4004)` 冷却与不自动循环重连、待审批队列上限（`4008`）、`revokeBrowserPairing` 仅 detach 不断用户标签、以及旧版 `bridge.json` 平滑迁移；同步扩展静态安全校验。
- **真实 Chromium 扩展端到端（`test/cdp-relay.test.ts`、`test/browser-driver.test.ts`）**：改用真实扩展点击连接 → 触发 `pair_request` → 主进程审批通过后自动连上（全程不填配对码），确保 CDP 中转与原子动作全绿。
- **IPC 与权限审计（`test/electron-ipc-channels.test.ts`、`test/electron-ipc.test.ts`）**：断言新通道不含禁用词、`getBrowserBridgeInfo` 不返回任何 token、`revealBrowserExtension` 仅打开宿主 `extensionPath` 而不接受外部路径。
- **Renderer 与五档尺寸（`test/ui/browser-tree-rail.test.tsx`、`test/react-workspace-ui.test.js`）**：覆盖待审批卡片展示与允许/拒绝交互、正式 3 步安装引导、已授权浏览器取消授权，以及五档窗口零溢出与零 CSP 报错。

#### Boundaries
- **Always**：主进程边界用 Zod `.strict()` 校验所有 WS 帧与 IPC 输入；每步实现控制在 `≤ 3–5` 文件（同步 IPC/测试胶水预先说明）；按步验收并更新 `tasks/todo.md`。
- **Ask first**：新增运行时依赖；修改 `csp.mjs`；变更 SQLite v8；新增 8 份核心文档外的 `.md` 文件。
- **Never**：向 Renderer 暴露任何 `pairingToken` 或原始 CDP；允许 `revealBrowserExtension` 接受 Renderer 指定路径；在拒绝、取消授权、断连或退出时关闭用户浏览器或任何标签页；在 `extensions/chromium/` 下写入明文开发配对文件。

#### Success Criteria
1. 全新加载扩展到 Chrome/Edge 后，用户无需复制端口或配对码：桌面端 2 秒内自动出现带 4 位核对码的「`<浏览器>` 请求连接 GoalLead」卡片，点「允许」后立即同步标签树。
2. 退出并重启 GoalLead 或浏览器后，已授权浏览器凭独立持久凭证自动静默重连，无需再次审批。
3. 点击「拒绝」或审批 60 秒超时后，扩展停止自动重试并展示清晰状态与「重新申请连接」入口，不会重复弹窗骚扰。
4. 在「连接浏览器」弹窗中可一键在访达打开扩展目录、查看已授权浏览器列表并执行「取消授权」（仅 detach 调试会话、100% 保留用户标签页）；主界面与扩展弹窗均不再出现端口/配对码粘贴流程。
5. `getBrowserBridgeInfo()` 不再包含 `pairingToken`，跨扩展 `Origin` 复用 token 被拒绝；`node --check extensions/chromium/*.js && npm run check && npm run build && npm test && git diff --check` 全部退出 `0`。

#### 已确认决议（2026-11-25）
1. **旧版已配对浏览器迁移**：`data/bridge.json` 从单全局 `pairingToken` 升级为每浏览器独立凭证后，原先手工配对过的浏览器重连时自动触发一次新的应用内「允许」确认（点一下完成升级），不保留旧手工配对码兼容。
2. **自定义端口折叠入口**：扩展弹窗默认完全隐藏端口字段，仅在折叠的「高级选项」中保留端口输入框（默认 `37219`）供非默认 `GOALLEAD_BRIDGE_PORT` 排障与测试使用。

---

## 六、路线 B 演进：能力地图与模块 1 规格（`companion-browser-flow`，已实现、待验收）

> 本节记录路线 B 的能力地图与原始规格。Task 1–6 已实现；真实日常 Chrome + 真实模型及人工验收仍待完成。原规格中的失败重试折叠目前未实现：失败保留在主时间线，成功重试也暂不折叠；焦点不明确时不自动猜测网页。

### 路线 B 能力地图（Capability Map）

| Module id | 职责与交付边界 | 依赖（Depends on） |
| --- | --- | --- |
| `companion-browser-flow` | 极轻悬浮个人助手下跑通首个浏览器自动化任务完整闭环：透传 `openerTabId` 实现 `click` 衍生新标签自动跟随、`STALE_REF` 源头防抖与自愈静默降噪、关键节点高清 PNG 静态截图留证、彻底删除 `screencast`/`LiveViewHub` 与重型大画布外壳、落地 Electron 单轻窗三态悬浮伴侣（`pill`/`command`/`expanded`/`wide` + 全局热键 `Option+Space` + 菜单栏托盘）及任务一级主体 + `@引用网页`/纯对话双态 | `—` |
| `parallel-companion` | 将 `Workbench` 全局单任务锁放开为按 `(browserId, tabId)` 互斥的多任务后台并发（2–4 任务并行），配合扩展复用独立「CodeLead 任务窗口」（共享日常 Chrome 登录态、不乱塞主办公窗、严守绝不关闭用户标签）并在悬浮胶囊实时展示运行数与待办提醒 | `companion-browser-flow` |

- **构建顺序**：`companion-browser-flow` → `parallel-companion`（本阶段只实施模块 1；模块 2 在模块 1 完成人工验收后再行细化）。

---

### 模块 1 规格：`companion-browser-flow`

#### Objective
- 彻底解决当前「去任务化导致衍生新标签页跟丢、页面停在旧页、`STALE_REF` 红框噪声、全屏伪直播画布低清卡顿且过重」的核心痛点，让 CodeLead 以 **HeyClicky / Spotlight 式极轻悬浮个人助手** 形态稳定跑通第一个高质量浏览器自动化任务闭环，并兼容不绑定网页的纯文本对话。
- **3 条黄金验证路径**：
  1. **已有网页 + 衍生新标签总结闭环**：用户在 Chrome 打开百度页 → 按全局热键 `Option+Space`（Windows `Alt+Space`）或点击悬浮胶囊唤出命令条（自动感知当前 Chrome 活跃页）→ 输入检索并点开新闻/热搜的指令 → 点击触发 `target="_blank"` 新标签后基于 `openerTabId` 自动跟随切换为当前焦点 → 在新页面总结交付结果、展示关键节点高清 PNG 截图卡及任务内双标签条（支持一键在 Chrome 跳回原页或新页）→ 全程主画面无 `[STALE_REF]` 红框噪声（内部自愈仅记入折叠记录）。
  2. **人工介入（验证码/滑块/登录）闭环**：操作撞上验证码或登录拦截时，`request_user_input` 将悬浮胶囊切为琥珀色温和提醒（不强抢焦点）→ 用户展开轻卡查看高清截图并点击「在 Chrome 打开」处理（切去 Chrome 窗口期间展开卡保持不闪退）→ 确认完成后自动续跑交付。
  3. **纯对话与从零新开网页闭环**：点 `×` 清除目标标签芯片后，既可直接完成纯文本问答/汇总，也可通过自然语言指令由 Agent `open_tab` 从零打开网页完成调研；任务结束、停止、断连或应用退出后 100% 保留用户日常 Chrome 与全部标签页。
- **Non-goals（模块 1 不做）**：多任务后台并发调度与独立「CodeLead 任务窗口」（归模块 2 `parallel-companion`）；语音 Push-to-Talk 与跨应用全屏录屏读屏；本地文件读写或系统 Shell 工具；变更 SQLite `user_version = 8`；放宽 [csp.mjs](../src/electron/csp.mjs)（`src/electron/csp.mjs`）；新增第三方运行时依赖。

#### Tech Stack
- **零新增运行时依赖**；沿用 Electron `44.9.0`（使用内置 `globalShortcut`、`Tray`、`screen`、`nativeImage`）、Node `>=24.0.0`、TypeScript（ESM）、Zod `^4.6.7`、React `^19.3.1`、TanStack Query `^5.105.3`、Zustand `^5.0.16`、`playwright-core@1.64.1`、Chromium Manifest V3 扩展（保持 `manifest.json` 最小权限 `["tabs", "debugger", "storage", "alarms"]` 不变）。

#### Boundary Contracts
1. **扩展与桥接层（[extensions/chromium/background.js](../extensions/chromium/background.js)、[src/browser-bridge-contract.ts](../src/browser-bridge-contract.ts)、[src/browser-bridge.ts](../src/browser-bridge.ts)）**：
   - `browserTabSchema` 新增可选字段 `openerTabId: z.number().int().positive().optional()`；`sanitizeTab` 在 `tab.openerTabId` 为正整数时透传（保留现有 `500` 条上限与字段截断）。
   - `BrowserBridgeServer` 新增主进程内部事件订阅接口 `onTabUpserted(listener: (event: { browserId: string; tab: BrowserTab }) => void): () => void`（绝不暴露给 Renderer 或 utilityProcess）。

2. **Agent 动作与事件契约（[src/agent-contract.ts](../src/agent-contract.ts)、[src/domain.ts](../src/domain.ts)、[src/browser-peer.ts](../src/browser-peer.ts)、[src/workbench.ts](../src/workbench.ts)）**：
   - `browserResultDataSchema` 新增可选 `openedTab: z.object({ tabId: z.number().int().positive(), title: z.string().max(500), url: z.string().max(4096) }).strict().optional()`；
   - `eventSchema.browserAction` 新增可选 `openedTabId: z.number().int().positive().optional()`（存入既有 `agent_events.data` JSON 列，不变更 SQLite v8 结构）；
   - `BrowserPeerSession.execute('click')` 在点击前先记录当前浏览器既有 `tabId` 集合，并经 `onTabUpserted` 监听新标签创建事件（点击完成后最多等待 `150 ms` 兜底异步弹窗到达）；若命中 `openerTabId === action.tabId` 且属于新创建标签，在 `click` 结果中返回 `openedTab`，同时由 `Workbench` 写入 `browserAction.openedTabId`；
   - `BrowserPeer` 新增可选方法 `captureScreenshot(): Promise<{ browserId: string; tabId: number; screenshot: string } | null>`：仅当当前存在已连接的 `BrowserDriver` 时采集 1 张高清 PNG（沿用 `<= 10 MiB`、随机文件名 `browser-<uuid>.png`、`0o600` 写入与 `Workbench.readScreenshot` 魔数/路径边界校验），**绝不**为截图主动 `attach` 新的调试会话；
   - `Workbench` 在两处关键节点尽力补采 1 张 PNG 图证（失败记日志或忽略，不阻断人工等待与正常结果交付）：① 进入 `request_user_input` 前；② Run 成功收尾调用 `closeBrowser()` 前（仅当该 Run 执行过浏览器交互动作且最新目标页在该 Run 内尚未留存截图时触发）；
   - 提示词与技能同步（[src/pi-session.ts](../src/pi-session.ts)、[src/pi-browser.ts](../src/pi-browser.ts)、[src/agent-skill-catalog.ts](../src/agent-skill-catalog.ts)）：明确跨轮续聊、导航、切页或 `click` 返回 `openedTab` 后必须先对最新 `tabId` 调用 `observe` 刷新 `ref`；明确无网页目标时可直接进行纯对话回答，无需强行调用 `list_tabs`。

3. **彻底拆除 `screencast` 推流链路（替换即删旧）**：
   - 删除 `src/live-view.ts` 与 `test/live-view.test.ts`；
   - 从 [src/browser-driver.ts](../src/browser-driver.ts)、[src/browser-peer.ts](../src/browser-peer.ts)、[src/cdp-relay.ts](../src/cdp-relay.ts) 拆除 `startScreencast`、`stopScreencast`、`captureSettleFrame`、`BrowserPeer.onFrame` 及仅服务于帧流的私有成员；
   - 从 [src/electron/contract.ts](../src/electron/contract.ts)、[src/electron/ipc-channels.ts](../src/electron/ipc-channels.ts)、[src/electron/preload.ts](../src/electron/preload.ts)、[src/electron/ipc-actions.ts](../src/electron/ipc-actions.ts)、[src/electron/main.ts](../src/electron/main.ts) 移除 `subscribeLiveView`、`unsubscribeLiveView`、`toggleMaximize` 与 `IPC_EVENTS.liveView`。

4. **Electron 单轻窗三态悬浮宿主契约（`src/electron/companion-window.ts` 与 IPC 边界）**：
   - **单轻窗四档尺寸**：`pill`（`260×48`）、`command`（`520×160`）、`expanded`（`460×640`）、`wide`（`760×680`）；实色圆角轻窗（延续 `#f5f5f7` / `#ffffff`，不启用透明 vibrancy）；
   - **锚定与向上展开**：默认锚定主屏 `workArea` 底部居中（避开系统栏与 Chrome 顶栏）；切换模式时保持底边锚点优先**向上展开**（避免被屏幕底边裁切），若用户拖动移动窗口则记录坐标并在所有模式切换后将窗口矩形钳制在当前所在显示器 `workArea` 内；
   - **状态与热键持久化（`data/window-state.json`，权限 `0o600`）**：经 Zod `.strict()` 校验持久化 `{ x?: number, y?: number, hotkey: CompanionHotkey }`；默认热键 `Alt+Space`（macOS 对应 `Option+Space`），仅放行白名单预设热键或 `'disabled'`（禁止任意系统按键组合）；`globalShortcut.register` 冲突时降级记录 `hotkeyConflict: true` 而不崩溃应用，并常驻系统菜单栏 `Tray`（点击/菜单支持「唤出命令条」「展开工作区」「退出」）；
   - **白名单 IPC 通道（严禁包含 `cdp`/`debugger`/`close`/`remove`）**：
     - Invoke：`getCompanionState`（`window:companion-state`）→ `CompanionWindowState`；`setCompanionMode`（`window:companion-mode`，输入 `{ mode: CompanionMode }`）→ `CompanionWindowState`；`setCompanionHotkey`（`window:companion-hotkey`，输入 `{ hotkey: CompanionHotkey }`）→ `CompanionWindowState`；
     - 单向推送：`IPC_EVENTS.companionEvent = 'window:companion-event'`（payload 为 `{ kind: 'summon', mode: 'command' | 'expanded' }` 或 `{ kind: 'state', state: CompanionWindowState }`），`preload.ts` 仅暴露 `onCompanionEvent(listener) => unsubscribe` 且不泄露 `IpcRendererEvent`；
   - **防打扰焦点纪律**：后台 Run 完成或进入 `request_user_input` / `submit_plan` 时，宿主绝不主动调用 `window.focus()` 抢占用户当前应用的键盘焦点；仅用户按下全局热键、点击托盘图标或点击悬浮胶囊时激活聚焦；点击 Chrome 窗口处理网页或复制内容（`window` `blur`）时，保持 `expanded` / `wide` 轻卡不自动收起。

#### Commands
- 扩展语法检查：`node --check extensions/chromium/*.js`
- 类型检查与 Pi SDK 契约：`npm run check`
- 构建产物：`npm run build`
- 前端组件单测：`npm run test:ui`
- 全量回归测试：`npm test`
- 两档 Electron 运行态验证：`npm run test:ui:runtime:full`
- 补丁格式检查：`git diff --check`

#### Project Structure
- **新增**：
  - `src/electron/companion-window.ts`（单轻窗三态几何状态机、位置/热键持久化、`globalShortcut` 与 `Tray` 协调）
  - `src/renderer/features/companion/CompanionShell.tsx`、`CompanionPill.tsx`、`TabPicker.tsx`
  - `src/renderer/styles/companion.css`
  - `test/companion-window.test.ts`、`test/ui/companion-shell.test.tsx`
- **修改**：
  - `extensions/chromium/background.js`、`src/browser-bridge-contract.ts`、`src/browser-bridge.ts`
  - `src/agent-contract.ts`、`src/domain.ts`、`src/browser-driver.ts`、`src/browser-peer.ts`、`src/cdp-relay.ts`、`src/workbench.ts`、`src/pi-session.ts`、`src/pi-browser.ts`、`src/agent-skill-catalog.ts`
  - `src/electron/{contract.ts,ipc-channels.ts,preload.ts,ipc-actions.ts,main.ts}`
  - `src/renderer/app/App.tsx`、`src/renderer/stores/shell.ts`、`src/renderer/features/live/{CommandDock.tsx,ResultCard.tsx,TaskHistory.tsx}`、`src/renderer/features/settings/SettingsDialog.tsx`、`src/renderer/pages/UsagePage.tsx`、`src/renderer/styles/base.css`
  - 对应测试：`test/{browser-bridge,cdp-relay,browser-driver,browser-peer,workspace,electron-ipc-channels,electron-ipc,electron-real-pause,electron-real-screenshot,react-workspace-ui}.test.*`、`test/fixtures/react-workspace-ui.mjs`、`test/ui/{mock-api,app-shell,command-dock,result-card,interactions,task-lifecycle,settings-regressions,shell-persistence}.test.*`
- **删除**：
  - `src/live-view.ts`、`test/live-view.test.ts`
  - `src/renderer/pages/VisualWorkspacePage.tsx`、`src/renderer/features/live/{LiveViewport.tsx,BrowserTreeRail.tsx,trajectory.ts}`、`src/renderer/styles/visual-workspace.css`、`test/ui/{live-viewport,browser-tree-rail}.test.tsx`

#### Code Style
沿用仓库 `.ts` 显式导入、禁用 `any`、`z.object(...).strict()` 边界校验与 `UserError` 约定：
```ts
import { z } from 'zod';

export const companionModeSchema = z.enum(['pill', 'command', 'expanded', 'wide']);
export type CompanionMode = z.infer<typeof companionModeSchema>;

export const setCompanionModeInputSchema = z.object({
  mode: companionModeSchema,
}).strict();

export const openedTabSchema = z.object({
  tabId: z.number().int().positive(),
  title: z.string().max(500),
  url: z.string().max(4096),
}).strict();
```

#### Testing Strategy
- **桥接、驱动与工作台（`node:test` + 真实回环 + 隔离 Chromium 扩展）**：覆盖 `openerTabId` 透传、`click` 触发 `target="_blank"` 自动检测并返回 `openedTab`、关键节点（交付前 / `request_user_input` 前）自动补采高清 PNG 截图且不额外建连、`screencast` 拆除后退出/断开仍 100% 保留标签。
- **单轻窗宿主状态机（`test/companion-window.test.ts`）**：覆盖主屏底部居中初始坐标、四档尺寸向上展开并钳制于多屏 `workArea`、`data/window-state.json` 损坏自动回退默认位置、热键白名单拒绝非法快捷键与系统冲突降级。
- **IPC 与安全审计（`test/electron-ipc-channels.test.ts`、`test/electron-ipc.test.ts`）**：确认旧 `subscribeLiveView`/`unsubscribeLiveView`/`toggleMaximize`/`liveView` 已删除、新通道无禁用词（`cdp`/`debugger`/`close`/`remove`）且 `onCompanionEvent` 不泄露原始 Electron 事件或宿主路径。
- **前端组件与交互（Vitest）**：覆盖 `pill` 态运行进度/完成绿点/待办琥珀提醒、`command` 态自动感知 Chrome 当前活跃页及 `@引用网页` 搜索或 `×` 转纯对话、`expanded`/`wide` 态任务列表切换/任务内关联 Chrome 标签条点击跳至真实 Chrome/`STALE_REF` 折叠降噪/高清 PNG 缩略卡放大/宽读切换/`Esc` 收回与失焦不闪退；同步保留现有供应商列表无遮挡与确认弹窗收紧回归。
- **真实 Electron 与人工 3 闭环验收**：更新 `test/electron-real-pause.test.js`、`test/electron-real-screenshot.test.js` 与 `test/fixtures/react-workspace-ui.mjs` 适配三态轻窗尺寸与零 CSP 报错，最后以真实日用 Chrome + 真实外部模型手工跑通前述 3 条黄金闭环。

#### Boundaries
- **Always**：全部扩展 WS、Renderer IPC 与 `data/window-state.json` 输入均在主进程边界用 Zod `.strict()` 校验；每个实现任务控制在 `≤ 3–5` 个源码文件（同步测试/IPC 胶水预先说明）；每步替换即删旧并经真实测试验证后再推进；保留工作区已有未提交的供应商滚动与确认弹窗有效修复。
- **Ask first**：新增 `package.json` 运行时依赖；变更 SQLite `user_version = 8`；放宽 [csp.mjs](../src/electron/csp.mjs)；新增 8 份核心文档以外的 `.md` 文件；扩展申请额外权限或向模型开放本地文件/Shell 工具。
- **Never**：向 Renderer 暴露原始 CDP、密钥或任意宿主文件路径；在断连、暂停、停止、归档、删除或退出时关闭用户浏览器或任何标签页；后台完成或待办时强抢其他应用键盘焦点；修改或删除 `data/pi/settings.json`、`data/pi/auth.json`、`usage_records`；未经用户明确指示执行 `git commit` 或 `git push`。

#### Success Criteria
1. 应用启动默认以底部居中极轻悬浮胶囊（`260×48`）驻留，支持 `Option+Space`（Windows `Alt+Space`）与菜单栏托盘随时唤出、四档尺寸（`pill`/`command`/`expanded`/`wide`）向上平滑变形及 `Esc` 收回；切换至 Chrome 窗口操作期间 `expanded`/`wide` 卡片不自动闪退，后台完成或待办仅胶囊变色提醒而不抢夺焦点。
2. 唤出命令条默认带入 Chrome 当前活跃页，支持 `@` 搜索切换任意已连接标签页或点 `×` 转为纯文本对话；不绑网页可纯聊，绑网页或指令触发后可顺畅执行浏览与总结。
3. 在真实 Chrome 跑通「已有百度页搜索并点开 `target="_blank"` 新标签 → 自动跟随切焦点 → 总结新页 + 保留原页/新页关联标签条 + 展示高清 PNG 静态截图卡」，主界面零 `[STALE_REF]` 红框噪声。
4. 遇到验证码/滑块拦截时胶囊琥珀色温和提醒，展开卡可查看截图并一键跳至 Chrome 原页处理，确认完成后继续交付。
5. `src/live-view.ts`、`VisualWorkspacePage.tsx`、`LiveViewport.tsx`、`BrowserTreeRail.tsx`、`trajectory.ts` 及所有 `screencast` 代码均已彻底删除且零残留引用；停止、取消、归档、删除或退出时 100% 保留用户 Chrome 进程与标签页。
6. `node --check extensions/chromium/*.js && npm run check && npm run build && npm test && npm run test:ui:runtime && git diff --check` 全部退出 `0`。

#### 已确认决议（2026-11-27，Q1–Q13）
1. **Q1 定位**：走路线 B（桌面个人 AI 助手 + 日常 Chrome 扩展无缝协作），不自建内置浏览器。
2. **Q2 组织**：以任务（Task）为一级主体，标签页收编为该任务实际关联/衍生出的网页。
3. **Q3 新开标签**：基于 `openerTabId` 自动跟随新衍生标签为焦点，并在任务内保留关联标签条供回切或直达 Chrome。
4. **Q4 自愈降噪**：跨轮/切页前先刷新页面引用源头防 `STALE_REF`；内部自愈重试静默收进折叠记录。
5. **Q5 形态**：彻底取消全屏大画布，采用 HeyClicky / Spotlight 式极轻悬浮伴侣。
6. **Q6 入口**：本期聚焦全局快捷键 + 文字指令 + Chrome 当前活跃页自动感知（暂不引入麦克风与全屏录屏权限）。
7. **Q7 防打扰**：模块 1 先打通当前页感知与 `@引用网页`；模块 2 补齐独立「CodeLead 任务窗口」与后台多任务并发。
8. **Q8 删旧与图证**：彻底删除 `screencast` 推流与紫色假光标，改为精简步骤流 + 关键节点（交付前 / 人工介入 / `observe`）高清 PNG 静态截图卡。
9. **Q9 能力边界**：支持纯对话 + 按需调用浏览器双态；保持 13 个受控安全工具与 SQLite v8 不变。
10. **Q10 节奏**：分两阶段推进——先完成 `companion-browser-flow` 轻壳单任务闭环，验收后推进 `parallel-companion`。
11. **Q11 停靠与失焦**：默认底部居中可拖并记忆位置、`Option+Space`（Win `Alt+Space`）+ 菜单栏托盘常驻；切去 Chrome 时不闪退展开卡。
12. **Q12 单窗变形**：单一实色圆角轻窗在 `pill（260×48）` ↔ `command（520×160）` ↔ `expanded（460×640）` ↔ `wide（760×680）` 间切换。
13. **Q13 后台提醒**：完成绿标、待办琥珀标在胶囊温和提示，绝不强抢其他应用键盘焦点。
