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

## 模块 3：`visual-workspace` 规划完成，待实施（2026-11-23；2026-11-24 审阅修订）

- **规格**：[requirements 第五节](../docs/requirements.md)；6 项决议已确认（实时画面仅限接管标签与末帧定格、任务管理收进时钟「历史」浮层、`target` 仅限发送/纠偏且不污染 `turn.text`、拆除 `AppTopbar`/`NewTaskDialog` 合入 `CommandDock`、点击不抢焦点与 `favIconUrl` 防 CSP 降级与 `<= 830px` 断点、运行中「暂停并纠偏」串行编排与失败/记录收口）。
- **依赖顺序**：`Task 1` → `Task 2` → `Task 3` → `[Checkpoint A]` → `Task 4` → `Task 5` → `[Checkpoint B]` → `Task 6` → `Task 7` → `Task 8` → `Task 9` → `[Checkpoint C]`。
- **替换策略**：每步新组件上线即删除其替代的旧组件与对应样式/测试，不并存；尚未替换的旧部件（如过渡期 `TaskDetailDialog`）继续承担原职能，受影响的真实 Electron 测试随步同步更新。

| 风险 | 影响 | 缓解策略 |
| --- | --- | --- |
| 帧流经扩展 WS 带宽与延迟 | 中 | JPEG q60 + `maxWidth` 1280 + 源头延迟 `ack` 背压（≥ 125 ms，≤ 8 fps）+ 末帧定格缓存；单帧 > 2 MiB 丢弃 |
| 后台标签 screencast 不出帧 | 中 | 无新帧时保留最后一帧并标注「画面暂停」；Checkpoint A 用未禁用后台节流的浏览器实测 |
| 光标坐标与画面错位（滚动/缩放/DPR） | 中 | 基于帧 metadata 映射；导航/`scroll` 后旧轨迹点淡出清空；Vitest 覆盖多种比例与 letterbox |
| 旧 UI 测试大面积失效 | 高 | 每步按行为迁移测试；拆除分 Task 4/5/6/7 四步进行；严禁放宽断言 |
| 推送 IPC 订阅泄漏 | 低 | preload 仅返回退订函数；`webContents` 销毁与任务停止时清理 |
| 远程 `favIconUrl` 触发 CSP `img-src` 报错 | 中 | 仅 `data:image/` 走 `<img>`，其余一律渲染域名/首字色块徽标 |
| `target` 注入污染 `turn.text` 破坏幂等/核对门禁 | 高 | `target` 仅限 `sendTaskMessage`/`interveneTask`，`turn.text` 保持用户原文，运行时独立拼装截断后的不可信元数据 |
| 真实 Electron 回归夹具耦合旧 DOM 导致风险后置 | 高 | Task 4–7 随步同步 `electron-real-pause.test.js` / `electron-real-screenshot.test.js`；Task 8 专步迁移 1768 行 `react-workspace-ui.mjs` 并预先说明超行数 |

- [x] **Task 1：`BrowserDriver` 持续 screencast**（2026-11-24 已验收提交 · Depends on: None）
  - **Acceptance**：`startScreencast(onFrame)` / `stopScreencast()` 经 `newCDPSession(page)` 实现并 ack；`close()` 自动停流；`BrowserPeerSession` 暴露当前接管目标与 `onFrame`，切换标签或关闭时停流；真实 Chromium 收到 JPEG 帧与 metadata，关闭后标签保留。
  - **Verify**：`npm run check && node --test --test-concurrency=1 test/browser-driver.test.ts test/browser-peer.test.ts test/cdp-relay.test.ts && git diff --check`。
  - **Files**：`src/browser-driver.ts`、`src/browser-peer.ts`、`src/cdp-relay.ts`、`test/browser-driver.test.ts`、`test/browser-peer.test.ts`、`test/cdp-relay.test.ts`。真实 `newCDPSession(page)` 需要中转支持浏览器/子会话附加与 screencast 事件路由，因此较原计划增加中转实现及测试两处文件。
  - **验证记录（2026-11-24）**：真实无头 Chromium + 真实扩展收到 JPEG q60 帧，顶层尺寸核对为 JPEG 实际像素（1920×1080 视口对应 1280×720 图像），metadata 保留视口尺寸；逐帧 ack、零订阅停流、多订阅、切换标签停旧流并启动新流、关闭后不再出帧且测试标签保留均通过。审查发现的三项问题已修复：断连取消已接收但排队中的生命周期命令，真实 `peer.close()` 竞态重复 10/10 通过；慢速 ack 不阻塞普通鼠标动作，帧流生命周期命令保持顺序；1920 宽视口实测 JPEG 尺寸正确。三组测试合计 15/15 通过，`npm run check` 与 `git diff --check` 通过。尚未覆盖有头 Chromium、Electron 推送链路、用户日常浏览器、独立复审及人工验收；Task 2 未开始。源头 ack 节流背压与 `BrowserPeer` 接口暴露在 Task 2 衔接补齐。复测发现调试器提示条滑入动画期间首帧实际 JPEG 宽可瞬态为 1269–1273（≤ 1280），已将 `test/browser-driver.test.ts` 改为独立解码 JPEG SOF 核对精确像素宽高与缩放上界，连续 3/3 次及三组 15/15 全绿后提交推送。

- [x] **Task 2：`LiveViewHub`、源头 ack 背压与推送 IPC**（2026-11-24 已验收提交 · Scope: M · 源头背压 + `LiveViewHub` + 5 处 IPC 胶水 + 测试同步，预先说明文件数超出 · Depends on: Task 1）
  - **Acceptance**：`BrowserDriver` 改为节流窗口延迟 `ack`（≥ 125 ms）；`BrowserPeer` 暴露 `currentTarget()`/`onFrame()`；`Workbench` 暴露按 `taskId` 挂接活跃 peer 钩子；`LiveViewHub` 支持持久订阅（先订后连自动挂载）、末帧定格缓存（Run 结束/暂停发 `frozen` 保留末帧）、零订阅停流、跨任务不串帧、超 2 MiB 丢帧、窗口销毁清理；`IPC_EVENTS.liveView`（`browser:live-view`）与 `IPC_CHANNELS` 分离，`preload` 仅暴露 `onLiveView(listener) => unsubscribe`，`electron-ipc-channels.test.ts` 同步安全审计。
  - **Verify**：`npm run check && npm run build && node --test --test-concurrency=1 test/browser-driver.test.ts test/browser-peer.test.ts test/live-view.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts && npm run test:ui && git diff --check`。
  - **Files**：`src/browser-driver.ts`、`src/browser-peer.ts`、`src/live-view.ts`、`src/workbench.ts`、`src/electron/{contract.ts,ipc-channels.ts,preload.ts,ipc-actions.ts,main.ts}`、`test/{browser-driver.test.ts,live-view.test.ts,electron-ipc-channels.test.ts,electron-ipc.test.ts,ui/mock-api.ts}`。
  - **验证记录（2026-11-24）**：完成 `BrowserDriver` 默认 125 ms 源头延迟 `ack` 背压及停流定时器清理、`BrowserPeer` 可选实时流接口、`Workbench` 活跃 peer 钩子与 `assertTask`、`LiveViewHub` 持久订阅/末帧定格/节流/隔离/超限与非 JPEG 丢弃/窗口销毁清理，以及 `IPC_EVENTS.liveView` 与 Preload `onLiveView` 白名单接入。**审查修复（2026-11-24）**：① 解决页面单次更新停在旧画面：`BrowserDriver` 改为令牌桶间隔延迟 `ack` 并在延迟窗口静默后通过 `Page.getLayoutMetrics` + `Page.captureScreenshot` 补采末帧，`LiveViewHub` 补齐节流窗口尾沿定时器收敛与 Run 结束前挂起帧刷出；② 解决切标签画面归属不一致：`LiveViewHub` 通过 `resolveState()` 在新标签首帧到达前保持旧标签 `frozen` 归属与 `lastFrame`（无历史帧时返回新标签 `live` 等待首帧），并同步现有订阅者状态且保留后续新标签首帧的 `targetChanged` 旁路。`npm run check`、`npm run build`、`node --test --test-concurrency=1 test/browser-driver.test.ts test/browser-peer.test.ts test/live-view.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/electron-profile.test.ts`（26/26）、`test/browser-driver.test.ts` 连续 3/3 次、`npm run test:ui`（Vitest 6 个文件 / 146/146）及 `git diff --check` 全部退出 `0`。尚未覆盖有头 Chromium、真实 Electron 窗口实时帧推送端到端链路（留待 Checkpoint A）与人工验收；Task 3 未开始。

- [x] **Task 3：`target` 目标标签后端契约**（2026-11-24 已验收提交 · Scope: S · 4 文件 + 测试同步 / 约 120 行 · Depends on: Task 2）
  - **Acceptance**：`sendTaskMessage` / `interveneTask` 支持可选 `target: { browserId, tabId }`（Zod `.strict()`），`createTask` 不新增该字段；主进程校验目标存在于 `browserBridge.getTree()`（不存在抛 `404`）；`turn.text`、`agent_messages`、`#existingRequest` 与 `taskSubmission` 保持用户原文，仅送入 `entry.process.run()` 时附带长度截断（标题 ≤ 120、URL ≤ 512）且标记为不可信元数据的目标上下文。
  - **Verify**：`npm run check && npm run build && node --test --test-concurrency=1 test/electron-ipc.test.ts test/workspace.test.ts && npm run test:ui && git diff --check`。
  - **Files**：`src/electron/{contract.ts,ipc-actions.ts}`、`src/workbench.ts`、`test/{electron-ipc.test.ts,workspace.test.ts}`（`test/ui/mock-api.ts` 无需改动）。
  - **验证记录（2026-11-24）**：完成 `BrowserTarget` 类型导出、`GoalLeadApi` 仅对 `sendTaskMessage` / `interveneTask` 扩展可选 `target`（`createTask` 不接收）、`ipc-actions.ts` Zod `.strict()` 校验与 `browserBridge.getTree()` `404` 存在性校验、以及 `Workbench` 的 `formatBrowserTargetPrompt`（标题 ≤ 120、URL ≤ 512、控制符清洗、JSON `</` 转义及 `<untrusted_browser_target_metadata>` 边界隔离），并保证 `turn.text`、`agent_messages`、`#existingRequest` 与 `taskSubmission` 保持用户原文。**审查修复（2026-11-24）**：将 `target` 存在性解析改为在 `#existingRequest` 幂等识别与前置状态检查之后再求值，确保关闭目标标签后以同一 `requestId` 重发/重新介入仍返回原 `runId` 而非 `GOALLEAD_404`，新请求指向已关闭标签仍返回 `404`。`npm run check`、`npm run build`、`node --test --test-concurrency=1 test/electron-ipc.test.ts test/workspace.test.ts test/electron-ipc-channels.test.ts`（34/34）、`npm run test:ui`（6 个文件 / 146/146）及 `git diff --check` 全部通过。尚未覆盖真实 Electron + 有头 Chromium + 扩展全链路联调（规划归 Checkpoint A）。

- [x] **Checkpoint A**（2026-11-24 已通过真实联调与全量回归，后端冻结）：真实 Electron + 有头 Chromium（未禁用后台节流）+ 真实扩展验证实时帧流、源头背压、Run 结束/暂停末帧定格、退出保标签与 `target` 契约；全量 `npm run check && npm run build && npm test && git diff --check` 全绿，后端冻结后进入 UI 替换。
  - **联调与全量验证记录（2026-11-24）**：使用独立临时构建的 Electron 应用 + 未传递 `--disable-backgrounding-occluded-windows` / `--disable-renderer-backgrounding` 的有头 Chromium + 真实 `extensions/chromium` 扩展完成全链路联调：`subscribeLiveView` 先订后连收到 `state: live` 与有效 JPEG 首帧（`1273×741`，视口 `1282×742`）、初始后 `20 ms` 单次重绘收敛为红色、`30 ms` 脉冲 `750 ms` 期间受源头背压节流仅收 `6` 帧、脉冲停止 `15 ms` 后单次重绘收敛为蓝色；将对比标签提到前台 `450 ms` 模拟切后台期间，有头窗口同框未遮挡场景共收 `3` 帧、`lastFrame` 完好保留（未报任何错误）；Run 结束与 `pauseTask` 后均准确收到 `state: frozen`、保留蓝/绿末帧且 `debuggerAttached === false`；`target` 不存在/已关闭标签在 `interveneTask` 与新 `sendTaskMessage` 均报错拒绝，关闭标签后以原 `requestId` 重发幂等返回原 `runId`，Electron 退出后受控与对照标签均保留可访问。另注：联调中观测到 Electron 44 `contextBridge` 会将 `preload.ts` 抛出的自定义 `Error.code`/`Error.name` 剥离并标准化为 `name: 'Error'`（保留 `message`），Task 4–7 迁移渲染层错误识别时需注意该宿主边界行为。全量 `npm run check`、`npm run build`、`npm test`（Vitest `6` 个文件 `146/146` + Node 串行 `298/298`）及 `git diff --check` 全部退出 `0`。尚未覆盖人工肉眼交互与真实外部大模型（归 Checkpoint C）。

- [x] **Task 4：`VisualWorkspacePage` + 实时画面与轨迹层，替换 `TaskSpacePage`、`TaskSpaceConversation`、`AgentEvidencePreview` 与 `dockview-react`**（2026-11-24 已验收提交 · Scope: M · 新建 4 文件 + 同步 6 处入口/样式/包配置并删除 4 个旧文件 + 测试迁移 · Depends on: Checkpoint A）
  - **Acceptance**：主视口显示实时帧、停流定格末帧（文字标注「画面已定格」/「画面暂停」），无帧时回退最近已登记静态截图或「实时画面尚未接入」；顶部 36px 迷你地址栏含「在浏览器打开」（调 `focusBrowserTab`）；坐标映射函数覆盖缩放/letterbox；紫色光标、虚线轨迹、点击波纹、失败 `[CODE]` 提示，导航/`scroll` 后淡出清空旧轨迹点，尊重 `prefers-reduced-motion`；过渡期保留打开 `TaskDetailDialog` 的临时入口；删除 `TaskSpacePage.tsx`、`TaskSpaceConversation.tsx`、`AgentEvidencePreview.tsx`、`task-space.css` 及 `dockview-react` 依赖；同步迁移对应 Vitest 用例与 `electron-real-pause.test.js` / `electron-real-screenshot.test.js` 的详情入口选择器。
  - **Verify**：`npm run check && npm run build && npm run test:ui && node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js && git diff --check`；`git grep dockview` 零残留。
  - **Files**：`src/renderer/pages/VisualWorkspacePage.tsx`、`src/renderer/features/live/{LiveViewport.tsx,trajectory.ts}`、`src/renderer/styles/visual-workspace.css`、`src/renderer/styles/{app.css,prototype-alignment.css}`、`src/renderer/app/App.tsx`、`src/renderer/features/tasks/TaskDetailDialog.tsx`、`package.json`、`package-lock.json`、`test/ui/{live-viewport.test.tsx,app-shell.test.tsx,task-lifecycle.test.tsx,interactions.test.tsx,settings-regressions.test.tsx,mock-api.ts}`、`test/{electron-real-pause.test.js,electron-real-screenshot.test.js}`；删除 `src/renderer/pages/TaskSpacePage.tsx`、`src/renderer/features/tasks/{TaskSpaceConversation.tsx,AgentEvidencePreview.tsx}`、`src/renderer/styles/task-space.css`。
  - **验证记录（2026-11-24）**：完成 `trajectory.ts`（`computeContainedRect`、`mapViewportPointToStage`、`extractTrajectory`、`latestRegisteredScreenshot`、`latestActionTarget`）、`LiveViewport.tsx`（36px 迷你地址栏与「在浏览器打开」、实时/「画面已定格」/「画面暂停」图文状态、已登记 PNG 截图按需回退与非 PNG 拒绝、「实时画面尚未接入」占位、#7253ec 光标/虚线路径/点击波纹/失败 `[CODE]` 提示及 `navigate`/`scroll` 淡出清空并尊重 `prefers-reduced-motion`）、`VisualWorkspacePage.tsx`（空状态 + 过渡期「待处理 / 查看工作记录 / 管理任务」详情入口）与 `visual-workspace.css`；删除 `TaskSpacePage.tsx`、`TaskSpaceConversation.tsx`、`AgentEvidencePreview.tsx`、`task-space.css`、`prototype-alignment.css` 内 `.task-space__dockview` 规则并卸载 `dockview-react`。`npm run check`、`npm run build`、`npm run test:ui`（Vitest 7 个文件 / 137/137 通过，含新增 `live-viewport.test.tsx` 7 项）、`node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js`（3/3 通过）、`git diff --check` 全部退出 `0`，`git grep -n "dockview" -- ':!docs/' ':!tasks/'` 零匹配。**因旧 UI 拆除而在 `test/ui/app-shell.test.tsx` 中同步移除的 15 项用例**（行为仍保留者已按行为迁移至 `VisualWorkspacePage`/`TaskDetailDialog`；发送事务与草稿门禁仍由 `task-lifecycle.test.tsx` 覆盖并将在 Task 6 `CommandDock` 补回）：`keeps the multi-session card container while showing Browser Agents for one task`、`restores focus to the same Agent card after closing its Dockview inspection`、`navigates task coordination tabs by keyboard and keeps the message composer mounted`、`reorders Agent cards by dragging and saves per-task card width without changing sessions`、`preserves the inline message draft when IPC sending is uncertain, with no automatic retry`、`waits for a fresh inline task detail before enabling send`、`enables inline sending after an initially failed task read recovers via %s`、`does not let a late inline retry unlock a different task`、`does not let a late inline send clear a draft entered after returning`、`unlocks an inline message when exact evidence says it was not applied`、`moves focus out of a conversation that becomes a narrow overlay and closes`、`returns focus to the visible conversation toggle when a resize drops focus`、`keeps the narrow task conversation open when its recipient list consumes Escape`、`keeps a task draft isolated when switching tasks and opens pending answers`、`keeps Task Space send reconciliation single-flight after switching tasks and back`。尚未覆盖全套五档 `react-workspace-ui.test.js`（规划归 Task 8）与人工交互验收（规划归 Checkpoint B）。

- [x] **Task 5：`BrowserTreeRail` + 时钟「历史」任务管理浮层，替换 `AppRail` 与 `AppTopbar`**（2026-11-24 已验收提交 · Scope: M · 新建 2 组件与 1 测试文件 + 同步 6 处页面/状态/样式与测试迁移，预先说明测试迁移超行数 · Depends on: Task 4）
  - **Acceptance**：`224px` 可折叠浏览器树按浏览器分组，仅渲染 `data:image/` favicon（远程 `http(s):` 一律降级色块徽标，零 CSP 报错），图文并存状态微点，分组 `+` 新开 `http(s):` 页；单击标签仅设为目标芯片与预览不抢前台焦点；桥接未运行或未配对时显示配对引导；底栏紧凑保留「连接浏览器 / 用量 / 设置」三入口；任务搜索/筛选/重命名/归档/取消归档/删除迁至时钟「历史」浮层；抽屉断点统一为 `<= 830px`（含窄屏展开按钮与 `inert`/`aria-hidden`），键盘可达；删除 `AppRail.tsx` 与 `AppTopbar.tsx` 并同步更新相关测试。
  - **Verify**：`npm run check && npm run build && npm run test:ui && node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js && git diff --check`。
  - **Files**：`src/renderer/features/live/{BrowserTreeRail.tsx,TaskHistory.tsx,LiveViewport.tsx,trajectory.ts}`、`src/renderer/pages/{VisualWorkspacePage.tsx,UsagePage.tsx}`、`src/renderer/app/App.tsx`、`src/renderer/stores/shell.ts`、`src/renderer/styles/{app.css,visual-workspace.css}`、`test/ui/{browser-tree-rail.test.tsx,live-viewport.test.tsx,app-shell.test.tsx,task-lifecycle.test.tsx,interactions.test.tsx,settings-regressions.test.tsx,mock-api.ts}`、`test/{electron-real-pause.test.js,electron-real-screenshot.test.js}`；删除 `src/renderer/app/AppRail.tsx`、`src/renderer/app/AppTopbar.tsx`。
  - **验证记录（2026-11-24）**：完成 `BrowserTreeRail.tsx`（`224px` 按浏览器分组与桌面折叠、`safeFaviconDataUrl` 仅允许 `data:image/` 而远程 `http(s):` 一律降级首字色块、`接管中/目标/当前` 图文并存状态、分组 `+` 内联校验并新开 `http(s):` 标签、单击标签仅设 `selectedTarget` 不调 `focusBrowserTab`、桥接未运行/等待配对/已连接三态引导卡片与配对弹窗、底栏「连接浏览器 / 用量 / 设置」三入口、统一 `<= 830px` 模态抽屉与 `inert`/`aria-hidden`/焦点回退）、`TaskHistory.tsx`（时钟触发非模态 Popover，集成 `Cmd/Ctrl+K`、搜索、状态筛选、切换、内联重命名、归档/取消归档含运行中二次确认、删除与草稿清理及 IME/`Escape`/opener 焦点回退）、`VisualWorkspacePage.tsx` 与 `LiveViewport.tsx`（目标标签芯片 `×` 与选中标签预览联动）及单行桌面壳层样式改造，删除 `AppRail.tsx` 与 `AppTopbar.tsx`。**审阅修复（2026-11-24）**：① 切换所选标签时按目标 `(browserId, tabId)` 严格归属过滤静态截图（`trajectory.ts` `latestRegisteredScreenshot` 仅匹配明确标明同一标签页的截图，跳过他标签及无标签归属旧截图；`LiveViewport.tsx` 以 `shotKey` 绑定 `staticImage` 并在同帧同步隐藏旧图且自增 `shotRevisionRef` 丢弃迟到响应），覆盖「先看 A 截图再选 B」回归用例；② `PairingGuideDetails` 依据 `tree.running` 与 `tree.browsers` 明确区分桥接未运行、等待配对与已连接三态，并在配对弹窗刷新后同步更新为已连接摘要。`npm run check`、`npm run build`、`npm run test:ui`（Vitest **8 个文件 / 147/147** 全绿，含新增 `live-viewport.test.tsx` 9 项与 `browser-tree-rail.test.tsx` 7 项、`app-shell.test.tsx` 全部 41 个用例等价迁移无静默删减）、`node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js`（**3/3** 全绿）、`git diff --check` 全部退出 `0`，`git grep -n "AppRail\|AppTopbar" -- src/ test/ ':!test/fixtures/react-workspace-ui.mjs'` 零残留。尚未覆盖全套五档 `react-workspace-ui.test.js`（规划归 Task 8）与 **Checkpoint B** 人工体验验收。

- [x] **Checkpoint B**（2026-11-24 用户确认进入 Task 6）：人工验收新骨架——左侧真实标签树 + 底栏「连接浏览器/用量/设置」+ 时钟历史浮层 + 主视口实时画面与轨迹；`TaskDetailDialog` 暂留承担对话、待办与失败恢复。

- [x] **Task 6：`CommandDock`（底部唯一悬浮命令框 + 目标芯片 + 模型/思考等级选单 + 状态胶囊），替换 `NewTaskDialog`**（2026-11-24 已验收提交 · Scope: M · 新建 1 组件与 1 测试文件 + 同步 6 处页面/状态/样式与测试迁移，预先说明测试迁移超行数 · Depends on: Checkpoint B）
  - **Acceptance**：单一悬浮命令框支持新建（含按任务选择模型与思考等级不改写全局默认、`confirmExecution` 首次权限披露、`create-uncertain` 未知创建结果门禁）、发送、运行中「暂停并纠偏」（顺序执行 `pauseTask` 确认停稳后再 `interveneTask`，暂停失败保留草稿）、暂停、停止；草稿按 Task/Session 隔离、IME、自动增高、`SendTransaction` 未知结果门禁；目标芯片 `×` 回到从零新开；发送/纠偏携带 `target`；删除 `NewTaskDialog.tsx` 并同步迁移相关 Vitest 与 `electron-real-*` 用例。
  - **Verify**：`npm run check && npm run build && npm run test:ui && node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js && git diff --check`。
  - **Files**：`src/renderer/features/live/CommandDock.tsx`、`src/renderer/features/live/BrowserTreeRail.tsx`、`src/renderer/features/tasks/task-message-gate.ts`、`src/renderer/pages/VisualWorkspacePage.tsx`、`src/renderer/app/App.tsx`、`src/renderer/stores/shell.ts`、`src/renderer/styles/visual-workspace.css`、`test/ui/{command-dock.test.tsx,shell-persistence.test.tsx,app-shell.test.tsx,interactions.test.tsx,task-lifecycle.test.tsx,settings-regressions.test.tsx,browser-tree-rail.test.tsx}`、`test/electron-real-screenshot.test.js`；删除 `src/renderer/features/tasks/NewTaskDialog.tsx`。
  - **验证记录（2026-11-24）**：完成 `CommandDock.tsx`（统一悬浮命令栏兼任「新建任务」与「当前任务指挥」，整合目标标签芯片与 `×` 清除回零、按任务选择模型与思考等级且不改写全局默认、首次授权 `confirmExecution` 披露、`create-uncertain` 防重创建门禁、自动增高无拖拽手柄文本域、IME 安全发送、按 `${taskId}/${sessionId}` 统一草稿键并配合 `SendTransaction` 未知结果核对与单飞门禁、运行中「暂停并纠偏」顺序确认暂停停稳再提交 `interveneTask` 并在暂停失败时保留草稿、动态状态胶囊「暂停 / 停止 / 轨迹 ▾」快捷控制），在 `VisualWorkspacePage.tsx` / `App.tsx` / `shell.ts` 接入并删除 `NewTaskDialog.tsx` 与旧 `newTaskOpen` 状态、`visual-workspace.css` 补齐对应样式；`electron-real-screenshot.test.js` 同步改由 `#open-settings` / `#settings-dialog` 验证正式包 CSP 下 Radix `react-remove-scroll` 动态样式 nonce（与原 `#new-task-dialog` 验证同一个动态样式注入与 CSP 不变量）；Vitest 原有 `app-shell.test.tsx` / `interactions.test.tsx` 等已按 `CommandDock` 等价迁移，无断言削弱。**审阅修复（2026-11-24）**：① 提交瞬间快照目标标签（`shell.ts` 为 `SendTransaction` 增加经严格 Zod 校验的可选 `target` 字段；`CommandDock.tsx` 在提交前锁定 `capturedTarget` 并在创建/发送/暂停并纠偏及后续 `#dock-retry-intervene` 全链路复用该快照，不再重读实时 `selectedTarget`）；② 编辑 `not-applied` 介入事务时先调用 `clearSend` 清除旧事务（仅限 `not-applied` 且仅当本地清除成功时才写入新草稿，防止显示文本与待重试事务分叉），使修改后文本作为新 `requestId` 提交并关闭无效重试入口（同时仅在任务仍暂停时允许介入重试）；③ `task-message-gate.ts` 将未提交草稿键统一为 `${taskId}/${sessionId}` 并与 `${taskId}/intervene` 事务键分离，配合跨键事务回退检索，任务从运行中自然完成、失败或暂停切换时输入框草稿保持可见。新增 `command-dock.test.tsx` 3 项审阅回归与 `shell-persistence.test.tsx` 目标持久化校验：`npm run check`、`npm run build`、`npm run test:ui`（Vitest **9 个文件 / 156/156** 全绿，含 `command-dock.test.tsx` 8 项与 `shell-persistence.test.tsx` 7 项）、`node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js`（**3/3** 全绿）、`git diff --check` 全部退出 `0`，`git grep -n "NewTaskDialog\|new-task-dialog\|newTaskOpen\|setNewTaskOpen" -- src/ test/ ':!src/renderer/styles/' ':!test/fixtures/react-workspace-ui.mjs'` 零残留。尚未覆盖五档尺寸 `react-workspace-ui.test.js`（规划归 Task 8）与人工体验验收。

- [x] **Task 7：`ResultCard` + `PendingForms` + 轨迹/记录与失败恢复面板，替换 `TaskDetailDialog`**（Scope: M · 新建 4 文件 + 同步入口/命令框/历史/样式并删除 `TaskDetailDialog` 与测试迁移，预先说明测试迁移超行数 · Depends on: Task 6）
  - **Acceptance**：结果浮卡展示状态、横向折叠步骤、最终回复、确定性快捷追问芯片、可关闭；状态胶囊「轨迹 ▾」与结果卡可展开完整工作记录、多轮历史消息与已登记静态 PNG 截图读取；抽出并复用 `PendingForms`（`request_user_input` / `submit_plan`）与 `ModelFailureRecovery`（含认证失败自动 `exitTask`、额度/网络/中止恢复与 `browserOutcomeUncertain` 核对门禁，失败无回复时自动显现）；删除 `TaskDetailDialog.tsx` 与过渡期临时入口，迁移相关 Vitest 与 `electron-real-pause.test.js` / `electron-real-screenshot.test.js`。
  - **Verify**：`npm run check && npm run build && npm run test:ui && node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js && git diff --check`。
  - **Files**：`src/renderer/features/live/{ResultCard.tsx,PendingForms.tsx,ModelFailureRecovery.tsx,CommandDock.tsx,TaskHistory.tsx}`、`src/renderer/features/tasks/task-message-gate.ts`、`src/renderer/pages/{VisualWorkspacePage.tsx,UsagePage.tsx}`、`src/renderer/app/App.tsx`、`src/renderer/stores/shell.ts`、`src/renderer/styles/visual-workspace.css`、`test/ui/{result-card.test.tsx,task-lifecycle.test.tsx,app-shell.test.tsx,command-dock.test.tsx,interactions.test.tsx,browser-tree-rail.test.tsx,settings-regressions.test.tsx}`、`test/fixtures/pi-agent-faux.ts`、`test/{electron-real-pause.test.js,electron-real-screenshot.test.js}`；删除 `src/renderer/features/tasks/TaskDetailDialog.tsx`。
  - **验证记录（2026-11-24）**：完成 `PendingForms.tsx`、`ModelFailureRecovery.tsx` 与 `ResultCard.tsx`（含 `#result-card` / `#task-result` 确认成果展示、过程回复分离、横向折叠步骤胶囊与 `isNoisyStepEvent` 过滤内部噪音事件并保留 `#task-records-panel` 完整记录、确定性快捷追问芯片与 `composeNewTask` 新建态隐藏旧追问芯片以免改写上一任务草稿、复制/收起与胶囊「结果」重开、仅「从零新开任务」通过 `startNewTask({ clearTarget: true })` 清除已选标签而保留普通「新建任务」目标能力，及 `#task-records-panel`「完整工作记录 / 对话历史」双标签、打开即聚焦当前选中标签以支持立即 `Escape` 关闭并返回 `#dock-trajectory` / `#message`、按需静态 PNG 校验与 `shotGeneration` 跨任务隔离、进程退出、`导出最新 Agent 回复`），同步收口 `CommandDock.tsx`（胶囊「待处理 / 结果 / 轨迹 ▾」、`showCapsuleAction` 在结果浮卡展开时隐藏重复长摘要以免重叠、发送期间隐藏事务核对条以免误露出）、`visual-workspace.css`（修复 CSS Grid 隐式列横向撑破问题 `grid-template-columns: minmax(0, 1fr); min-width: 0;`、收紧胶囊宽度 `max-width: min(360px, 100%)`、对齐整数行高 `line-height: 19px` 与 `max-height: 133px`/`77px`，并补齐 `@media (max-height: 700px)` 矮视口紧凑规则）、`VisualWorkspacePage.tsx`（移除过渡期顶部入口、新增 `#task-read-error` / `#task-read-status` / `#task-read-retry`、A→B→A 切回强制重校验且忽略手动 `setQueryData`）、`TaskHistory.tsx`（归档读回校验、删除前读回 `GOALLEAD_404` 确认与草稿清理通知）、`UsagePage.tsx` / `App.tsx` / `shell.ts`（删除 `openTask`/`closeTask`/`taskId`/`taskOrigin`/`taskPane` 并为 `startNewTask` 支持 `clearTarget`）与 `task-message-gate.ts`（删除无用 `taskMessageGate`），并删除 `TaskDetailDialog.tsx`。`test/ui/result-card.test.tsx` 新增 6 项中含 3 项结果卡核心交互、1 项噪音过滤与 2 项独立新开清除目标/新建隐藏追问芯片/打开即聚焦 `Escape` 回归（并将原 `fireEvent.keyDown` 改为真实焦点 `user.keyboard('{Escape}')`）；`test/ui/task-lifecycle.test.tsx` 等价迁移 49 项（**因旧模态彻底拆除而显式移除的 5 项纯旧模态用例**：`exposes the complete long task title through a keyboard-operable disclosure`、`does not offer a title disclosure when the title is not truncated`、`keeps task actions collapsed when task detail refreshes`、`does not let completed management of one task close another open task`、`does not let a late intervention close another task intervention dialog`；并修复原 `submittedRequestId` 未声明引用）；同步迁移 `app-shell.test.tsx`、`command-dock.test.tsx`、`interactions.test.tsx`、`browser-tree-rail.test.tsx`、`settings-regressions.test.tsx`、`electron-real-pause.test.js`，并在 `electron-real-screenshot.test.js` + `pi-agent-faux.ts` 补齐五档真实 Electron 窗口尺寸（`1500×960` / `1024×720` / `600×800` / `390×844` / `390×610`）端到端几何与真实焦点 `Escape` 交互回归及 6 张实机截图视觉核验。**实测结果**：`git grep` 检查已删旧符号在 `src/` 与 `test/`（排除待 Task 8 收口的 `styles/` 与 `react-workspace-ui.mjs`）零残留；`npm run check`（`tsc --noEmit`）、`npm run build`、`npm run test:ui`（Vitest **10 个文件 / 157/157** 通过，即原 156 − 删除 5 + 新增 6 = 157）、`node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js`（**3/3** 通过，含五档真实 Electron 几何/真实焦点 `Escape` 检查与零控制台错误）及 `git diff --check` 全部退出 `0`；此前几何定型后的 6 张截图经独立视觉核验 **6/6 PASS**（本轮三项聚焦与入口修复未重采静态 PNG）。**未覆盖项**：Task 8 的旧 CSS 清理与五档尺寸 `react-workspace-ui.test.js` 视觉回归，以及人工界面交互验收；待用户确认后提交或进入 Task 8。

- [ ] **Task 8：样式收口与五档 Electron 视觉回归迁移**（Scope: L · CSS 以删除为主净减行数，测试夹具迁移行数超出默认阈值在此预先说明 · Depends on: Task 7）
  - **Acceptance**：删除 `prototype-alignment.css` / `base.css` 中全部无引用旧规则，令牌严格对齐 `DESIGN.md` frontmatter；迁移 `test/fixtures/react-workspace-ui.mjs`（1768 行 / 25 场景）与 `test/react-workspace-ui.test.js` 覆盖 v2 全部行为与五档尺寸（`1500×960`、`1024×720`、`600×800`、`390×844`、`390×610`），零横向溢出、零 console/CSP 报错，窄屏抽屉 `inert` / `aria-hidden` 与 Escape 栈正确。
  - **Verify**：`npm run check && npm run build && npm run verify:ui && git diff --check`。
  - **Files**：`src/renderer/styles/*.css`、`test/fixtures/react-workspace-ui.mjs`、`test/react-workspace-ui.test.js`。
  - **Files（补充）**：`src/renderer/features/live/{TaskHistory.tsx,LiveViewport.tsx}`、`test/ui/{result-card.test.tsx,live-viewport.test.tsx}`。
  - **验证记录（2026-11-24，实现/自动验证完成，等待用户确认）**：删除 `prototype-alignment.css`（3,356 行）并收口 `base.css` / `app.css` / `visual-workspace.css` 的旧规则、设计令牌与窄屏布局；迁移 `react-workspace-ui.mjs` 的 25 个 v2 主场景到五档尺寸并覆盖 `cross-breakpoint-resize`，使用真实位图与真实指针入口，修复跨断点等待及截图尺寸竞态。补充修复历史 Popover 关闭时异步焦点回退抢占 `#task-records-panel` 新焦点的问题（保留 Radix `preventDefault()`，仅在焦点丢失或仍在 Popover 内时回退 opener，并加入异步卸载回归）；完整五档首次运行暴露 `390×610 live-viewport-trajectory` 光标标签超出真实图像区域，根因是覆盖层铺满 stage 而未与 `object-fit: contain` 的图像矩形重合，且标签 margin 撑高光标盒，已将覆盖层定位到图像矩形、光标/波纹/折线改为图像局部坐标、标签改为绝对定位并受图像宽度约束；主代理自审又发现历史圆点仍使用舞台坐标，补充 `cx/cy` 与折线局部坐标断言后先复现 `cy` 期望 `112.5`、实际 `187.5` 的 RED，再最小修正为局部坐标并转 GREEN，未删减或放宽原断言。
  - **复审修复（2026-11-25）**：按用户指出的三项问题先复现再最小修复：① `390×610` 待办场景 dock stack 改为可收缩且 `min-height:0`，待办/结果区域独立滚动，严格断言命令栏与工具行底边均不超出视口，并保留发送按钮真实指针验证；② 轨迹点改用靠右 `(280,90)`，翻转标签补 `left:auto`，消除双向定位把文字压成 `20px` 的问题，断言 `right` 定位、文字、实际宽度与底边可见；③ 动态效果判断和测试统一读取设置页实际写入的 `always`，滚动/导航立即清除旧轨迹且保留系统 `matchMedia` 回退。完整复验另稳定复现 `390×844` 历史 Popover 重开时焦点留在触发器，鼠标打开路径补与快捷键一致的搜索框聚焦后该档 **26/26** 通过，未保留无法在 JSDOM 复现的猜测性测试。
  - **实测结果**：复审修复后重新执行完整 `npm run check && npm run build && npm run verify:ui && node --test --test-concurrency=1 test/electron-real-pause.test.js test/electron-real-screenshot.test.js && git diff --check`，整体退出 `0`；TypeScript 与构建通过，Vitest **10 个文件 / 158/158**，CSP **4/4**，五档真实 Electron 每档 **25 个主场景**加 `cross-breakpoint-resize` 共 **126 个场景**（Node 含父测试 **127/127**），真实暂停/截图链 **3/3**，`git diff --check` 通过。`work/react-workspace-ui/manifest.json` 为 `partial:false`、`screenshotCount:161`、五档齐全、`generatedAt:2026-11-24T16:14:58.641Z`，`review.status` 保持 `pending-review`。
  - **视觉自评与复核**：此前主代理已读取 **20 张**代表截图；复审修复后又实际读取最终生成的 `390×610 workspace`、`390×610 live-viewport-trajectory`、`390×610 pending-request`、`390×610 narrow-pending-card` 及 `1500×960 live-viewport-trajectory`，确认命令栏完整、待办区域滚动、右侧标签有可读文字且不再只剩内边距；极矮图像中标签按既有单行省略规则显示。主代理完成实际差异自审，未发现新增阻断项。**未覆盖项**：本轮未新增干净上下文独立代码/视觉审阅，未逐张人工查看全部 161 张截图，未获用户人工界面验收；Task 8 因此保持未勾选，不进入 Task 9。

- [ ] **Task 9：真实闭环与文档收口**（Scope: S · 文档为主 · Depends on: Task 8）
  - **Acceptance**：真实 Chrome + 真实模型复跑模块 2 两条闭环，全程可见实时画面、停流定格、光标轨迹、结果卡与人工滑块协同；同步 `README.md`、`PRODUCT.md`、`DESIGN.md`、`docs/architecture.md`、`docs/requirements.md` 与 `tasks/todo.md`。
  - **Verify**：人工实测 + 全量 `npm run check && npm run build && npm test && git diff --check`。
  - **真机实测与缺陷修复记录（2026-11-25，隔离目录 `work/task9-real`，保持日常用户数据隔离）**：
    - **模型说明**：`kimi-coding/kimi-for-coding` 触发 5 小时配额上限（`429 exceeded_current_quota_error`），隔离档案据此同步用户当前配置的 `openai/gpt-6-luna`（`thinkingLevel: low`）完成全部真实 Chrome + 真实模型闭环验证；`SettingsDialog.tsx` 另补齐已配置供应商「重新连接」入口及回归测试（`test/ui/settings-regressions.test.tsx`）。
    - **实测发现并修复的真实缺陷**：
      1. `src/browser-driver.ts`：新增单帧防漏补采同时，去除 `captureSettleFrame` 中的 `clip` 并加入 `settling` / `lastSettleAt` 防自激护栏，消除静态页面 8 fps 反馈自激循环；
      2. `src/cdp-relay.ts`：拆出流生命周期队列 `streamHandling` 与标准命令严格 FIFO 队列 `commandHandling`（且 `awaitPromise: true` 求值等待队尾后脱队并发执行），修复 `Runtime.enable` 抢跑 `Page.getFrameTree` 导致的 10 秒 `scrollIntoViewIfNeeded` 超时；另在 `Target.detachFromTarget` 断开 screencast 子会话后直接丢弃未附着 `Page.screencastFrame` / `Page.screencastVisibilityChanged` 迟到事件，避免回落主页面会话触发 Playwright 自动 `Page.screencastFrameAck`（`stopScreencast 后不得发送延迟中的 ack` 竞态），并补充单元测试（`test/cdp-relay.test.ts` 与 `test/browser-driver.test.ts`）；
      3. `src/renderer/features/live/TaskHistory.tsx`：修复任务切换关闭历史弹层后立即重开时，Radix `FocusScope` 延迟卸载 `onCloseAutoFocus` 误判新弹层焦点并将焦点拉回 `#toggle-task-history` 的竞态（并保护窄屏 `rAF` 焦点恢复与清理），补充回归测试（`test/ui/browser-tree-rail.test.tsx`）；
      4. `work/task9-live-acceptance.mjs`：移除 `puppeteer.launch` 遮挡降频抑制参数并修复超时/目标芯片选择/事件过滤与停流断言，确保隔离验收贴近真实 Chrome 行为。
    - **闭环 1（`existing` 已有百度标签，`node work/task9-live-acceptance.mjs existing`）**：任务 `74e106ac-e0c9-4481-bfbf-cbad372c4486` 正常 `succeeded`（5 步：`list_tabs`、`observe`、`fill e38 并提交` 坐标 `(403, 210)`、安全验证页 `observe`、人工确认后 `observe`）；收到 **3,678** 帧（中位间隔 `126 ms`，p95 `163 ms`），提交后首帧 `6,331 ms` / `observe` 首帧 `2,185 ms`；光标空间采样误差 `pctOfMinSide = 0.001%`（`0.0066 px`）；百度返回 `百度安全验证` 后正确发起 1 次 `request_user_input` 并等人工确认（未绕过滑块），最终 `finalLiveStatus: "frozen"`、定格帧可见、控制台/页面错误 `0`、退出后真实 Chrome **2/2** 原有标签完整保留。
    - **闭环 2（`new` 从零新开 `weather.com.cn`，`node work/task9-live-acceptance.mjs new`）**：在最终修复构建上完整复跑，任务 `a0a8f295-03e6-41a4-8354-ea15e4f42af4` 正常 `succeeded`（15 步，含暂停后触发 `我已核对页面与截图` 并恢复继续）；收到 **393** 帧（中位间隔 `127 ms`，p95 `370 ms`），提交后首帧 `13,126 ms` / 首动作 `9,000 ms`；5 次已渲染光标采样 `pctOfMinSide` 均在 `0.001%–0.002%`（`<= 0.011 px`，第 6 次采样命中轮询渲染间隙）；最终 `finalLiveStatus: "frozen"`、定格帧与 `ResultCard` 可见、控制台/页面错误 `0`、退出后真实 Chrome **8/8** 原有标签完整保留。
    - **独立只读视觉 QA 复核（子代理纯文本审阅截图，主代理不直接载图）**：闭环 2 六张关键截图（`01-first-live` 至 `06-records`）全部通过布局/状态/定格/结果卡/轨迹审阅；同时记录轻量视觉细节观察供后续打磨（未做阻断修复）：`ResultCard`/状态胶囊当前按纯文本显示 `**...**` 等 Markdown 符号、步骤胶囊偶尔出现 `点击 · 点击 ...` 动词重复、`fill(submit:true)` 导航后未额外触发 `navigate` 时旧动作徽章会短暂保留、窄窗 `800×600` 压缩下步骤胶囊末尾 `)` 存在轻微裁切。
    - **Task 9 验收反馈修复（2026-11-25，用户截图反馈「无法双击放大，启动后默认最大」）**：
      1. 根因：macOS `titleBarStyle: 'hiddenInset'` 隐藏原生标题栏后，Electron 的 `-webkit-app-region: drag` 拖拽区不会响应系统双击放大；显式 CSS `app-region` 在 macOS 上也不触发原生 zoom 行为。
      2. 修复：`src/electron/main.ts` 启动时 `appWindow.maximize()`；新增 IPC `window:maximize-toggle`（`contract.ts` / `ipc-channels.ts` / `preload.ts` / `ipc-actions.ts` 注册），`src/renderer/pages/VisualWorkspacePage.tsx` 两处 `visual-workspace__header` 加 `onDoubleClick` 调用 `api.toggleMaximize()`；`visual-workspace.css` 保持 `app-region: drag` 使 header 可拖拽，内部按钮/输入 `no-drag`。
      3. **P1 复审修正（审阅反馈）**：header 本体 `app-region: drag` 会吞掉 React `dblclick` 事件。改为 header 本体 `none`（不 drag），仅 `.visual-workspace__identity h1` 标题文字保留 `drag` 供拖拽；header 空白处双击通过 React `onDoubleClick` 正常触发 `api.toggleMaximize()`；真实 Electron 鼠标验证：双击空白处切换窗口、单击按钮不误触。
      4. **P2 复审修正**：`test/electron-ipc-channels.test.ts` 补 `expected` 中遗漏的 `toggleMaximize: 'window:maximize-toggle'` 条目，`deepEqual` 通过。
      5. 验证：`npm run check` 通过；`test/electron-profile.test.ts` 断言启动最大化与 `window:maximize-toggle` IPC 切换（MockWindow 补 `isMaximized`/`unmaximize`）；`test/electron-real-screenshot.test.js` 真实 Electron 断言 `isMaximized() === true` + `getNormalBounds().width === 1500` + header `webkitAppRegion` none / h1 drag + IPC 往返切换 + 真实鼠标双击 header 空白处切换 + 单击按钮不误触；全量 Vitest 159/160 通过，唯一失败 `test/ui/command-dock.test.tsx` 为既有 flaky（基线复现同样失败，与本次改动无关）。
    - **文档同步与待确认边界**：已同步 `README.md`、`PRODUCT.md`、`DESIGN.md`、`docs/architecture.md`、`docs/requirements.md` 与本任务台账；按最小微迭代与人工确认规则，`Task 8`、`Task 9` 与 `Checkpoint C` 暂保持未勾选 `[ ]`，待最终全量验证通过并由用户确认收口。

- [ ] **Checkpoint C（模块 3 完成验收）**：满足 `requirements.md` 第五节 Success Criteria 1–5，全量回归退出 `0`，用户确认后进入模块 4（`parallel-wall`）。
