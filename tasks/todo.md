# Wick 当前任务与延后债务

## 实施路线（2026-12-17 确认）

**完整场景优先，渐进式改造。** 复用已有能力，先验证用户交办后能继续手头的事，回来能判断结果。M1 的依赖与进度见 [#3](https://github.com/jljleo/Wick/issues/3)。下表记录路线，正式规格、拆分和依赖按[工单约定](../docs/agents/issue-tracker.md)维护。产品边界见 [PRODUCT](../PRODUCT.md)，目标分工见[架构](../docs/architecture.md)，交互目标见 [DESIGN](../DESIGN.md)，技术依据见[独立验证记录](../docs/design/2026-12-17-wick-validation.md)。

| 里程碑 | 建设重点 | 完成时用户能做到什么 |
| --- | --- | --- |
| **M1 第一次完整交办** | 沿用现有语音、看屏、灵动岛与主会话，先接通 Codex | 在原应用交办、补充、查询、看简报，按需进入正确的原生会话。 |
| M2 看得懂、指得准 | 语音与指向、圈选、划线协同，Wick 独立指针 | 指着屏幕提问，看到 Wick 在同一处讲解，自己的鼠标不受干扰。 |
| M3 轻量桌面交互 | 灵动岛向下展开、动态简报、临时浮层、简化独立窗口 | 不遮挡菜单栏图标，能在原桌面展开、移动、固定和关闭资料，不必手动建任务。 |
| M4 多任务与连续性 | 内外部任务并行、历史检索、记忆与跨天续接 | 一边讨论一边交办多件事，回来能继续原任务，补充指令不会串线。 |
| M5 日常使用打磨 | 成本、性能、隐私、恢复与真实设备验收 | 日常使用中遇到断连、权限变化或重启，能看懂状态并安全继续。 |

### M1 的完整场景

用户在浏览器里说“让 Codex 修复这个登录问题”，随后继续与 Wick 讨论别的事。用户补充“不要修改接口”，Wick 反馈补充是否进入当前轮。回来问“修好了吗”，能听到已完成项、证据缺口和需要决定的事。说“打开那个会话”，即可前往对应的 Codex 会话。

一份合格的简报可以这样说（示例）：

> Codex 报告登录问题已修复，测试通过。我核对了这次提交的变更，没有发现接口改动。还没看到移动端的验证记录。要打开原会话看看吗？

如果只拿到 Codex 的回复，省去“我核对了”这句，明确告诉用户接口是否改动仍未核实。

| 顺序 | 范围 | 建议核验点，待写入正式规格 |
| --- | --- | --- |
| M1.1 | 连接、配置与权限 | 用户确认当轮现场共享说明后开启连接，排列开发工具顺位。未连接仍能使用内置能力。撤销访问后停止后续读取，外部权限单独核实。 |
| M1.2 | 外部会话发起、补充、跳转 | 验证 SQLite v11 轻量账本迁移，在隔离项目中创建会话，验证后台执行、当前轮追加、下一轮排队和原生跳转。查看不中断执行，无法跳转时说明情况并给出原会话线索。 |
| M1.3 | Main 交办与上下文交接 | 已接通顺位交办、首次目录确认、当轮看屏与附件直发、补充、查询和跳转。宿主集成测试覆盖重放和会话消歧，真实语音及原生端核对留在 M1.6。 |
| M1.4 | 后台观察、状态核对和恢复 | 验证并发、审批、拒绝、断连与重启。纯状态更新无需模型。回执不明不重发，停止观察不取消执行。 |
| M1.5 | 要求核对、结果简报与提醒 | 用原始要求和后续限制核对结果。故意留一项未验证条件，检查是否标出缺口。常规进度不打扰，重复完成事件只提醒一次。 |
| M1.6 | 真实场景验收 | 用真实语音和 Codex 走完整流程，核对原生端实际显示的会话、焦点、补充归属、证据与额外成本。对照直接读记录，看简报能否节省判断时间。 |

M1 聚焦 Wick 发起的单次外部委托。并发会话用于检验隔离，跨会话综合跟进留到 M4。无需等待完整圈选、新浮层或记忆改造。早期讨论中的[定量验证建议](../docs/design/2026-12-16-wick-positioning.md)保留为候选指标，正式门槛随规格确认。

### 延后范围与迁移注意事项

- 首版不同时接通 Claude Code、OpenCode 或用户安装的 Pi，暂缓跨 Agent 自动审查、复杂编排、默认接管外部会话和全量历史学习。
- 暂缓向量检索、独立简报中心、周期简报、连接器市场和复杂角色动画。外部应用事件与自定义连接器的接入技术在具体实施时再调研。现有能力继续保留。
- 交互迁移时处理[灵动岛](../src/renderer/companion/IslandDrawer.tsx)与[侧栏](../src/renderer/workbench/TaskSidebar.tsx)的手动新建入口，保留宿主建任务与旧会话续接。现有 [Workbench](../src/core/workbench.ts) 按[全部任务记录](../src/storage/workspace-store.ts)检查 100 项上限，归档也计入。自动建任务扩大使用前需明确历史保留策略，不能静默删记录。

## 当前基线（2026-12-19）

### M1.6 部分验收（#9，8dad85e）

- **自动化通过**　串行执行 check、build、npm test（UI 397、Node 973）及 960×640 深浅主题 Electron 全场景烟测（115 张截图，页面和控制台错误均为零）。本地证据见 `work/verify-evidence/m1-9-8dad85e/`。
- **真机分段验证**　隔离宿主使用脚本代替语音、前台采集和 Main 推理，传入 Chromium 测试页截图，真实登录的 Codex CLI 0.179.0 仅修改 login.css。点击登录由无响应变为成功，测试由失败变为通过。原生记录与账本确认补充进入当前轮。简报核实接口文件未改动，保留移动端缺口。直接执行 codex resume 已看到原话、补充和结果。另用真实 CLI 配合本地模拟模型验证独立 Chromium 窗口及输入框未失焦、停止跟进后原轮次完成。
- **退出与项目信任复验**　保留退出宿主后在途轮次继续执行的修复。此前真实账号验证见 `work/verify-evidence/m1-fix9/`。按后续产品决定，Codex 自主管理信任记录，Wick 不改写或回滚其配置。恢复共享连接后，用真实 CLI 0.179.0、独立 CODEX_HOME 与本地模拟模型验证两个项目并行执行，Codex 保留两条信任记录，宿主退出后两轮均完成，同库重启未重发。见 `work/verify-evidence/m1-native/real-cli.log`。
- **人工待验**　真实麦克风、看屏、Main 并行问答与焦点连续性，点击打开原会话自动唤起系统终端，Wick 真实推理用量和阅读耗时对照。外部原生主轮约 28 秒、131369 tokens（含缓存输入 119785，不含独立追问），约 35 秒得到简报。未据此核销 #9。

### 既有能力与边界

- 主会话已有「工作简报」，可进入内置任务的待办和未读交付。审批、结果提醒和一次性守约可用。空闲整理只维护个人认知，外部只读轮询有独立开关。
- **会话一致性专项**　当前工作区已有逐项交办回执与重放、按目标轮次核对证据、双窗统一待办身份的实现和隔离验证记录。覆盖内置执行路径。见[运行契约](../docs/architecture.md)和[持久化字段](../docs/data-dictionary.md)。本地证据位于 `work/verify-evidence/session-20261218/verification.md`，未随仓库分发。
- **与 M1 的关系**　可以沿用交办回执、证据归属及待办匹配的判断规则。内置调度接收无法证明外部执行已经开始，内置审批也不能代表外部授权。外部交办的分段实测和待验范围见上。
- **看屏边界**　当前自动看屏可能回退整屏。交接前需明确适用范围与授权，不能默认把 Wick 获得的画面传给外部 Agent。

权限引导、跨平台适配、多架构分发和通用定时任务暂未排期。旧阶段验收见 Git 历史，历史全界面烟测留在 `work/verify-evidence/workspace-review-20261215/`。

- **仍待人工真机抽查清单**：
  1. 真实供应商多模态视觉、桌面操控 `AXUIElement` 容错、长对话 `Compaction` / 503 重试与 OAuth 重连「测试连接」；
  2. 真实供应商下的 Dreamer 质量与 Token 占比、真实合盖/锁屏/电池空闲窗口、3–5 天日常“二次少解释”体感校准；
  3. 阶段 B 真机本地工作流：拖入非图片文件/目录到灵动岛与工作台并透传后台 `Task`、`Folder Grant` 授权/首改备份/一键恢复/`fs_trash` 废纸篓与访达定位、真实 macOS Seatbelt 受控命令与真实本地/远端 `MCP Server` 联调；
  4. 物理麦克风与音频设备切换、macOS 麦克风/语音识别/屏幕录制/辅助功能 TCC 弹窗与拒绝回退、真实下载 `SenseVoice`/`Kokoro` 听感与 SHA-256 核对；
  5. MacBook 物理刘海贴合、外接屏插拔迁移、点击穿透、`Finder` 拖近唤醒、原生全屏 Space 顶边、真实 `Alt+Space`/右 `Option` 快捷键冲突态；
  6. 日常 Chrome 扩展配对/冷却联调、`Wick` 标签组观感与登录墙站点 `web_fetch` 联调；正式签名与 macOS 公证分发（当前仅验证 `identity: null` 免签名 `package:dir`）。

## 延后工程债务池（按触发时机认领核销）

- **形式验证同步**　[认知整理](../.agents/skills/cognition-dreamer/SKILL.md)和[主动提醒](../.agents/skills/proactivity-lifecycle/SKILL.md)的覆盖代码在各自同步提交后均有变化。下次以模型检查作为验收依据前，先核对覆盖路径和原子步骤，必要时更新模型并复跑。旧提交的结果不代表当前实现已验证。

- **`[S01-8]`**（`src/pi/{pi-agent,pi-auth}.ts`）：单供应商刷新仍强拉 OpenAI OAuth、`probePiModel` 丢 `error.cause`、`pi-auth` 漏 Anthropic/`EADDRINUSE` 映射 — **触发**：Pi 供应商认证/探测改动时。
- **`[S02-7 / S06-15]`**（`src/core/process.ts`、`src/screen/`）：Windows/非 POSIX 下的 `recoverAgentProcess` 进程探测与 `ScreenCapability` 路径归一化 — **触发**：跨平台支持启动时。
- **`[S05-8]`**（`src/electron/{host-app,ipc-actions}.ts`）：`#syncVoiceHotkey()` 冲突高频重试注册、保存伴侣快捷键阻塞等待 2s Helper 权限探针 — **触发**：热键/设置交互打磨时。
- **`[S09-6]`**（`src/renderer/settings/ModelUsageSection.tsx`）：拆分设置页为供应商目录/默认模型/用量三块，补齐 `testProviderConnection`/`loadUsage` 并发竞态与快捷日期预设禁用 — **触发**：设置页重构或用量账本改版时。
- **`[S09-10]`**（`src/renderer/components/{SafeMarkdown,ai-elements/message}.tsx`、`src/renderer/settings/BrowserSection.tsx`）：`navigator.clipboard?.writeText` 守卫与定时器清理、空消息复制按钮禁用 — **触发**：Markdown/消息组件打磨时。
- **`[S09-13]`**（`src/renderer/components/{ui/*,ai-elements/prompt-input.tsx}`）：复查剩余未用导出、`Alert` 圆角与 `--danger-border` 一致性、`Progress` ARIA 钳位 — **触发**：UI 原语清理专项时。
- **`[S10-11]`**（`scripts/run-headless-tests.mjs`）：`test/` 子目录新增非 UI 测试时仍依赖非递归扫描 — **触发**：新增测试子目录或 CI 工具链扩展时。
- **`[S10-12]`**（`scripts/build-macos-helper.mjs`、`electron-builder.yml`）：`universal` `wick-helper` 与多架构 `sherpa-onnx-*` 打包 — **触发**：正式跨架构分发前。
- **`[S11-stage-c]`**（`test/stage-b-concurrency.tear.ts`、`scripts/ui-smoke.mjs`）：`smoke:ui` 的只读 MCP 信号源夹具仍只含未信任 Server，新增/编辑绑定的成功保存路径由 `test/ui/cognition-panel.test.tsx` 覆盖 — **触发**：补一条已信任只读 MCP 烟测夹具时。
