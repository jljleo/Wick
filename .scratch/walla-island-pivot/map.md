# WALLA 灵动岛形态、主动操控与语音改版规划地图

## Destination

> 状态：**已达成 Destination**（01–03 技术调研、04–08 核心决策与 09 双形态原型均已解决签收，冻结规格及 7 波次路线图已同步回核心文档；当前 `src/` 业务代码仍运行 v1 基线，尚未进入实施波次）。

冻结 **WALLA** 下一阶段大改版的产品形态、领域模型（[GLOSSARY.md](../../GLOSSARY.md)）、修订后的架构决策（替代/修订 [ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md)，保留 [ADR-0002](../../docs/adr/0002-local-capability-sandbox-and-approval.md) 本地文件与命令安全基线，新增 [ADR-0003](../../docs/adr/0003-auto-context-and-desktop-control-boundary.md)）、同步更新的核心文档（[PRODUCT.md](../../PRODUCT.md)、[DESIGN.md](../../DESIGN.md)、[docs/requirements.md](../../docs/requirements.md)、[tasks/todo.md](../../tasks/todo.md)）及可交互原型——涵盖**顶部灵动岛/刘海形态、零摩擦自动看屏与桌面操控、开源零付费语音接入、遗留浏览器能力重审、Agent 主动拆分任务**；本规划地图内不直接修改业务代码，原 Phase 2B 实施按 7 波次路线重排推进。

## Notes

- **开源与语音零强制成本**：WALLA 定位为开源项目，语音能力（STT 与可选 TTS）必须做到开箱可用且零强制付费 API（优先评估 macOS 原生离线语音与开源本地模型，支持按需下载与镜像回退；复用已配置多模态 LLM 供应商的音频能力仅作可选增强，绝不强制）。
- **macOS 优先的顶部灵动岛 + 按需主工作台**：顶部灵动岛（刘海屏融合刘海、无刘海/外接屏顶部居中贴边悬浮）彻底取代现有无框桌面小方盒；保留按需打开的主工作台窗口承接长产物、任务总览与设置。
- **放开纯 JS 零原生限制**：允许为刘海几何/窗口层级、辅助功能与桌面操控、低延迟音频与本地 STT 评估轻量 macOS 原生辅助能力（如随包打包的小型 Swift helper 或成熟原生依赖），但所有高权限执行必须集中于宿主边界并可干净打包。
- **不可动摇的安全与隐私红线**：
  1. **显式触发才感知，绝不后台静默监控**：仅在用户唤起灵动岛、按下语音键或主动发起任务时自动附带屏幕/窗口上下文（设置页提供总开关与敏感应用屏蔽清单；截屏静默完成不打扰灵动岛视觉）；
  2. **任何桌面操控必须可瞬间物理接管与急停**：执行桌面操作时灵动岛常驻显眼急停按钮 + 全局一键急停热键（并支持用户移动鼠标/按键即暂停让权）；
  3. **高风险外部副作用必经统一 `Approval`**：发送消息/邮件、付款提交、废纸篓删除、修改系统敏感设置等均须人工审批；
  4. **既有宿主红线不变**：IPC 与外部输入经 Zod `.strict()` 校验；Renderer 严禁接触文件系统/Shell/原始 CDP；严守 `src/electron/csp.mjs`；完整保留 `data/pi/` 与 `usage_records`；浏览器能力在未移除前严禁关闭用户浏览器进程或已有标签页。
- **遗留浏览器能力零沉没成本重审**：允许最终拍板为重塑定位深度整合、降级为可选插件或彻底剥离替换。
- **领域模型转向**：从「用户手动创建 `Task`」转向「统一自然入口 + Agent 自主判断直答、续接现有 `Task` 或自动拆分为 1~N 个后台 `Task`」。
- **协作与引用规范**：遵循 [issue-tracker.md](../../docs/agents/issue-tracker.md) 与 [domain.md](../../docs/agents/domain.md)；不执行 `git commit`/`git push`；仓库文档保持中性描述，不写入特定第三方竞品名称；正文引用票据一律使用带链接的标题。
- **每张票参考 Skills**：`research`（01–03）；`grilling` + `domain-modeling`（04–08）；`prototype` + `ui-quality` / `impeccable`（09）。

## Decisions so far

- [调研 Electron 与 macOS 顶部刘海灵动岛窗口技术边界](./issues/01-research-macos-notch-island-window.md): Electron 可借 `frame: false` + `enableLargerThanScreen: true` + `'status'` 层级突破 macOS 顶栏限制，但精确刘海几何、`setIgnoreMouseEvents` 穿透下的 Finder 拖拽唤醒及真非激活态焦点控制仍需轻量 Swift/AppKit 原生能力补齐，且变形动画须采用固定透明画布 GPU 过渡而非 `setBounds` 缩放。
- [调研 macOS 自动感知与桌面操控技术路线](./issues/02-macos-auto-context-and-desktop-control.md): 采用「`NSWorkspace`/`AXUIElement` 零录屏优先感知 + `ScreenCaptureKit` 无闪烁过滤抓屏 + L2.5 语义优先/L3 像素兜底 + Swift Helper stdio 隔离代理与按需 `.defaultTap` 物理接管 + 接入 `CapabilityHub` 与 `InterventionCoordinator` 统一审批」的 macOS 桌面感知与操控技术路线。
- [调研开源零成本桌面语音接入方案（STT、TTS 与音频采集）](./issues/03-zero-cost-opensource-voice-stack.md): 采用「macOS 原生 API 零下载兜底 + Electron `utilityProcess` 按需下载 `sherpa-onnx`（`Silero VAD` + `SenseVoice-small int8` STT + `Kokoro v1.1-zh` / `Matcha` TTS）」的三层渐进方案，可在保持 `.dmg` 精简与严格 CSP（`connect-src 'none'`）的同时实现全离线零成本中英混说语音交互。
- [战略重审：遗留浏览器能力的去留与重新定位](./issues/04-rethink-legacy-browser-capability.md): 保留已解耦的 `BrowserCapability` 与扩展但彻底去前台化为「可选后台/已登录网页加速器」（独立彩色标签组隔离、仅清理自建临时标签、绝不动用户原有标签），并将「零配置公开网页只读抓取」解耦为基础能力，按「只读抓取 > 已连接 Chrome 扩展后台执行 > 前台桌面操控」自动路由。
- [重构领域模型：统一入口与 Agent 主动拆分任务机制](./issues/05-redesign-domain-model-and-agent-task-splitting.md): 确立顶层 `Home`（中文「WALLA · 专属对话」）与单层扁平后台 `Task` 分层（简单问答直答、实质独立目标先拆先跑并自动续接近期任务，模糊/高风险才先 `Plan`），增设「前台桌面互斥锁」与灵动岛单卡 FIFO 非抢焦待办队列，工作台 `Home` 置顶并保留低调「+」兜底，已同步修订 [GLOSSARY.md](../../GLOSSARY.md)。
- [拍板自动感知与桌面操控边界（L2.5 与 L3 护栏）](./issues/06-decide-auto-screen-and-desktop-control-boundary.md): 确立「唤起自动分层感知 + `ScreenCaptureKit` 当前窗口阅后即焚（灵动岛不弹看屏提醒，空间留给任务动态）」、「L2.5 语义优先 + L3 像素兜底 + 剪贴板暂存还原中文输入」、「极简两档审批（常规操作直行，仅拦发送/付款/删除/系统安全）」与「灵动岛急停 + 操控期组合热键 + `.defaultTap` 动鼠标瞬间让权」三道保险及敏感窗口纵深屏蔽，收口新增 `ADR-0003`。
- [拍板语音交互工作流与开源零成本引擎策略](./issues/07-decide-voice-workflow-and-opensource-engine.md): 确立「macOS 原生零下载兜底 + 应用内一键下载 `SenseVoice` STT / 可选 `Kokoro` TTS（带国内镜像、禁用逆向接口、绝不强制付费 API）」三层方案、「长按对讲机 + 短按免手按」一键两用、聆听态极简 `×` 随时取消/`↑` 提前发送与底部呼吸光晕、默认说完直发（保留先核对开关）、「以声回声」短句克制播报及原始录音纯内存不落盘。
- [设计顶部灵动岛形态、交互状态机与双窗协同拓扑](./issues/08-design-dynamic-island-topology-and-state-machine.md): 拍板原创「石墨黑 + 太阳能琥珀」顶部灵动岛（刘海屏静息隐形融合、无刘海/外接屏顶边细胶囊、多屏跟随、托盘投屏隐身），确立 7 种活态场景、8 级状态优先级、三组热键与非抢焦纪律、主窗聚焦不再隐藏，并锁定「固定透明 Electron GPU 变形画布 + 共用轻量 Swift Helper」宿主路线，收口修订 [ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md)。
- [制作顶部灵动岛与语音自动任务流交互原型并验真](./issues/09-prototype-dynamic-island-and-auto-task-flow.md): 完成离线可交互状态机原型（`walla-island-prototype.html`）与双页高保真 Figma 设计稿（7 种灵动岛活态、刘海贴合 `[对话 | 任务 N]` 顶部抽屉与暗/浅双主题主工作台）并通过用户视觉验真，冻结规格及 7 波次路线图已同步回写核心文档、ADR 与 [tasks/todo.md](../../tasks/todo.md)。

## Not yet specified

- 多系统权限（屏幕录制 + 麦克风 + 辅助功能）叠加下的首次使用渐进式引导（Onboarding）与降级体验；
- 物理品牌重命名（`CodeLead` / `goallead` → `WALLA` / `walla`）的合并窗口与旧用户数据目录迁移策略。

## Out of scope

- 全时后台开麦唤醒词监听（常驻离线唤醒词）；
- 后台静默持续录屏或无触发的主动屏幕监控；
- 本地图内的业务代码实现与数据库实际迁移（仅产出冻结决策、文档更新与轻量交互原型）。
