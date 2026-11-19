# CodeLead 当前接手（2026-11-20）

> 当前入口（2026-11-20，R30-F2 审阅修复）：用户授权一名子代理在 `main` 修复上一轮确认的五项发现。基线为 `main@4140714` 加未提交差异，保留 `.scratch/`。Parfit 完成 SQLite 迁移、历代绑定和建页归属修复，主代理完成 CDP 核对、差异复核和最终验证。实现、状态和命令见 [todo](todo.md#chg-20261114-browser-supervision-plan日常浏览器中的监督与介入方案)、[数据字典](../docs/data-dictionary.md#数据库位置与版本)及 [validation](../docs/validation.md#2026-11-18-r30-f2-接入目标与观察探针有限机制探针完成真实关口未通过)。本轮使用协议替身和临时 SQLite，真实 Chrome 资源未重新核对，真实任务库和认证未打开。先前真实阴性为 `inconclusive/missing_evidence`，阳性未运行。下一入口是对手动准备的独立测试 Chrome 完成正、负校准，F-A/V01 保持待验收。

> 当前入口（2026-11-17，R30-F1 基础验收已完成）：用户以“继续下一步/继续”授权首个基础切片及必要源码、聚焦测试和事实文档同步；HEAD 仍 `main@10e5ff7`，既有未提交文档与 `.scratch/` 全部保留。实际改动为 `src/browser-contract.ts`、`src/browser-execution-store.ts`、`src/store.ts`、两个对应测试及正式状态/契约文档：schema v9 新增六表，覆盖严格七动作、执行/绑定/目标/动作归属、唯一 Task 预算账户、单片有限许可与保守结算；未装配 Pi/worker，未实现 F3/F6 后续能力。最终聚焦 **29/29**、`npm run check`、旧存储兼容 **12/12** 通过；关键到期及独立 CAS 门禁变异先失败后精确恢复。三轮独立审阅发现均已以真实临时 SQLite 回归修复；第三轮补齐错误所有者在事务启动失败时不得误撤权，并为三个撤权测试固定单调时钟，第四轮 ponytail 复审未确认生产缺陷，首次预占版本测试缺口已补齐并分别验证两项门禁变异失败、精确恢复；未做第五轮复审。完整命令、快照 SHA、并发/配额中断和未覆盖见 [validation](../docs/validation.md#2026-11-17-r30-f1-基础切片已完成)，实现结构见[数据字典](../docs/data-dictionary.md#req-030-基础存储映射)。本轮未连接 Chrome/模型、未启动应用、未读取或迁移真实任务库/认证、未安装、删除用户数据、提交或推送；六关口 62 组不因此改变。下一步不自动进入 F2；获新指令后按 plan 推进，F2 真实机制探针仍须独立测试 Chrome 与相应运行授权。

> 前轮入口（2026-11-17，REQ-030 实施拆解已完成）：本轮依据用户“go on”仅继续第 0 步计划，不实施/运行/连接/迁移/清理/提交/推送。HEAD `main@10e5ff7`，保留全部既有正式文档、bugs、todo/handoff、`.scratch/` 和其他未提交修改。现已在[首版计划尾部追加 REQ-030 实施段](plan.md#req-030-实施拆解2026-11-17仅计划)，首版历史全部保留，旧“开发假数据/删除开发库”只限原阶段，不构成当前数据授权。新计划含依赖图、22 个 Medium 任务和 10 个检查点；第一片 F1～F9 聚焦 Chrome 接入与安全停止，以 V01 八组 + V03 十组共 18 组及全部必测变体为真实关口，后续依次是从零闭环、已有页交付、完整人工恢复。全部实施项在 [todo](todo.md#chg-20261114-browser-supervision-plan日常浏览器中的监督与介入方案) 保持未勾。已定点核对 `browser_exec`、worker cancel/close、CLI/daemon/launcher、resident 和 Workbench：当前仍是任意 Python/abort/进程退出路径，不能当作 StopReceipt confirmed。本轮只编辑 plan/todo/handoff，未改源码/测试/配置/依赖，未运行测试、构建、应用、模型或 Chrome，实际 schema 仍 v8，62 组仍全 not_run。下一入口是用户审阅并明确授权实施范围；F2 真实探针、F9 真实 V01/V03、后续真实模型及 H5 删除测试仍分别需要运行授权。无本轮运行资源、真实认证/任务库读取或数据变更。

> 计划审阅证据（2026-11-17）：一名干净上下文只读代理首审提出四项计划缺口：F3 正向派发缺少真实最小预算许可、Z4 证据产生到安全清理之间存在删除窗口、继续/追加缺 Electron IPC、F1 迁移漏外部历史文件与副作用门。主代理逐项修订；同一代理定点复核确认四项均已收口，顺延依赖一致，仅发现 F8 的旧 H1/H2 引用，现已改为 H1/H4。主代理另核对 `test/electron-ipc-channels.test.ts` 的固定 27 channel 断言，将原 H2 拆成 H2 宿主 IPC/catalog 与 H3 Renderer 窄 API，后续顺延为 H4 人工 UI、H5 清理、H6 最终验证，并增加 IPC 检查点；同一代理再次定点复核，确认拆分、编号、依赖及 todo/handoff 一致，无影响当前计划的旧引用。审阅代理未编辑或运行；这些证据只证明静态计划审阅，不是实现、测试、技术运行或人工验收通过。

> 前轮入口（2026-11-17）：接续 `CHG-20261114-browser-supervision-plan`，最新用户要求梳理正式规格与状态原型方案；仅文档与原型规划授权，不实施、不运行或连接浏览器。HEAD `main@10e5ff7`；接手已有 `docs/bugs.md`、todo/handoff 与未跟踪 `.scratch/`，全部保留。本轮新增[正式化与状态原型方案](../.scratch/browser-agent-supervision/formalization-and-prototype.md)，更新[交付入口](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#正式规格与状态原型入口--2026-11-17)及 todo/handoff；方案列正式归属/旧条款替代、多维宿主状态与资格、SP-01～16 和四条演练路径。当前审阅、定点复核和文档检查的实际状态及证据由 [todo](todo.md#chg-20261114-browser-supervision-plan日常浏览器中的监督与介入方案)拥有。没有同步正式基线、分配新 REQ、制作可操作原型或运行六关口，不能把目标方案写为已实现。未修改认证/源码/测试/配置/依赖，未创建运行资源、读取真实任务库、删除资源、安装、提交或推送。下一步按方案映射同步正式目标要求，先定稿交接 Run 映射和文件登记/清理等文档契约，再准备明确合成的状态原型；工程参数与支持事实仍须受控证据。当前不自动实施挂点/探针、迁移或清理，也不启动原型/应用/Chrome/模型。历史段中的未决取舍/旧下一步以当前入口、todo 和已确认决定为准。

> 最新受控动作与停止契约（2026-11-14）：用户要求继续细化接口和停止机制，仅文档授权。已在[执行草案](../.scratch/browser-agent-supervision/specs/task-execution.md#受控动作接口细化)集中定义七类模型动作、宿主身份绑定、原子去重、最终派发边界、独立结果维度与结构化错误；[停止契约](../.scratch/browser-agent-supervision/specs/task-execution.md#停止接口与优先级)定义 stop/status、撤权及全部自动输入收敛证据、未确认阻塞、迟到回执和受限核对。新增 TE-13～20，并更新 V-03 引用及 todo。应用 api-and-interface-design；一名只读源码核对代理提供当前限制，一名独立只读契约审阅未提出需修改问题，不含运行证明。HEAD `10e5ff7`，接手已有 bugs/todo/handoff 与 `.scratch/`；本轮仅改执行草案、交付条目及 todo/handoff，源码/测试/依赖无 diff。下一步细化适配器能力/收敛回执与动作账本的正式持久化契约和限值，之后依 V-01/V-03 准备受控验证；不自动运行或接入浏览器。本轮无运行资源、安装、提交、推送或用户数据改动，文档检查见 todo/本轮交付。

> 最新产品取舍确认与验证方案（2026-11-14）：用户在剩余决策逐项推荐之后回复“都按建议，继续梳理方案”，四项方向现已确认，来源见[已确认取舍](../.scratch/browser-agent-supervision/issues/03-agent-execution.md#已确认取舍--2026-11-14)，替代上一轮仅列推荐未批准的状态。已同步四份草案、地图及[六关口技术验证方案](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#受控技术验证方案--2026-11-14)，仍为文档规划。一个只读 workflow 代理核对现有预算/停止/资源源码，发现等待后恢复完整计时、SDK轮数重置与删任务不清理外部文件的差距，均未修复；主代理链接/锚点与格式检查通过，详情见 todo。HEAD `10e5ff7`，沿用已有 bugs/todo/handoff 与 `.scratch/`；本轮只改上述规划文档和状态入口，源码/测试/依赖无 diff，无运行资源，未连接浏览器、安装、提交或推送。下一步按 V-01 接入与 V-03 权限/停止优先准备可审阅的工具/资源契约，之后逐关验证；当前不自动实施或运行原型，不将独立测试配置等同于日常登录态已兼容。

> 最新人工交接与恢复草案（2026-11-14）：用户要求“按建议继续梳理人工交接与恢复方案”，已新增 [human-resume 草案](../.scratch/browser-agent-supervision/specs/human-resume.md)，并补齐能力表与交接条目入口。草案包含停止确认→人工处理→明确继续→核对并重新观察、状态/操作矩阵、未知结果独立门禁、去重/取消竞态、断连/关页/重启恢复及 HR-01～12；撤销交接意图不自动恢复。一次只读 workflow 审阅未提出具体契约问题，范围为该稿、前置草案及设计/交互规范，不含源码或运行检查。主代理检查 10 个规划文件链接/锚点无失效，diff 格式通过，源码/测试/依赖无 diff。HEAD 仍 `10e5ff7`；接手已有 bugs/todo/handoff 与 `.scratch/`，本次仅新增交接稿及更新相关索引、todo/handoff。四项能力均已有待审阅草案，下一步集中收敛 Python 权限/强制停止路径、持久化与 Run 映射、预算/帧参数及截图隐私保留，并准备正式交互原型与受控技术验证范围；未决项不视为批准。未运行应用/模型/测试、连接浏览器、新建浏览器资源、安装依赖、提交或推送。

> 最新执行与监督草案（2026-11-14）：用户要求继续梳理并在执行审阅完成时补充“go on”，已新增 [task-execution 草案](../.scratch/browser-agent-supervision/specs/task-execution.md)与[task-supervision 草案](../.scratch/browser-agent-supervision/specs/task-supervision.md)。执行含两入口循环、派发门禁、停止/未知结果分离、数据兼容和 TE-01～12；监督沿 DESIGN 基线补充状态矩阵、内容线框、只读实时帧、关键截图及 TS-01～10，已读 UI quality、UI/前端/交互规范，未做最终视觉/原型。两稿各一轮只读 workflow 契约审阅未报告可确认问题；9 个规划文件链接/锚点及 diff 格式检查通过，源码/测试/依赖无 diff。权限收紧、预算/帧参数与截图隐私/保留仍未决定。HEAD `10e5ff7`，接手已有 bugs/todo/handoff 与 `.scratch/`；仅新增两稿并更新相关条目及状态文档。下一步展开人工交接/恢复草案，收敛上述取舍及可操作状态原型后再转正式规格；未运行应用/模型/测试、连接 Chrome、安装依赖或创建浏览器进程，未提交、推送。

> 最新接入草案（2026-11-14）：用户再次调用 using-agent-skills 并要求继续，按已展示职责展开 [chrome-access 待审阅草案](../.scratch/browser-agent-supervision/specs/chrome-access.md)，未把“继续”当作 Python 收权或实施批准。包含连接/目标代次、建页未知结果与取消竞态、安全释放及 CA-01～08 验收；实际命令按 package.json 和现有测试路径核对。HEAD 仍 `10e5ff7`，已有 bugs/todo/handoff 与 `.scratch/`；本次新增上述本地草案并更新交付条目、todo/handoff。下一步审阅接入草案，并在权限取舍明确后展开 task-execution；本次未连接 Chrome、运行应用/模型/测试、新建浏览器资源或安装依赖，未提交、推送。现行正式规格仍描述既有实现，草案没有将新能力写为已实现。

> 最新技能衔接（2026-11-14）：用户调用 using-agent-skills 并要求继续，已加载 spec-driven-development，准备[Phase 0 能力表](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#proposed-capability-map--2026-11-14)：chrome-access、task-execution、task-supervision、human-resume。沿已有交付排序，仅新增职责/依赖表，不把未决 Python 收权当批准。一次只读能力核对已补齐基础停止和证据采集归属；下一步先审阅此具体能力表及执行权限取舍，再展开正式模块规格。HEAD 仍 `10e5ff7`，接手已有 bugs/todo/handoff 修改及 `.scratch/`；本次仅更新交付决策条目、todo 与本文件。未改源码、运行测试/应用/浏览器或新建浏览器进程，未安装、提交、推送。

> 最新执行机制梳理（2026-11-14）：用户要求按建议继续规划。仍为 `main@10e5ff7`，接手已有 bugs/todo/handoff 修改及 `.scratch/`；本次仅改工具/恢复决策、交付证据决策、地图和 todo/handoff。入口见[工具与恢复草案](../.scratch/browser-agent-supervision/issues/03-agent-execution.md#proposed-contract--2026-11-14)：新增身份代次、断连重绑定、停止未确认、未知结果核对、重试与截图触发建议。一次只读 workflow 沿 worker/CLI/launcher 核对：杀 CLI 不证明浏览器停止；完整 Python 可绕过宿主页面约束。下一步由用户决定是否收紧日常 Chrome 模式执行权限，再收敛重试预算、截图隐私/保留与完整监督状态。此次未决取舍没有被写为已批准；未关闭额外决策。文档格式检查与链接检查见本轮交付；未运行应用/模型/测试或连接浏览器，无新增浏览器资源，未安装、提交或推送。

> 最新范围补充（2026-11-14）：用户要求沿当前方向继续规划，先支持 Chrome，且支持应用内从零建任务。两入口及完整决定见[范围条目 Comments](../.scratch/browser-agent-supervision/issues/05-multi-browser-scope.md#comments)，执行建议另标 Proposed；不重复询问已确认内容。HEAD 为 `main@10e5ff7`；接手已有 `docs/bugs.md`、`tasks/handoff.md`、`tasks/todo.md` 修改与 `.scratch/`，本次仅更新地图、范围条目、todo 与本接手记录。主代理沿 wayfinder 整理，一名只读机制代理核对现有工具/launcher；下一步收敛 Python 权限与页面控制约束、断连重绑定、重试预算及截图证据规则，再同步正式规格。未运行应用/模型/测试、未连接真实 Chrome、未安装依赖、未提交或推送；不弹窗、后台画面及动作停止仍待受控原型验证，无本次创建的浏览器资源。

> 最新规划接续（2026-11-14）：用户已确认继续 wayfinder 方案：日常浏览器及登录态、应用内只读实时画面、真实浏览器人工介入、任务启动不弹出或激活窗口、保留关键截图；工具保留 Python/harness 并可结合结构化动作，交付排序交由主代理。范围为规划，不是实施或连接真实浏览器授权。当前 `main@10e5ff7`，接手时已有 `docs/bugs.md`、本文件未提交修改；本轮新增 `.scratch/browser-agent-supervision/` 本地决策地图与四个子条目，并追加 todo 规划入口。详见 [方案工作](todo.md#chg-20261114-browser-supervision-plan日常浏览器中的监督与介入方案)。地图采用 local-markdown tracker 的 `.scratch/`，此前声称放入 `work/wayfinding/` 尚未实际创建；OpenSwarm 调研不入地图。连接前提/可操作页面已由用户“都按建议”确认并关闭对应决策；人工交接/页面保留的同轮答复已写入条目 Comments，不重复询问。用户另提出 Agent 驱动的多浏览器集成控制面愿景，新增本地决策“多浏览器控制面的愿景与本轮交付边界”，尚未确认扩大本轮范围。下一步先明确长期定位与首片边界，再讨论 Python 与强制后台约束及收敛交付证据。已完成上一轮只读资源所有权核对：当前 launcher 启动并 kill 自有浏览器，外接模式不能直接复用这套关闭。未连接用户浏览器、未运行模型/应用/测试、未安装依赖、未提交或推送；当前不弹窗/不激活、后台取帧均未实测。方案尚未定稿，现行规格的隔离 Profile 等定义仍是既有实现，不能冒充本轮目标能力。

> 最新接续（2026-11-14）：用户反馈真实 Agent 无法工作且完整记录看不出原因。本轮范围为现场取证和轨迹调查；基线仍为 `main@42c374c` 加既有 8 个未提交路径。本轮只追加 `docs/bugs.md` 与本接手记录，源码/配置/任务库未修改、未提交、未推送。主代理以只读 SQLite 与登记的 Pi JSONL 核对 14:06–14:17 两次真实 Run：10 次 browser_exec（5 failed、3 completed 仅模块探测、2 cancelled），具体缺库/API/SSL 错误保存在 JSONL 而未进入工作记录；5 分钟执行配置与两轮中止时刻吻合。三路只读源码调查完成（轨迹持久化、浏览器超时、界面呈现），未运行应用/模型/测试；UI 路已读 UI quality 与项目设计/交互规范。缺陷及证据摘要见 [BUG-0172](../docs/bugs.md#bug-0172)、[BUG-0173](../docs/bugs.md#bug-0173)。原任务、日志、认证和浏览器资源保持原状，本轮未创建额外运行进程。下一入口：补齐 harness 使用说明与可展开的有界执行详情，以本地合成页验证；最终 BrowserSession 挂起内部位置仍待复现，不据现有日志断言美团反爬。此前门禁结果不代表本轮真实失败已修复。

> 本轮接续（2026-11-14）：设置页“新任务默认模型”Portal 修复已关闭 [BUG-0171](../docs/bugs.md#bug-0171)；同日供应商页顶部操作区与分组标题底色清理、顶部操作图标缩小已完成。当前为 `main@42c374c` 加设置选择器、供应商页样式、真实 Electron 回归和文档修改；`npm run check`、Vitest **146/146**、真实 Electron **127/127**、**195** 张截图与 `git diff --check` 通过，未提交、未推送。证据见 [供应商页背景清理](../docs/validation.md#2026-11-14-供应商页背景清理) 与 [模型菜单 Portal 修复](../docs/validation.md#2026-11-14-设置页模型菜单-portal-修复)。

> 本轮接续：用户要求复审当前 diff 后提交。三路干净上下文复审未发现新增可提交阻塞项；有证据的 BUG-0169（窄屏导航切页回焦）与 BUG-0170（生产 CSP `connect-src` 引号）已按 RED→GREEN 修复，完整门禁通过，准备创建本地提交、不推送。证据见 [提交前复审与两处收口](../docs/validation.md#2026-11-14-提交前独立复审与两处收口)。

> 本轮接续：用户要求修复 [BUG-0132](../docs/bugs.md#bug-0132)。当前为 `main@23d297a` 加最小工具说明修复、回归和文档修改；真实模型已按约定登记截图并能在卡片与完整记录打开，缺陷已关闭。执行入口为 [CHG-20261112-live-acceptance](todo.md#chg-20261112-live-acceptance真实模型主链运行检查)，证据见 [修复与真实复验](../docs/validation.md#2026-11-12-bug-0132-修复与真实复验)。

> 同日追加：用户指出共享按钮默认边框和侧栏筛选宽度问题，已登记并关闭 [BUG-0133](../docs/bugs.md#bug-0133)。真实 Electron 契约与 `npm run verify:ui` 已落地，执行入口见 [CHG-20261112-ui-verification-gate](todo.md#chg-20261112-ui-verification-gateui-视觉契约与测试流程)。

> 本页只写当前工作区、授权、资源和下一步。稳定要求见 [REQ-029](../docs/requirements.md#req-029)，当前状态见 [todo](todo.md)，详细证据见 [validation](../docs/validation.md)，旧交接见 [历史档案](handoff-history-2026-11-09.md)。

## 当前方向

- 产品定位：**可监督的 Browser Agent 工作台**。
- 主路线：`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档/取消归档/删除`。
- 每个 Task 固定创建一个内置 Browser Agent Session；Task 没有项目、目录、Agent 模板或用户选择 Agent。
- Browser Agent 工具固定为 `browser_exec`、`submit_plan`、`request_user_input`、`load_skill`；没有 repository、shell 专用工具、直接文件 API 或自动委派。`browser_exec` 本身仍拥有完整 Python 的当前 OS 用户权限。
- 保留 `Task → Session → Run`、Task Space 单卡容器和按 Session 定向消息路径，为未来扩展保留身份基础；首版不实现多 Agent。
- 活动任务可以归档：先取消执行与待办、等待进程停止，成功后才写 `archivedAt`。
- 首版不实现项目/分组、Agent 管理、Manager、领域 Agent、委派、多 Agent 并发、Computer Use、实时浏览器预览或人工接管。

## 授权与数据

- 用户已批准 [首版规格](../docs/browser-task-first-spec.md)、[实施计划](plan.md) 和 [ADR-0008](../docs/adr/0008-supervised-browser-workbench.md)。
- 首版原阶段的开发假数据说明不构成当前删库授权。REQ-030 目标迁移须保留当前任务、历史证据与独立配置；本轮不迁移、重建或清理真实数据。schema v8 不接受旧项目/模板库并保留原文件。
- 必须保留 `data/pi/settings.json`、`data/pi/auth.json`、模型、Thinking、供应商和认证状态。
- 不提交、不推送，除非用户另行明确授权。

## 工作区与实现

- 当前 HEAD 为 `main@4140714`。工作区保留首版以来的正式文档、`.scratch/`、bugs、todo/handoff 等未提交修改；F1 的 v9 基础记录与 F2 的 Chrome 接入/观察代码均在同一未提交工作区。未改配置、依赖或生成物。不要执行 `git reset`、`git clean` 或丢弃现有改动。
- 原 v8 七表 `workspace_tasks`、`task_participants`、`agents`、`agent_messages`、`agent_turns`、`agent_events`、`usage_records` 保留。F1 源码注册 v9 新基础记录，实际映射见[数据字典](../docs/data-dictionary.md#req-030-基础存储映射)；没有 `projects`、`agent_definitions`、`project_id`、旧 Manager/委派表。
- 当前真实能力：零项目建任务、固定 Browser Agent、消息/人工问答/方案、暂停/取消/介入、截图、用量、重命名、活动任务停止后归档、取消归档和删除。
- Browser 工作目录由 `AgentOpen.cwd` 指向 `data/browser-tasks/<sessionId>`；不再从旧 `agents/<id>/browser` 路径推导。
- 旧 React/Electron fixture 已替换为当前任务场景；现为 25 个常规场景 × 5 档窗口、同一窗口跨断点场景和顶层清单断言，覆盖启动模型锁、创建冲突、窄屏待办详情、长对话滚动、覆盖层 Escape 栈、内联/详情读取恢复与完成后介入核对。

## 正式文档

- [PRODUCT](../PRODUCT.md)、[DESIGN](../DESIGN.md)、[README](../README.md) 已收敛到 Browser Agent 首版。
- [requirements](../docs/requirements.md) 新增 REQ-029，并将项目/模板/Manager/委派/旧迁移标记为历史；REQ-023/027/028 明确为未来。
- [architecture](../docs/architecture.md)、[任务工作区规格](../docs/group-workspace-spec.md)、[数据字典](../docs/data-dictionary.md)、[Pi Browser 规格](../docs/pi-browser-runtime-spec.md) 已按 v8 与固定单 Agent 更新。
- `.impeccable/design.json` 已同步当前设计并通过 JSON 解析；正式文档链接以 [validation](../docs/validation.md) 的最近复核记录为准。

## 当前验证快照

- 最新（2026-11-14，设置模型菜单与供应商页背景精修）：真实 Electron UI **127/127**、**195** 张截图，`partial=false`；`npm run check`、Vitest **146/146**、正式构建与 `git diff --check` 通过。运行指纹见 [供应商页背景清理](../docs/validation.md#2026-11-14-供应商页背景清理)。
- 上一完整门禁（本轮 UI 精修前）：`npm test` 退出 0，Vitest **146/146**、Node/Electron/Chromium **304/304**（含真实 Electron UI **127/127**，25 个常规场景 × 五档窗口 1500×960、1024×720、600×800、390×844、390×610，另含同一 `BrowserWindow` 的 1024×720 → 390×610 → 1024×720 → 390×610 往返跨断点场景）；正式入口固定 `--test-concurrency=1`，避免 Electron/Chromium 与 GUI 焦点资源竞争。
- [BUG-0134](../docs/bugs.md#bug-0134) 的启动刷新/驻留进程锁、[BUG-0135](../docs/bugs.md#bug-0135) 读取失败条、[BUG-0136](../docs/bugs.md#bug-0136) 窄屏待办详情、[BUG-0137](../docs/bugs.md#bug-0137) 覆盖层隔离、[BUG-0138](../docs/bugs.md#bug-0138) 长对话跟随、[BUG-0139](../docs/bugs.md#bug-0139) 创建中菜单、[BUG-0140](../docs/bugs.md#bug-0140) 关闭后残留模态语义、[BUG-0141](../docs/bugs.md#bug-0141) 弹窗回焦隐藏侧栏及 551–830px 错误回退、[BUG-0143](../docs/bugs.md#bug-0143) 窄屏“重试”竖排、[BUG-0146](../docs/bugs.md#bug-0146) 跨断点缩窗回焦均已闭环；[BUG-0147](../docs/bugs.md#bug-0147) 的模型失败分类与真实认证恢复、[BUG-0160](../docs/bugs.md#bug-0160) 的发送核对单飞、[BUG-0161](../docs/bugs.md#bug-0161) 的截断历史核对死锁也已闭环；[T-017/T-018](../docs/standards/testing.md#t-017-ui-状态矩阵) 与 [I-010](../docs/standards/interaction.md#i-010-导航和浮层) 已同步。
- [BUG-0169](../docs/bugs.md#bug-0169) 与 [BUG-0170](../docs/bugs.md#bug-0170) 已关闭：窄屏导航的品牌入口和“用量”先关闭抽屉再切页并回到可见触发按钮；生产 CSP 的 `connect-src` 补全闭合引号并有精确指令断言。聚焦回归 Vitest **2/2**、CSP/配置 **13/13**。
- [BUG-0162](../docs/bugs.md#bug-0162)、[BUG-0163](../docs/bugs.md#bug-0163)、[BUG-0164](../docs/bugs.md#bug-0164) 已关闭：核对门禁按 `failed`/`cancelled`/`interrupted` 终态判断且兼容 `failure=null`；内联“查看工作记录”直接进入证据页；暂停后待核对时介入表单在核对前禁用。成功 Run、无浏览器事件、浏览器 `unavailable` 不阻塞。`test/workspace.test.ts` **29/29**，`task-lifecycle` **52/52**，`electron-ipc` 覆盖暂停/取消核对前后，真实 Electron 五档同场景覆盖内联入口；[T-017/T-018](../docs/standards/testing.md#t-017-ui-状态矩阵) 与 [I-002/I-010](../docs/standards/interaction.md#i-002-提交与未知结果) 已同步。
- [BUG-0165](../docs/bugs.md#bug-0165)、[BUG-0166](../docs/bugs.md#bug-0166)、[BUG-0167](../docs/bugs.md#bug-0167) 已关闭：取消瞬间仍保留浏览器完成事件与截图；待办、方案和持久化介入重试在待核对时统一禁用；内联证据页关闭后回到实际“查看工作记录”按钮。`test/workspace.test.ts` **30/30**、`task-lifecycle` **54/54**。
- [BUG-0142](../docs/bugs.md#bug-0142) 已关闭：窄屏任务导航保持遮罩式模态抽屉，打开时补充 `role="dialog"`/`aria-modal`，隔离并恢复 `.topbar`/`.shell` 背景。
- [BUG-0144](../docs/bugs.md#bug-0144) 已关闭：读取时间绑定任务身份，新任务首次失败不再显示上一任务时间。
- [BUG-0145](../docs/bugs.md#bug-0145) 已关闭：任务搜索按原生组合态忽略 Escape；Vitest 与真实 Electron 均回归。
- [BUG-0148](../docs/bugs.md#bug-0148) 已关闭：长标题披露改为按实际溢出测量，短标题不渲染空控件；390×610、390×844、600×800 真实 Electron 覆盖折叠/展开且不挤压正文与操作区。
- [BUG-0149](../docs/bugs.md#bug-0149) 已关闭：窄屏导航排除 `body`/`documentElement` opener，三档窄屏从 `body` 打开后 Escape 回到 `#toggle-task-nav`。
- [BUG-0150](../docs/bugs.md#bug-0150) 已关闭：空任务抽屉先关闭再打开新建任务；Vitest 390/600px 与真实 Electron 三档窄屏回归，600px 同时修复中宽窗口回焦。
- [BUG-0155](../docs/bugs.md#bug-0155) 已关闭：最新成果只取成功 Run 的 `result`，测试让 Run 结果与最后过程消息取不同值。
- [BUG-0156](../docs/bugs.md#bug-0156) 已关闭：自由输入待办不再把问题原文重复成 placeholder。
- [BUG-0157](../docs/bugs.md#bug-0157) 与 [BUG-0158](../docs/bugs.md#bug-0158) 已关闭：后台刷新期间刷新和供应商操作统一禁用，共享文本按钮使用明确禁用色；新增目标态截图和真实 Electron 计算样式断言。
- 真实 Electron fixture 现在生成 `work/react-workspace-ui/manifest.json`，`partial=false`，记录 HEAD、差异/工作区 SHA-256、请求窗口集合、**185** 张截图的窗口/场景/逻辑尺寸/实际像素尺寸/图片 SHA-256、生产 `dist/renderer` 构建 SHA-256 与策略 SHA-256；本次 `worktreeSha256=e03730a77342cd0185be59c7ceff924fd18372895d7df0c64a27be366b409ba6`、`sourceTestSha256=13c00487e6f3acd17d732954a915166aa780c15a7b19179c27be15ace7ba69bd`、`build.sha256=25e402663a514f1e05d2076c670ab92e1ae71911edb7de5bbf55b974e80cf507`、`policySha256=d86afd4e1d1849ecd00379c5b77f947352ded43095200cd1ad341786e8372348`。场景内所有 `capture()` 均归入结果，测试断言结果截图集合与 manifest 完全相等并从磁盘读取 PNG IHDR 和字节哈希，审阅状态保持 `pending-review`。fixture 与生产入口共同导入 `src/electron/csp.mjs`；每窗口先证明内联脚本和无哈希 `<style>` 都被阻断且收到 `securitypolicyviolation`，再清空探针错误运行场景，cleanup 后 `console`/renderer 错误均进入门槛。
- 真实模型 `openai-codex/gpt-6.1-sol`、thinking `low`：成功任务 `e7058214-1e24-40b3-a914-df610e1a8060`；启动后立即创建 3/3 成功；真实待办任务 `53f7c11f-dab3-4c2d-9b9f-b4f31f59ecfc` 在 390×610 确认后 pending 归零。证据在 `work/real-model-20261112/`，无凭证打印。
- 真实失效凭证任务 `5ffcc2f0-2709-4a22-8a3c-c89438f5a88b` 已验证认证失败分类、原始详情、载入不发送与重新认证前的空闲进程退出；1500×960 和 390×610 失败卡、390×610 供应商页均由主代理实际复核。[BUG-0147](../docs/bugs.md#bug-0147) 证据见 `work/real-model-20261112/1500x960-real-model-failure-detail.png`、`390x610-real-model-failure-detail.png`、`390x610-real-model-reauth.png`。
- 真实 `kimi-coding/kimi-for-coding` 在隔离 Electron 中只操作本地合成网页，截图按约定登记并可在卡片和完整记录打开；主代理已查看 `work/acceptance-20261112/bug-0132-fixed-screenshot.png`，测试任务已删除。
- 当前 diff 已由 Arendt（安全/宿主/CSP）、Russell（UI/交互）、Darwin（契约/测试真实性）三路干净上下文复审，未发现新增可提交阻塞项；BUG-0169/0170 为本轮有证据修复。基线既有的 Browser Python 高权限、删除任务文件清理、非 `UserError` 原始错误透传仍开放，不把局部复审写成整体通过。
- 两路更早的干净上下文复审绑定旧 `sourceTestSha256=1ff5da5c…`，其指出的取消竞态、恢复表单门禁、证据页回焦和正式 nonce 链已在后续处理；不能把旧结论直接当作当前指纹的通过，但当前三路复审已覆盖当前 diff。
- [BUG-0153](../docs/bugs.md#bug-0153) 已关闭：每次启动使用 UUID nonce，主进程、正式 preload、renderer、Radix/滚动锁与 Select 共用；正式 Electron 已验证 nonce 样式生效和动态滚动锁，无 console 错误。Windows/Linux 经典滚动条、缩放比例与嵌套模态仍未实机验证，nonce 机制本身已移除固定文本哈希依赖。
- 暂停/介入真实模型专项、暂停/取消后产生待核对浏览器结果、活动生命周期、真实额度/网络/主动中止分类、VoiceOver、Windows、发布签名/公证及用户人工验收仍未覆盖。

## 下一步

1. R30-F1 已完成基础验收；R30-F2 已完成代码、协议替身和有限机制探针，停在 Checkpoint F-A。下一入口是用户手动准备并聚焦独立测试 Chrome，完成正/负观察校准；探针不得自动激活 Chrome。
2. 第一片余下工作优先完成 R30-F2～F9 的接入与安全停止。F9 的 V01 八组 + V03 十组真实关口前，继续确认观察权限、本地合成页、资源所有权和恢复边界；任一门禁不通过就停止扩大。
3. 第一片经用户审阅后，才依次进入从零闭环、已有页交付和完整人工恢复；真实模型、V06 删除测试分别另核授权。
4. 首版及后续历史条目的真实模型专项、VoiceOver、Windows/Linux 和用户人工验收仍由原 todo 条目拥有，不因 R30-F1 完成而自动执行或视为通过。

人工验收目前为**待用户确认**。当前正式规格同步不授权提交或推送；历史隔离 Electron 已停止，证据截图在 `work/acceptance-20261112/` 与 `work/react-workspace-ui/`。
