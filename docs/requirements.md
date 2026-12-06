# WALLA 需求基线

> 本文件已清除旧版大画布与废弃路线冗余规格。产品标准词汇见 [GLOSSARY.md](../GLOSSARY.md)，转型期详细决策见 [规划地图](../.scratch/walla-desktop-assistant/map.md)。

## 一、当前代码已验证底座（保留生效）

1. **受控浏览器执行与隐私**：
   - 经本机回环 `BrowserBridgeServer`（4 位核对码应用内审批 + 每浏览器独立 `0o600` 凭证 `data/bridge.json`）连接用户日常 Chromium 浏览器；
   - 经 `CdpRelay` + `BrowserDriver` 向 Pi 会话提供 10 个固定原子浏览器工具（`list_tabs`、`open_tab`、`focus_tab`、`navigate`、`observe`、`click`、`fill`、`press`、`scroll`、`wait_for`），支持 `click` 衍生新标签追踪；
   - **永不关闭用户浏览器进程或任何已有标签页**；断连、停止、归档或退出仅 `detach` 调试会话并关闭本机服务。
2. **模型运行时、凭证与用量隔离**：
   - 多供应商 API Key / OAuth 认证与全局配置独立保存在 `data/pi/`（`settings.json`、`auth.json` 等）；
   - `usage_records` 采用无外键快照按 `session_id + entry_id` 去重保存，任务删除或数据库演进时完整保留历史用量；
   - 模型调用失败按认证、额度、网络与中止分类，支持人机协同（`submit_plan`、`request_user_input`）。
3. **宿主信任与安全底线**：
   - 所有 IPC 与扩展 WebSocket 消息在宿主边界用 Zod `.strict()` 校验；原始 CDP 严禁进入 Renderer 与 `utilityProcess`；
   - 严格保持 `src/electron/csp.mjs` nonce CSP（生产态 `connect-src 'none'`、仅放行 `img-src 'self' data:`）；截图读取校验归属、路径边界与 PNG 魔数。

## 二、WALLA L2 目标需求（规格已冻结，待分阶段实施）

- **唯一助手与标准领域模型**（[03-领域模型](../.scratch/walla-desktop-assistant/issues/03-core-domain-model-and-glossary.md)）：以单一 `WALLA` 替代旧 `Browser Agent`，构建 `Task` → 串行 `Run` → `Artifact` / `Intervention`（`Approval` / `Plan` / `Input`）及统一 `Context`（`Screen` / `Browser Tab` / `Local Path`）+ `Folder Grant`。
- **无框桌面小方盒 + 经典工作台**（[ADR-0001](./adr/0001-dual-window-companion-topology.md)、[08-交互原型](../.scratch/walla-desktop-assistant/issues/08-new-product-form-interactive-prototype.md)）：常驻透明无外框桌面 WALLA 伴侣 + 经典左栏工作台与 7 分组设置页（深色石墨与温润浅色双主题）。
- **本地能力沙箱与统一审批**（[ADR-0002](./adr/0002-local-capability-sandbox-and-approval.md)）：主进程 `CapabilityHub` 独占代理执行（Worker 保持 `noTools: 'builtin'`）、专属默认 `Artifact` 目录 + 拖入只读 `Local Path` + 显式 `Folder Grant`（已授权目录流畅读写、无文件数上限）、废纸篓唯一删除（逐次审批）、无默认短超时的三档受控 `Command`、内置/本地 `Skill`（`data/skills/` + 手动添加外部目录）与主进程 `@modelcontextprotocol/sdk` 共享懒加载 MCP 全链路统一收口 `Approval`（Phase 2 保持 SQLite v8 与独立 `0o600` JSON 配置）。
- **不限并发与温和协作**（[07-并发与待办](../.scratch/walla-desktop-assistant/issues/07-concurrent-tasks-and-human-in-the-loop.md)）：**产品层不设任务并发数量上限**（`waiting_intervention`/`paused` 不占槽）；底层维持 `(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、空闲 worker LRU 休眠、FIFO `Intervention` 队列及全能力外部副作用 `needs_review` 门禁。
- **轻量按需看屏与多模态感知**（[04-看屏感知](../.scratch/walla-desktop-assistant/issues/04-on-demand-screen-context-boundary.md)）：默认显式一键触发（绝不静默截屏，不做第二全局热键与自动带屏开关），支持光标屏或显式单窗抓取及任意数量图片粘贴/拖入（复用 Pi 自动缩图），提供非视觉模型发送前阻断与阅后即焚零落盘（临时图片在 `SessionManager.appendMessage()` 前过滤，仅存在当前 Run 的模型请求投影，不写入 `session.jsonl`）。

## 三、工程边界

- **Always**：宿主边界 Zod `.strict()` 校验；替换旧实现时同步删除死代码并实跑 `npm run check && npm run build && npm test`；保持文档诚实反映当前真实状态。
- **Ask first**：引入新的第三方运行时依赖（`@modelcontextprotocol/sdk` 已批准用于 Phase 2C 主进程共享连接池，其余新依赖仍需先问）；修改 `src/electron/csp.mjs`；执行 SQLite schema 迁移（v8 → v9+）；新增核心文档外的长期文件。
- **Never**：向 Renderer 暴露原始 CDP、文件系统或 Shell 能力；关闭用户日常浏览器或标签；覆盖或删除 `data/pi/` 或历史 `usage_records`；未经用户指示执行 `git commit` / `git push`。
