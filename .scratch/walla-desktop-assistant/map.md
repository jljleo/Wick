# WALLA 广义桌面个人助手（L2）产品形态与架构规划地图

## Destination

> 状态：**已达成 Destination**（2026-11-29：01–08 全部调研、决策与无框小方盒/经典工作台原型验真已完成，冻结规格已同步写入 `DESIGN.md`、`PRODUCT.md`、`docs/requirements.md` 与 `tasks/todo.md`；本目录暂留作实施阶段参考归档）。

冻结 **WALLA**（原 `CodeLead` / `GoalLead` 为历史旧名）转型为 **L2 多能力受控桌面个人助手** 的产品定位、核心领域模型（含 [GLOSSARY.md](../../GLOSSARY.md)）、能力与安全边界、宿主窗口形态及经过轻量交互原型验真的新 UI 架构规格，收口回仓库既有核心文档，作为后续分模块实施的输入（本地图本身不包含业务代码实现）。

## Notes

- **品牌与产品气质**：正式品牌名为 **WALLA**（取意电影 *WALL-E* 的小弟弟：踏实、温暖、低调陪伴在桌边干活的个人助手，不标榜全知全能）；规划与新规格全面采用 `WALLA`，物理代码重命名留待实施阶段统一完成。
- **领域与定位**：面向通用知识/办公效率型个人用户（主）+ 轻度技术能力（辅）的 L2 受控桌面个人执行助手；以「桌面在场式伴侣（in-situ desktop companion）」作为第一入口与视觉灵魂（跨桌面/全屏不丢失、不抢焦点、低摩擦随叫随到），结合按需看屏感知、日常浏览器自动化（作为核心能力之一）、受控本地文件读写/命令执行与技能/MCP 扩展。
- **底座复用策略**：保留并复用现有已验证底层引擎（`Pi Agent`、`browser-bridge` + `playwright-driver`、多供应商 OAuth/API Key 认证与真实用量账本）；冻结原路线 B 上层 UI 演进（跳过原 `parallel-companion` 单浮窗扩展）。
- **不可动摇的安全与数据红线**：
  1. 所有 IPC 与外部输入在宿主边界经 Zod `.strict()` 严格校验；Renderer 不直接接触文件系统、Shell 或原始 CDP；
  2. 保护用户日常浏览器：绝不关闭用户浏览器进程或已有标签页；
  3. 保留独立 `data/pi/settings.json`、`data/pi/auth.json`、认证状态与历史用量账本；
  4. 严守严格 CSP 策略。
- **已解除的历史临时冻结**：允许在新架构规格中规划 SQLite v9+ schema 演进、按需评估必要运行时依赖、以及重新设计多能力工具体系。
- **写作与命名约束**：仓库内所有文件（地图、票据、调研、原型、核心文档）均使用中性产品描述，不写入任何特定第三方竞品名称。
- **本地 Tracker 与领域文档约定**：本规划地图遵循 [issue-tracker.md](../../docs/agents/issue-tracker.md)（`.scratch/walla-desktop-assistant/`）与 [domain.md](../../docs/agents/domain.md)（根目录 `GLOSSARY.md`）；达到 Destination 并同步收口回 `AGENTS.md` 规定的核心文档后，归档清理本 `.scratch/walla-desktop-assistant/` 目录。
- **后续每个会话应参考的 Skills**：`grilling`、`domain-modeling`（默认所有 `grilling` 票必读）；`research`（`research` 票）；`ui-quality` / `impeccable`（UI 原型与视觉相关票）。

## Decisions so far

- [调研 Electron macOS 在场伴侣窗口与按需看屏能力边界](./issues/01-electron-macos-companion-window.md): 确认 macOS 桌面在场伴侣需采用 `type: 'panel'` + `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` + `screen-saver` 置顶与 `showInactive()`（双窗下禁用 `app.hide()`，需将 `main.ts` 的单窗口 `trusted()` 扩展为双窗注册表），按需看屏走纯视频 `desktopCapturer.getSources`（无原生模块时不识 Z-order/最前窗口，采用光标所在屏直抓或显式选窗并输出兼容 `csp.mjs` 的 `data:image/png`）。
- [调研 Pi SDK 与现有引擎对多能力工具、扩展与并发的支撑边界](./issues/02-pi-sdk-and-repo-engine-capabilities.md): 确认本地依赖 `@earendil-works/pi-coding-agent@1.6.0` 原生具备内置文件/Shell 工具（可注入 `operations` 代理）、`DefaultResourceLoader`/MCP 扩展及 `ImageContent` 多模态输入能力；改造重点在于解除 `pi-session.ts` 全屏蔽白名单与 `Workbench.#hasExecuting()` 全局单任务锁、补齐截图回传模型通道、为 `BrowserBridgeServer` 增加按任务/标签页隔离，以及在严格保留 `data/pi/` 与无外键 `usage_records` 账本前提下解耦 `workspace-contract.ts` 固定 `Browser Agent` 快照并构建 SQLite v9+ 增量迁移。
- [定义桌面个人助手的核心领域模型与术语表](./issues/03-core-domain-model-and-glossary.md): 确立正式品牌名 **WALLA**（唯一执行主体，淘汰用户可见 `Browser Agent`）、单层 `Task` + 串行 `Run` 生命周期、统一 `Context` + `Folder Grant` 可写授权、一等实体 `Artifact` 与 `Intervention`（`Approval`/`Plan`/`Input`），以及 `Capability` / `Skill` / `Tool` 三层分工，详见 [GLOSSARY.md](../../GLOSSARY.md)。
- [选定桌面在场伴侣的宿主形态与窗口拓扑](./issues/06-desktop-companion-host-and-window-topology.md): 拍板「常驻极轻在场伴侣 Panel + 按需独立主工作窗」双窗协同拓扑（伴侣层仅处理在场微态、光标屏居中热键指令条、短回复与一步式 `Approval`；主窗承接并发 `Task`、长 `Artifact`、复杂 `Intervention` 与授权设置；日常静默在场、关主窗仅 `hide()`、保留常规 Dock 与托盘隐身开关，空指令条失焦收拢、非空/气泡失焦稳住），详见 [ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md)。
- [确定本地文件、受控命令与技能/MCP 扩展的能力与安全边界](./issues/05-local-capability-and-security-boundary.md): 确立「专属默认 `Artifact` 目录 + 两档 `Folder Grant` 白名单 + 单文件只读 `Context`」、禁用不可逆删除（废纸篓必审批）、`Command` 默认开启但按三档风险守门（普通变更可按 Task 放行，永无全局免批）以及内置/本地 `Skill` + 进阶懒加载 MCP 全链路统一收口 `Approval` 闸门，详见 [ADR-0002](../../docs/adr/0002-local-capability-sandbox-and-approval.md)。
- [设计多任务并发调度与温和人机审批提醒机制](./issues/07-concurrent-tasks-and-human-in-the-loop.md): 确立**产品层不设任务并发数量上限**（`waiting_intervention`/`paused` 不占槽，底层按 `(browserId, tabId)` 排他租约 + 独立 Chrome 工作窗 + `Folder Grant` 读共享/写互斥 + 空闲 worker LRU 休眠保护）、全局 FIFO `Intervention` 队列（伴侣角标逐条快办 + 工作台全景）以及全能力外部副作用统一 `needs_review` 门禁与单任务隔离中断。
- [确定按需看屏感知的触发机制、隐私边界与上下文生命周期](./issues/04-on-demand-screen-context-boundary.md): 确立默认显式一键附带（绝不静默截屏）、零原生模块两档捕获（一键光标所在屏 + 下拉显式选单窗）、与 `Browser Tab`/`Local Path` 共存互补、发送前缩略图可控与删任务即物理清理（可选内存阅后即焚）以及 macOS 屏幕录制权限按需懒触发降级。
- [制作新产品形态与核心工作流交互原型并验真](./issues/08-new-product-form-interactive-prototype.md): 拍板**无外框透明桌面 WALLA 小方盒伴侣**（光标眼神跟随、胸口太阳能条、拖拽投喂舱门）+ **经典双栏工作台与左侧分组设置页**（深色石墨微点阵与温润浅色双主题），详见可交互原型 [walla-concept-prototype.html](./prototype/walla-concept-prototype.html)。

## Not yet specified

- **SQLite v9+ 数据模型与平滑迁移方案**：在严格保留历史用量与用户配置前提下，如何从现有 v8 任务表演进到新领域模型（目录授权、产物、上下文附件、多任务并发态）（归 Phase 3 实施前细化）。
- **首次使用引导（Onboarding）与多能力渐进授权体验**：如何让新用户无压迫感地完成模型配置、浏览器扩展配对、macOS 屏幕权限与本地工作目录授权，而非启动即撞多道配置墙（归 Phase 2 实施前细化）。
- **品牌与工程标识物理重命名（`CodeLead` / `goallead` → `WALLA` / `walla`）**：归 Phase 4 统一落地，确保包名、IPC 桥接命名、环境变量、应用图标与打包产物改名同时兼容迁移既有本地配置与历史用量数据目录。

## Out of scope

- **L3 跨应用 GUI 键鼠操控（Computer Use）**：不模拟键鼠操作微信、飞书、Office 等任意第三方桌面软件界面。
- **语音优先交互**：本阶段不做按住说话（Push-to-Talk）、语音播报（TTS）及全时语音监听。
- **全屏透明覆盖层视觉指引**：本阶段不做在任意桌面应用上渲染全屏透明箭头/高亮圈的教学覆盖层。
- **长期个人记忆系统（Memory）与定时/触发式后台自动化（Schedules / Cron）**：留待新形态骨架定型后再另起规划。
- **原路线 B 模块 2（`parallel-companion`）与旧全屏实时画布/监看墙**：不再沿旧单悬浮窗路线扩展，也不回退旧直播大画布。
- **本地图内的业务代码实现与数据库实际迁移**：本地图只产出冻结规格与验真原型，不直接修改业务源码。
