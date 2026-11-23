# CodeLead 需求基线

> 本文件仅记录当前已验证的基线需求，以及下一阶段经用户确认后实施的演进目标。

## 一、当前有效基线

1. **无项目单任务工作台**：用户直接以自然语言目标创建 `Task`，原子生成固定内置 `Browser Agent` 会话；支持重命名、搜索、状态筛选、归档（先停再归档）、取消归档（不自动恢复执行）和停止后确认删除。
2. **身份、草稿与并发隔离**：严格隔离不同 Task 的对话、待办、草稿与截图归属；轮询或迟到响应不覆盖较新输入；全局同一时间只允许一个任务执行，首次执行前须确认本地权限披露。
3. **人机协同与未知结果保护**：支持结构化人工问答（`request_user_input`）、方案确认（`submit_plan`）与暂停后介入；创建、发送或浏览器动作结果未知时禁止自动重放，须先核对状态或工作记录。
4. **模型选择与用量账本**：新建任务可选模型与思考等级而不改写全局默认；SDK 用量按 `sessionId + entryId` 真实记录去重，任务删除后用量快照保留；模型失败按认证、额度、网络、中止分类并保留恢复入口。
5. **安全与交互底线**：支持设置页多供应商 API Key / OAuth 认证、UUID nonce CSP、五档响应式布局与完整键盘/IME/焦点无障碍交互；静态截图须经归属与 PNG 魔数校验。

## 二、已确认能力地图（待按模块分步落地）

| Module id | 职责与交付边界 | 依赖（Depends on） |
| --- | --- | --- |
| `browser-bridge` | 极薄 Chromium MV3 扩展（~100–150 行）+ Electron 主进程本机回环桥接：实时同步 Chrome / Edge / Arc 的「浏览器 → 标签页」父子树，支持新开页/聚焦与单标签 `chrome.debugger` 通道转发（退出或断连绝不关闭用户浏览器或标签）；同时写入最小迭代护栏并清理 `createRepositoryTools` / `src/repository.ts` 死代码 | `—` |
| `playwright-driver` | 复用现成 `Playwright` 挂接 `browser-bridge` 的单标签调试通道，向 `Pi Agent` 注册固定原子浏览器工具（`list_tabs`、`open_tab`、`observe`、`click`、`fill`、`navigate` 等），每个动作输出元素坐标 `(x, y)` 结构化事件，`observe` 可附带截图；以原子工具替换 `browser_exec` 并当步删除旧 Python 链路；跑通「已有百度页查今日天气」与「从零新开页调研周三天气」两条闭环，收口 [BUG-0172 / BUG-0173](./bugs.md) | `browser-bridge` |
| `visual-workspace` | 按已确认的 [DESIGN.md](../DESIGN.md) v2 原型重构单页极简工作台：左侧可折叠「浏览器 → 标签页」树、主视口实时画面（持续 screencast 帧流及其白名单 IPC 通道在本模块实现）与紫色光标轨迹层、底部唯一悬浮输入框 + 灵动状态胶囊 + 轻量结果浮卡；同时拆除被替代的旧聊天工作台、`dockview-react` 与冗余样式 | `browser-bridge`, `playwright-driver` |
| `parallel-wall` | 按 [DESIGN.md](../DESIGN.md) v2 实现多标签并发调度、左侧任务分组连线、2×2 实时监看墙与单格原地人工介入（单页暂停等登录不阻塞其余并行标签） | `playwright-driver`, `visual-workspace` |

- **构建顺序**：`browser-bridge` → `playwright-driver` → `visual-workspace` → `parallel-wall`。
- **文档约定**：能力地图与当前活跃模块规格直接维护在本文件，任务拆解与进度维护在 [tasks/todo.md](../tasks/todo.md)，严守 [AGENTS.md](../AGENTS.md) 的 8 文档铁律，不新增独立 `.md` 文件。

## 三、模块 1 规格：`browser-bridge`（已完成验收）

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

## 四、模块 2 规格：`playwright-driver`（规格已确认，待实施）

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
