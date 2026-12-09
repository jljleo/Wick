# WALLA Wave 3 初审发现

2026-12-09，独立 Codex worker 审阅 Standards 与 Spec 两轴。分支 feat/walla-wave3-home-browser，范围 main@0d484d6...dc3570d，共 8 个提交，87 个文件。依据项目 AGENTS、CODING_STANDARDS、GLOSSARY、DESIGN、架构、Wave 3 spec 和 01–07 票。未跟踪的 codex-review-spec.md 不属于该范围。

实际执行 git status --short --branch、git rev-parse main HEAD、git log --oneline main..HEAD、git diff --stat main...HEAD、git diff main...HEAD（统计和按路径核对）、git diff --check main...HEAD（通过），以及 rg、nl、sed 追踪相关调用。node --test test/web-fetch.test.ts 通过 15/15，node --test test/voice-coordinator.test.ts 通过 2/2，node scripts/check-ui-guardrails.mjs 通过。核对 /tmp/walla-wave3-smoke 有 64 张 PNG。

## 结论

**BLOCKERS，暂缓合并。P0 1 项，P1 12 项，P2 8 项，P3 0 项。** 同一缺陷在工单表只交叉引用一次。首要修复是将公网校验绑定到实际连接，并保证取消、失败与归属不确定时保留浏览器标签。

## Standards

| 编号 / 严重度 | 位置 | 问题、用户影响与修复 |
|---|---|---|
| 01 P0 | src/web/web-fetch-capability.ts:362 | 每跳检查所有解析结果，但生产 transport 第 267 行重新按主机名连接。实际连接地址未绑定到已验证集合，公开网页能力不能保证隔离内网。每跳只用本次已验证的地址建立连接，保留原始 Host/TLS 身份校验，补实际连接选择的离线契约测试。 |
| 02 P1 | src/core/workbench.ts:1052 | 成功候选分支无条件关闭标签，随后还有异步清理、取消检查及成功落库。任一步失败都可能留下 failed/cancelled Run 和已关闭的核对现场。只在持久终态确认后用最终策略清理一次；覆盖提交期间取消及落库失败。 |
| 03 P1 | src/browser/browser-peer.ts:183 | 第 290 行用同一 opener、新出现和时间窗口推断 click 生成的标签，随即登记为可关闭。用户恰在同一源页面打开的新标签也满足条件。区分“观察到关联标签”与“确认由本次操作创建”，归属不能确认时保留，并测试并发打开。 |
| 04 P1 | src/core/workbench.ts:1193 | 宿主解析 peerAction 后没有核验调度角色就允许 dispatch、continue、list；capability 分支也无 Home/Task 能力白名单。worker 的工具注册无法代替主进程授权。按宿主持有的角色、当前 runId 和取消状态统一授权，再执行动作，补反向测试。 |
| 05 P1 | src/core/workbench.ts:567 | 改派只向新 Run 发送文字。第 578 行复制图片 ID 到历史引用，无法让新任务读取原图片，基于截图的请求丢上下文。用宿主已授权、可复用的附件构造新 Run；阅后即焚内容失效时明确告知并保留原任务。 |
| 06 P1 | src/core/workbench.ts:565 | 合法 160 字原任务名追加“（改派）”超出任务标题上限，正在执行的旧 Run 已在 561 行取消。先生成并校验有界标题与可提交输入，再取消；测试上限标题和后续创建失败。 |
| 07 P1 | src/core/workbench.ts:1127 | 批量派发逐项建任务并立即启动，整批成功后才落 Home 引用。中途创建、调度或引用写入失败会留下未报告的任务，重试可重复执行。事务内准备任务、Run 和引用，提交后调度，逐项记录启动失败。 |
| 08 P1 | src/storage/workspace-view.ts:117 | 从时间轴最近 500 个事件筛 taskRefs（src/storage/agent-store.ts:274）。长期 Home 的旧派发卡会消失，重启也无法恢复。按持久化派发事件独立查询或分页，覆盖派发后又产生超过 500 个普通事件的场景。 |
| 09 P1 | src/core/workbench.ts:640 | 通用 deleteTask 接受 Home ID，未经领域检查就隔离文件并删除；archiveTask 同样可把 Home 归档，令后续 Home 发送返回 409。宿主在破坏性普通任务操作前拒绝 Home，保留合法的 Home 模型切换与停止，走 IPC 测试历史保留。 |
| 10 P1 | src/renderer/workbench/PermanentChatView.tsx:161 | Home 等待整轮结束期间文本框仍可编辑，成功回调直接清空，用户刚输入的下一条草稿消失。用提交快照/代际确认后再清空，测试慢响应期间输入新文本。 |
| 11 P1 | src/renderer/store/app-store.ts:365 | 完成对账只清作用域 submitted，未从 submittedByRun 移除记录。下一次刷新找不到 scope，仍写入 undefined 对应的状态键；等待详情期间也可清掉较新的提交。保存原作用域，按 runId 原子消费、只更新仍匹配的提交，测试同域连续提交及重复刷新。 |
| 12 P1 | src/electron/voice-coordinator.ts:112 | 从灵动岛附图语音发给 Home，提交回执固定使用 permanent，图片在 companion 草稿里无法正确对账，可能再次发送。沿用录音 origin.scope，携带本次提交的明确 runId；覆盖两窗口带图发送。 |
| 13 P1 | src/core/workbench.ts:541 | wait 只等待 scheduler.done（execution-scheduler.ts:93），失败/取消也会正常 resolve。宿主仍返回正常 Home 响应，语音随后取末条消息播报，可能把用户问题当成答复。用本次 runId 的终态和 assistant 回复路由；失败/取消走专门回执，测试无 assistant 消息的失败。 |
| 14 P2 | src/web/web-fetch-capability.ts:345 | DNS lookup 没有参与中止等待；计时器只触发 controller，挂起的解析仍可超过 15 秒并延迟取消。使每跳解析等待响应 signal，忽略迟到结果，测试 pending lookup 时的取消和超时。 |
| 15 P2 | src/storage/workspace-store.ts:88 | 新后台任务仍写 Browser Agent 及旧工具表，漏记实际提供的 web_fetch。为新写入使用 WALLA 和 TASK_AGENT_TOOL_IDS，保留旧行读取转换；增加对原始落库 JSON 的断言。 |
| 16 P2 | src/storage/workspace-view.ts:112 | Home 卡片取任务摘要时未传队列成员，已入队 Run 被投影为运行中。runtimeContext 的摘要也漏传，且从含归档的列表直接截前五项（workbench.ts:243）。共享真实队列投影，过滤过期候选，用后台占槽+两项派发验证卡片及模型输入。 |
| 17 P2 | src/renderer/workbench/HomeTaskRefCard.tsx:34 | compact 分支把运行和排队卡的全部任务控制隐藏；灵动岛使用该分支，无法在卡上取消排队任务。保留对应操作或提供可访问菜单，测试从灵动岛实际调用。 |
| 18 P2 | src/renderer/workbench/TaskDetail.tsx:59 | 配对提示只识别既有断连错误文字，抓取的 login_required/dynamic_spa_empty 不能触发；Home 也无对应入口。向两个视图传结构化升级原因和连接状态，一次性呈现设置动作；覆盖已连接时不提示。 |
| 19 P2 | scripts/ui-smoke.mjs:189 | queuedTask 是直接插库的空闲任务，288 行仅等待卡片出现。两个主题截图能在完全没有“排队中”卡片时通过。由 Workbench 填充队列，在主窗与灵动岛分别断言排队徽标、取消及继续卡的改派操作。 |
| 20 P2 | src/web/web-fetch-capability.ts:196 | 提取链接仅检查协议，带用户名密码的 href 仍会进入模型工具结果。链接输出复用无凭据 URL 规则并补断言，避免认证信息随结果外传。 |
| 21 P2 | src/renderer/workbench/HomeTaskRefCard.tsx:21 | deleted 映射为取消状态且仍可点击打开已删除的任务，会产生 404。渲染“已删除”并禁用跳转；用删除真实目标后的引用投影检查按钮状态。 |

## Spec

| 工单 | verdict | 已核对证据 | 缺口 |
|---|---|---|---|
| 01 只读抓取 | fail | 严格 action、手动逐跳检查、多记录校验、5 MiB 流读取及离线套件 15/15 | 01、14、20。注入的 lookup 和 fetch 分离，绿色套件无法证明生产连接的公网边界。 |
| 02 浏览器 | partial | manifest 新增 tabGroups，扩展后台创建/分组，宿主内部 closeTab，peer 登记及释放 | 02、03。孤立清理测试未覆盖真实终态顺序及用户同源开页。 |
| 03 角色与上下文 | partial | pi-session.ts:153、167、198 按角色选工具、静态提示和当轮投影；pi-session.test.ts:109、144 核对编排及落盘隔离 | 15；旧名可读，新写入仍使用旧身份。宿主授权另见 04。真实供应商缓存率未测。 |
| 04 Home 引擎 | fail | 独立通道、ensureHome 接管旧 ID、FIFO 和等待时 drain；chat-lifecycle.test.ts:132、163 有基本改派和排队用例；workspace.test.ts:290、2229 有普通删除隔离测试 | 02、04–09、13、16。已有用例不能证明带图改派、长历史恢复、批量部分失败和 Home 自身保护。 |
| 05 宿主 / 语音 | partial | HomeCoordinator、VoiceCoordinator、IPC manifest 及 Zod 入口已接入；语音协调器单测 2/2 | 12、13。electron-ipc.test.ts:2098 的改派接入替身可证明转发，不能证明 IPC 到真实 Workbench、数据库的完整改派。 |
| 06 前端 | partial | 两端复用引用卡，已移除手选网页控件；TaskSidebar 有 IME 守卫；独立 Home 发送入口已存在 | 10、11、16–18、21。手制 queued 卡片 props 不能验证后端投影。 |
| 07 护栏与核销 | partial | 护栏本轮通过；差异检查通过；CSP、package.json、store.ts 零差异，SCHEMA_VERSION=8，electron-builder.yml:30 为 identity: null；磁盘有双主题截图 | 19。票据记录了全量命令成功，部分行为仍不满足；“已完成”需待修复和验收后再核销。 |

## 未覆盖 / 风险

本轮遵守只写审阅文件的限制，未重跑会生成构建、打包、测试数据或截图的完整验证链。Ticket 07 表中的 check/build、全量 272/494、语音烟测和打包烟测属于实现者记录；无法据此断定某命令从未运行，也无法独立确认当时每条命令的输出。未逐张目检全尺寸截图，未连接真实 Chrome、登录墙站点或供应商。未改动真实用户工作区、Pi 配置或用量数据，数据隔离结论来自迁移/删除代码和已有测试的静态检查。未发现新增运行时依赖、CSP 放宽或 Renderer 直接访问 fs/CDP 的变更。

## 修复记录（2026-12-09）

- P0 01、P1 02–13、P2 14–17、19–21 已逐项修复；P2 18 的配对提示已扩展到任务错误、Run 错误与待办方案，Home 仍以 `web_fetch` 的 `request_user_input` 升级路径处理登录墙。
- 新增/更新回归：生产连接绑定地址与 Host、点击新标签不登记、Home 角色反向授权、Home 删除/归档拒绝、批量派发事务、改派有界标题与图片复用、任务引用独立查询、草稿代际、提交归属消费、语音来源作用域、DNS 取消、后端 queued 投影、删除引用禁用。
- 复验：`npm run check` ✅；`npm test` ✅ UI 272/272、Node/Electron 498/498；`npm run smoke:ui -- --preset all --theme both --size 960x640` ✅ 零 console/page error；`npm run smoke:voice` ✅ 14/14；`git diff main...HEAD -- src/electron/csp.mjs` 0 行；`SCHEMA_VERSION = 8`。修复尚未提交，工作区保留全部改动。

## 二审修复记录（2026-12-09）

二审 18 项（P0 1 / P1 8 / P2 9）逐项处理结果：

| 编号 | 状态 | 处理 |
|---|---|---|
| 1 P0 pinnedFetch | 已修 | 204/205/304 空响应体、101 明确拒绝、响应监听 try/catch、IP 字面量不传 SNI、按序回退已验证地址、链接过滤凭据；新增 204/304 与地址绑定测试。 |
| 2 等待态 FIFO | 已修 | 先写 waiting 再触发 `onWaiting`；新增“活跃任务等待时队首自动启动”集成测试。 |
| 3 workspace.busy | 已修 | `busy` 仅表示后台 Task 槽；Home 独立；灵动岛/工作台/QuickLook 不再被 Home 阻塞，Home 运行中仅禁用自身发送。 |
| 4 runs 顺序 | 已修 | 保持 newest-first 语义，所有 `runs.at(-1)` 调用改为 `runs[0]`；多轮 Home 图片归属回到本轮。 |
| 5 灵动岛 Home | 已修 | `homeTask = workspace.home ?? homeDetail.home`，模型选择走 `selectTaskModel`；Home 不再显示“正在追问任务”；删除死“网页”按钮。 |
| 6 retired 竞态 | 已修 | 移除 session 级 retired 缓存；成功终态先落库，再在 finally 统一清理；`closeCreatedTabs` 失败不改写成功终态。 |
| 7 批量派发 | 已修 | 事务内创建任务与引用，事务外逐项启动并回填真实状态/失败事件，避免模型重复派发。 |
| 8 改派 | 已修 | `dispatchId` 防重入锁；先校验图片与长度再取消原任务；经 `resolveArtifactPath` 复用持久图，阅后即焚明确 409 并保留原任务；标题有界。 |
| 9 图片对账 | 已修 | `submittedByRun` 保存 scope；优先 `workspace.home`；workspace 同步刷新已加载 Home 详情。 |
| 10 语音快捷键 | 已修 | 全局热键/取消入口统一 `prepareHotkeyCapture`/`clearPendingContext`，清空待发图片与来源窗口；新增回归测试。 |
| 11 链接凭据 | 已修 | 提取链接跳过 `username/password`。 |
| 12 runtimeContext | 已修 | Home 摘要含 `id | title | status | updatedAt`；Task 发送目标时注入当前 Chrome 前台标签。 |
| 13 peer 授权 | 已修 | Home/Task 能力白名单 + `runId` 匹配 + 取消检查；新增 Home 调浏览器反向测试。 |
| 14 删除徽标 | 已修 | `deleted` 独立“已删除”徽标、禁用打开；移除 compact 死 prop。 |
| 15 草稿代际 | 已修 | 代际 ref 控制清空，手动输入清空 operation，避免覆盖新草稿。 |
| 16 配对引导 | 已修 | TaskDetail 与 PermanentChatView 识别 `login_required`/`anti_bot`/`dynamic_spa_empty`/断连，且仅在无浏览器时展示。 |
| 17 smoke 真排队 | 部分 | smoke 已移除手选网页控件、断言 Home 双卡与改派按钮；`queued` 仍由 Workbench 内存态投影，重启后不可持久化，Store 种子无法构造真实排队，故排队徽标/取消由 `home-task-ref-card` 与 chat lifecycle 集成测试覆盖，未在截图中伪造。 |
| 18 providerInUse/文档 | 已修 | `providerInUse` 合并 Home；架构/票据/缺陷台账同步 `createdTabIds` 仅跟踪 `open_tab`；`test/electron-ipc.test.ts` 改派仍保留协调器替身以验证 IPC 转发，真实改派链路由 `chat-lifecycle`/`workspace` 集成测试覆盖。 |

复验（macOS 本机串行）：
- `npm run check` ✅
- `npm test` ✅ UI 274/274（16 文件），Node/Electron 504/504
- `npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave3-smoke2` ✅ 64 PNG，零 console/page error
- `npm run smoke:voice` ✅ 14/14
- `npm run package:dir && npm run package:smoke` ✅
- `git diff main...HEAD -- src/electron/csp.mjs` 0 行；`SCHEMA_VERSION = 8`
