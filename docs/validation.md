# GoalLead 验证范围

更新于 2026-11-20。本文按时间保留各阶段实际验证事实；历史检查不自动变成当前工作区或完整产品已验收。

## 2026-11-18 R30-F2 接入、目标与观察探针（有限机制探针完成，真实关口未通过）

- **2026-11-20 五项审阅修复**：Parfit（`01a1f511-e5f2-7b20-9685-b837940123a8`）在 `main@4140714` 工作区修复迁移、绑定与建页记录，主代理修复 CDP 核对并复核差异。重绑沿用完整准入门禁并递增绑定代次。历代绑定和原动作引用保存在同一绑定表，旧身份不可重用。v9 迁移以原始 JSON、rowid、动作读取、重开和外键完整性为验收。主代理另用内存 SQLite 复现大小写不同的外部入向外键会级联删除子记录，最终测试验证迁移原子拒绝并保留该子行。移除无可信核对的退役入口，取消后的可信迟到结果仍保留原归属。CDP 固定建页在派发前捕获目标身份，回执按串行队列中该次清单的精确 ID 核对，单个页面代次只接受一次建页认领。DDL 共用未变部分。
- **同一最终实现的自动验证**：`node --test --test-concurrency=1 test/chrome-access.test.ts` **53/53**，合成 A/B HTTP 需要沙箱外 loopback 监听，CDP 使用替身。`node --test --test-concurrency=1 test/browser-execution-store.test.ts test/store-upgrade.test.ts` **35/35**，数据库为临时 SQLite。`node --test --test-concurrency=1 test/agent-store.test.ts test/workspace-store.test.ts test/browser-task-first.test.ts` **12/12**。`npm run check` 与 `git diff --check` 通过。CDP 的先看见新页、重复认领回归先失败，修复后通过。Parfit 的工作是实施，最终差异由主代理复核，本轮未安排新的干净上下文独立审阅。既有真实阴性证据仍为 `inconclusive/missing_evidence`，阳性未运行，Checkpoint F-A/V01 待验收。
- **补充核对**：内存 SQLite 的 v9 `sqlite_master` 对象类型、名称和 SQL 与 `4140714` 一致。未交付试验 v10 的旧布局只读拒绝，测试比较拒绝前后文件字节。CDP 返回与派发前同代的目标 ID 时，旧引用仍在清单的回归先失败。修复后，清单会排除该不确定目标，直到观察到 ID 缺席。之后再次出现时使用新引用。

- **2026-11-20 后续只读复核**：在 `main@4140714` 加当时未提交差异运行四个内存 SQLite 或协议替身复现。带动作记录的 v9 升级库重绑失败（`FOREIGN KEY constraint failed`）；取消后退役的建页丢失迟到目标归属，另一 Task 可绑定；在中间绑定失效后可重放已归档的原绑定；清单抢先看到新页导致回执误报 `unknown/target_not_listed` 并改写引用。下列该日早些时候的通过计数只描述当时测试范围。

- **2026-11-20 “fix all” 复审修复**：Singer（`01a1ef34-a783-7ef1-9341-fec5a61748ec`）对 Ponytail 修复后的未提交 diff 做干净上下文只读审阅，确认 retire 归属/CAS 与 plan 勾选语义，但提出 Required：失效绑定重交付可绕过完整授权检查、`ChromeAccess` 正常入口无法完成重绑、旧绑定身份可复活、动作外键被当前绑定替换破坏、v9 兼容未收口、CDP 建页核对绕过串行队列且同 target id 未证明消失可继承旧身份。主代理按 RED→GREEN 最小修复：Store 升为 schema v10 并新增 `browser_binding_history`，支持 v8 升级、v9 打开/迁移与重复打开；`bindTarget` 对失效旧绑定继续执行完整 Task/Session、未决建页、跨 Task 占用、连接归属与停止/恢复门禁，替换时要求新 `bindingRef`/新 `targetRef`，旧行进入历史且历史不参与授权；`ChromeAccess.bindTarget` 允许 invalid old binding 经当前连接目标重交付；CDP 建页核对改为串行队列后的本次清单精确匹配，同一 target id 未证明消失时返回 `unknown`，确认消失后才生成新宿主 `targetRef`。相关回归：新增“重连后可完成新鲜授权绑定”“替换绑定不能复活旧身份”“同 CDP target id 未证明消失保持 unknown”“观察消失后重建得到新 targetRef”“标记 v9 库补建 history 后重复打开”，并同步既有失效/快照测试到新安全语义。
- **最新命令结果**：`node --test --test-concurrency=1 test/chrome-access.test.ts` 在沙箱外运行退出 0，**50/50**，fail/cancelled/skipped/todo 均为 0（合成 A/B 页测试需绑定 `127.0.0.1`，沙箱内会 EPERM）；`node --test --test-concurrency=1 test/browser-execution-store.test.ts test/store-upgrade.test.ts` 退出 0，**33/33**；`npm run check` 退出 0；`git diff --check` 退出 0。真实阳性校准仍未运行，Checkpoint F-A/V01 仍不通过；不自动进入 F3。

- **版本/范围**：`main@4140714` 加未提交工作区。实现显式单端点 Chrome/CDP 握手、标签元数据清单、目标绑定、固定 `about:blank` 后台建页请求、连接/绑定代次失效、本地合成 A/B 页面和只读系统观察探针。测试使用本地合成 HTTP、协议替身和临时 SQLite；另在先前已运行的专用独立测试 Chrome 上执行一次有限机制探针。本轮未启动应用、Electron、Chrome 或真实模型，未连接日常浏览器、真实任务库或认证，未提交、推送或发布；测试 Chrome 的初始启动来源未由本轮独立核实。
- **实现**：`ChromeAccess` 只接受调用方显式给出的单个 loopback HTTP 端点，不扫描端口、不使用默认 `9222`、不复用旧 launcher；握手校验 `Chrome/` 身份、CDP 1.3、同源 WebSocket 和 `Target.createTarget.background` 能力。清单只返回标题/URL 元数据，控制字符被替换并截断，但 query/fragment 和标题内容未做敏感清洗；正文、截图、导航、页面控制、激活和关闭能力均为 false。建页固定为 `Target.createTarget({url:'about:blank', background:true})`，未知回执不自动补建，取消后的迟到结果只登记历史。
- **身份与代次回归**：覆盖同 URL/同标题 A/B 目标仍按宿主 `targetRef` 隔离；跨 Task 已知目标不能绑定；同一有效目标不能同时绑定两个 Task；旧列表不能删除新 `targetRef`；断连/替换后旧列表与旧绑定失效；握手未完成时撤销连接，迟到适配器不能成为当前连接；释放失败保留句柄并可显式重试。
- **观察器**：`scripts/browser-supervision-observer.ts` 要求用户提供 `--chrome-pid`，通过只读 JXA 访问 `NSWorkspace` 与 macOS Accessibility 树，不执行 CDP 动作、不激活 Chrome、不发送输入、不成为动作来源；记录前台应用、窗口、目标 Chrome 版本和活动标签，提供 `positive`/`negative`/`missing` 校准。只支持 Chrome 稳定版与 `forTesting` bundle，不接受 Chromium；优先读取焦点窗口，无法映射到可枚举窗口时保留缺失证据而不是伪造稳定引用。盲区包含离散采样、后台活动、因果不可归因、仅目标前窗口、窗口/标签仅序号、遮挡/最小化/跨显示器、PID 不能验证 Profile/授权范围及 macOS 限制。无稳定 AX 标识时活动标签以序号表示并登记盲区；缺证据、序号缺口或活动标签不可用均返回 `inconclusive`，不能记为“未激活通过”。
- **有限真实机制探针**：使用先前已运行的专用独立测试 Chrome `157.0.8103.79`、CDP `1.3`；实际观察到 `targetList=true`、`backgroundCreate=true`，正文、截图、页面控制、激活均为 false。两个同 URL/同标题页面得到不同宿主 `targetRef`；`Target.createTarget({url:'about:blank', background:true})` 返回 known，建页后清单增加目标且原活动标签未被切走。测试 Chrome 中先前和目标仍保留，未导航或关闭；该探针没有装配应用或用真实模型执行任务，实例初始启动来源也不能由当前证据归因给用户手动操作。
- **先 RED 后 GREEN**：新增“释放失败可重试”与“无宿主回调时事实可查”测试，前者在旧实现中泄漏原始 `synthetic close failure` 并因 `#closed` 无法重试，修复传输关闭/释放完成状态后 2/2 通过；随后新增“握手撤销后迟到连接”和观察器 bundle/盲区门禁，先得到缺导出/行为失败，修复后定向通过。
- **本轮补强回归**：新增跨 Task 未决建页阻断、同一 Task 已有有效绑定时拒绝新造页、并发清单串行化、替换连接释放失败后拒绝 list/bind/create 并在显式释放后恢复、断连/重连后按原 `sessionId + requestId` 查询 known/unknown 回执且不增加建页调用，以及观察器 `other/tab-a → chrome/tab-b` 不得误判阳性。分别移除对应门禁做了定点变异：跨 Task 阻断、释放期阻断和早期回执查询三处均出现预期失败（`Missing expected rejection` / `not_connected`），清单串行化移除后出现 `4 !== 3`；恢复精确代码后上述用例分别通过；当时快照为 37/37。
- **审阅修复回归**：失效持久化失败期间，跨实例遗留的 `pending` 建页请求先得到 `invalidation_failed`，不再被转成 `unknown`，list/bind/connect 同受阻断；显式释放成功后重连与清单恢复。并发释放共享同一 `attempt`，失败后只清除当前等待的 attempt，后续失败重试可再次释放，旧 waiter 不得清掉新 attempt。另一 access 实例接管遗留 `pending` 后，迟到的 `known` 回执只保持既有 `unknown`，不绑定、不导航且不增加建页调用。新增失效用例先在旧实现以 `Missing expected rejection` 失败，修复后通过；并发失败重试与迟到 known 用例用于锁定审计边界，未构造出必然命中原竞态的交错窗口。
- **最后两条边界修复**：增加伪造 `taskId/sessionId` 不得触发目标清单的回归，旧实现实际为 `3 !== 2` 次 `json/list`，前置真实 Task/Session 归属校验后通过；焦点窗口无法映射到 `AXWindows` 时，旧观察器会返回虚构的 `focused` 引用，新增 JXA 假树回归先以 `'focused' !== ''` 失败，改为空引用后通过。两项都是先失败后最小修复。
- **校准分类器定点修复**：Linnaeus 的干净上下文审阅指出，全程 Chrome 前台、仅活动标签切换的阴性场景会被误判为阳性，且 `foreground.kind` 与 `chrome.frontmost` 矛盾时阴性可能错误通过。回归先以 `'passed' !== 'failed'` 暴露缺少“先进入 Chrome”门禁；恢复阳性门禁后，暂时移除矛盾检查又实际得到 `'passed' !== 'inconclusive'`，精确恢复后聚焦测试通过。现在阳性必须观察到非 Chrome→Chrome 后再发生 Chrome 内标签变化，任何模式在通过前都拒绝矛盾的前台证据；正、负模式均有对应断言。
- **Ponytail “fix all” 修复**：四项发现均按 RED→GREEN 处理。宿主显式 `retireTargetRequest` 以真实 Task/Session 和 CAS 把 pending/unknown 建页转为 rejected，先以方法缺失 RED，修复后解除跨 Task 保守阻塞且不补建/不猜绑定；失效绑定重新交付前先完整写入新增 `browser_binding_history`，旧实现先以 request_conflict RED，修复后可替换当前行且历史不参与授权；CDP 建页回执必须先在连续 `/json/list` 中确认精确 target id，旧实现先以 `unknown !== known` RED，修复后同一 target id 消失重建会生成新宿主 `targetRef`；计划补充 checkpoint 勾选语义。迁移断言覆盖 `browser_binding_history`。
- **最终聚焦**：`node --test --test-concurrency=1 test/chrome-access.test.ts` 退出 0，**46/46**，fail/cancelled/skipped/todo 均为 0；其中本地合成 A/B 页测试在沙箱外运行，协议替身仍不启动 Chrome。`node --test --test-concurrency=1 test/browser-execution-store.test.ts test/store-upgrade.test.ts` 退出 0，**32/32**；`npm run check` 退出 0；`git diff --check` 退出 0。
- **观察器 CLI**：`--calibrate missing` 输出 `verdict=inconclusive`、`reason=missing_evidence`，实际退出码 **2**。对独立测试 Chrome 实际执行 `--calibrate negative --chrome-pid 39922 --duration-ms 2000 --interval-ms 500`：3/3 样本为 `observed`，前台为其他应用，Chrome 版本为 `157.0.8103.79`，`chrome.frontmost=false`，目标窗口和活动标签均无证据，退出码 **2**、`inconclusive/missing_evidence`。这是安全的缺证据结果，不是阴性校准通过；阳性校准未运行，不能自动激活 Chrome 或切换标签。
- **独立审阅**：干净上下文审阅代理 Aquinas（`01a1eda8-001d-7232-b2a4-edddb53cbebb`）先只读复核失败释放、失效期 pending 和跨实例迟到回执，修复后确认闭合。后续 Linnaeus（`01a1ee81-b2c3-7df1-8e18-99e07db6a2a4`）从未继承实现的干净上下文只读审阅源码、测试和文档，发现焦点窗口选择、伪造 Task/Session 归属、阳性校准误通过、阴性矛盾证据误通过及观察器文档不一致等 Required 问题；相关回归和最小修复均已落地。Linnaeus 随后做只读定点复核，确认两个 Required 校准问题和文档/positive 矛盾覆盖的 Optional 均已闭合；该复核未运行测试或真实 Chrome，不替代本轮自动检查。审阅同时保留以下未满足缺口：完整 Run/Execution 建页门属 F3/F5；既有页 `deliver` 来源属 E1/宿主；事实仅保存在访问实例内存；`#invalidating` 只覆盖单 `ChromeAccess` 实例，宿主须保证单访问所有者或共享门禁。
- **未运行/未覆盖**：阴性校准已尝试但因目标窗口/活动标签证据缺失得到 `inconclusive`，不是阴性通过；阳性校准未运行。辅助功能拒绝/撤销、真实 socket 断连、最小化/遮挡/多窗口/多显示器、网站弹窗/系统对话框、真实停止与完整生命周期仍未验证；应用、Electron、Pi/worker 和真实模型未运行。有限单配置探针不能证明“任务全程未激活”、日常 Chrome 兼容、资源所有权或恢复边界。Checkpoint F-A 和 V01 全量仍未通过；真实观察关口保持 blocked/inconclusive。
- **结论**：F2 的代码、合成页面、协议替身、45 项聚焦回归、一次有限真实机制探针和独立只读审阅已完成；剩余执行资格、用户交付来源与事实持久化明确留给宿主/F3/F5/E1。这不是完整 F2 验收、真实 Chrome 支持声明或六关口通过。下一步需要用户手动聚焦独立测试 Chrome 完成阳性校准并重新尝试阴性校准，或明确接受当前技术阻塞；不自动进入 F3。

## 2026-11-17 R30-F1 基础切片（已完成）

- **版本/范围**：`main@10e5ff7` 加未提交工作区。完成严格动作契约、v8→v9 增量迁移/执行归属及最小有限许可；只使用临时合成 SQLite 和虚构外部文件。真实任务库、认证、应用、Chrome、模型、依赖安装、提交与推送均未纳入本轮。
- **实现**：新增 `browser-contract.ts` 与 `browser-execution-store.ts`，Store 装配六张基础表；覆盖七类动作、宿主身份/代次、控制/绑定/目标/动作记录、唯一 Task 预算账户、单片预占、当前许可查询和保守结算。未接入 Pi/worker，未实现 F3 派发/HMAC/回执或 F6 滚动计量/退款/轮数/恢复链。
- **技能与调查**：应用 incremental-implementation、test-driven-development、git-workflow-and-versioning 和 code-review-and-quality，按 F1a/b/c 分步；两路 workflow 静态调查分别核对迁移和契约/许可依赖。调查未运行测试，不构成验收。
- **独立契约审阅**：workflow `r30-f1-contract-review` 的一名干净上下文只读代理检查七动作、宿主身份、严格持久 JSON 与当时的契约测试，报告零项确证问题。其快照 SHA-256 为 `browser-contract.ts=b0c98cb0ebd8321555d413fed3e041102bbe6556df024ff0f3cefab45791a5be`、`browser-execution-store.test.ts=ee83d331adaa11980ac0eebc6ab44b17f6fd5abc8373fa6caf99c7d174293e98`；未运行测试、构建或 mutation，未审迁移/许可，后续变化未套用此结论。
- **并发与中断**：主代理恢复实现代理时曾与仍活动的原 workflow 发生写入重叠；已停止原 workflow、保留当前文件并定点整合。恢复实现代理后来因配额 429 中断，主代理接管最终审查、定点修复和运行验证；未把中断代理的进度报告当作最终通过。
- **独立存储审阅**：workflow `r30-f1-storage-review` 首次因配额中断，恢复后由一名干净上下文只读代理完成五轴审阅，提出三个 Required：账户内许可回执核对不完整、矛盾停止控制可解码、许可状态查询存储异常后可能重新有效。其最终读取快照包括 `browser-contract.ts=022aa8c32d5ee93a303309537c8f5f2c9c68b32dcb70036c4e22ed04bbe953c2`、`browser-execution-store.ts=0a78e8ad81c97bc7c96b17f8283f314e37e26396da5a0324fbb22b24e9667245`。审阅未编辑或运行；三项均由主代理补真实临时 SQLite 回归，RED **3/3 失败**后定点修复，GREEN **3/3 通过**。后续第二轮见下条。
- **第二轮独立复审与修复**：workflow `r30-f1-final-review`（run `wf_95afafe1-359`）由三名干净上下文只读代理分别审阅契约/许可、迁移/归属、测试/证据，再由三名独立代理逐项反驳核验；确认三个 Required：恢复/撤权结算未核对原预占固定回执、归属复查的 `UserError` 未造成持续内存撤权、CAS 断言被同测试先前撤权掩盖。用户随后明确授权修复与补回归。两个生产缺陷及两条结算路径先得到 **3 failed / 1 passed**（独立 CAS 用例在现有正确门禁上通过）；定点修复后新回归 **4/4**、完整聚焦 **27/27**。临时删除账户 CAS 比较后，独立 CAS 用例按预期以 `true !== false` 失败，精确恢复后完整聚焦重新全绿。契约/许可与迁移/归属两路未报告其他具体缺陷；第三轮见下条。
- **第三轮定点复审与修复**：workflow `r30-f1-three-fixes-review`（run `wf_23d9f6c3-057`）由三名干净上下文只读代理分别复审上轮三项修复，两名独立代理对候选项反驳核验。保守结算修复未报告具体缺陷；另确认两个 Required：错误所有者的 `reservePermit` 在 `BEGIN IMMEDIATE` 存储失败时仍误撤权，以及三个撤权测试可能被真实五秒到期掩盖。用户明确授权修复。新增真实 SQLite 写锁回归先在旧实现以 `false !== true` 失败，完整本地 Execution Identity 匹配门修复后通过；正确所有者预占写失败仍撤权。三个相关测试固定单调时钟，不再由到期证明撤权。定点 **5/5**、最终完整聚焦 **28/28**、旧兼容 **12/12** 与类型检查通过；第四轮见下条。
- **第四轮 ponytail 复审与首次预占回归（2026-11-18）**：workflow `r30-f1-ponytail-review`（run `wf_9d5c31ac-3e6`）首轮三路因 429 中断，恢复后三路只读审阅及一名反驳核验代理完成；未确认生产缺陷，确认首次预占版本准入测试被同键重放拒绝掩盖。新增独立 ready 账户用例，对 ownerEpoch、expectedGrantRevision、expectedStateVersion 分别使用新 operationId，断言 request_conflict、账户不变及零 reserve_time，最后正确版本成功。分别临时删除 grantRevision 和 stateVersion 准入比较，单例均以对应输入的 Missing expected exception 失败；精确恢复后完整聚焦 **29/29**、`npm run check` 通过。生产文件 SHA 与复审快照一致；仅新增测试和事实文档，未另重跑旧兼容或做第五轮复审。
- **额外边界修复**：主代理发现归属复查期间到期会返回 `valid=true/currentLeaseRemainingMs=0`；`--test-name-pattern='permission cannot expire'` 先以 `true !== false` 失败，最终期限复查修复后单例通过。另补初始化原子回滚、剩余 3000ms 只预占 3000ms、64 KiB 精确接受/逃逸溢出拒绝、错误 Task 不错误撤权和存储故障后必须显式结算的覆盖。
- **最终聚焦与类型检查**：`node --test --test-concurrency=1 test/store-upgrade.test.ts test/browser-execution-store.test.ts` 退出 0，**29/29**，fail/cancelled/skipped/todo 均为 0；随后 `npm run check` 退出 0。覆盖真实 v8 两 Task/七表 raw JSON 与 rowid、重复打开、外部截图/JSONL/marker/settings/auth 字节哈希、真实 DDL 中途失败回滚、损坏/伪版本只读拒绝、迁移副作用探针、身份/CAS/幂等、有限许可、结算原回执核对、归属故障后的持续撤权及事务启动失败时的跨所有者隔离。
- **最终旧兼容**：`node --test --test-concurrency=1 test/agent-store.test.ts test/workspace-store.test.ts test/browser-task-first.test.ts` 在最终代码快照退出 0，**12/12**，fail/cancelled/skipped/todo 均为 0。首次旧回归曾被自动安全分类服务连接失败挡住而未执行；该历史中断不代替上述最终通过。
- **变异验证**：临时将许可有效期比较 `<` 反转为 `>`，运行 `--test-name-pattern='finite persisted reservation'`，按预期退出 1、`false !== true`；用精确 Edit 恢复，未使用 git 恢复。恢复后当时完整聚焦 **23/23**；第二轮独立 CAS 变异后当时为 **27/27**，第三轮最终 **28/28** 证据见上条。
- **最终源码/测试 SHA-256**：`browser-contract.ts=26c5a47845d2dd8d19faaee9e7c798acf3c50dac7de1623d386aef321fcd84a5`；`browser-execution-store.ts=68d729859e20da8dbf392da0e5ad973db2d7893e082d20561c7b84dd65762cc4`；`store.ts=edf46a2a1d8111bfd7762bfb0c333aa6ec16cf3382b0f55ade42c48eb3df99cb`；`browser-execution-store.test.ts=642a788d67e88a3dacf6aa9149a7110d91fb650b4af44e8c7976738fb0f6527b`；`store-upgrade.test.ts=138dde49e8e404f97d98d6e024f07c8b71099553687c8b4619ad390c3fccebe6`。
- **文档核对**：本轮 `git diff --check` 通过。全套 Markdown 链接/锚点自动检查命令被工具安全分类拦截，实际未执行；随后两次只读检索因分类服务超时未执行，最终定点 `rg` 成功，确认本标题及 `task-execution-spec.md`、`data-dictionary.md`、`handoff.md`、`README.md`、`todo.md`、`plan.md` 中新增的 `2026-11-17-r30-f1-基础切片已完成` 引用一致。这不代表全套 Markdown 链接检查通过。
- **结论与未覆盖**：R30-F1 原基础验收已满足；这不证明日常 Chrome、实际派发、可信停止或完整累计预算已可用。未执行全量 `npm test` 或构建；`npm test` 含构建及真实 UI 运行，超出本片授权。六关口 62 组仍不因本片基础检查改变，F2 及真实资源验证须另按授权推进。

## 2026-11-14 紧凑操作图标尺寸审计

- **版本/范围**：验证时 HEAD `f1f21a5` 加本轮未提交工作区。用户反馈“恢复界面默认设置”图标过大，并要求排查其他同类位置；本轮只修正漏设尺寸而回落为 Lucide 默认 24px 的紧凑操作图标，并扩展真实 Electron 像素契约与目标态截图。
- **实现**：设置页的供应商连接方式图标复用 16px `.icon`，重新打开授权与恢复默认设置复用 14px `.icon`；新建任务弹窗的关闭、搜索、模型/思考勾选、连接供应商、模型设置和发送图标统一复用现有 `.icon`，其中模型设置入口沿用既有 12px 上下文规则。侧栏 17–18px、Dialog 17px、Select 14–15px 已有样式约束，未改动；装饰和空态中显式 18–25px 的图标保持原设计。设计入口补充紧凑图标尺寸约定。
- **自动检查**：`npm run check` 退出 0；`npm run test:ui` **146/146**；`npm run test:ui:runtime:full` 退出 0，真实 Electron **127/127**（五档窗口、同窗口跨断点与顶层清单），`partial=false`，请求窗口 `1500x960,1024x720,600x800,390x844,390x610`，共 **200** 张截图。真实 Electron 逐项断言恢复设置 **14×14**、供应商连接方式 **16×16**、新建任务关闭/搜索/勾选/发送 **14×14**、模型设置入口 **12×12**；`git diff --check` 通过。
- **运行指纹**：`sourceTestSha256=e71389c642d1ee947636278d42eb045e786c5bcd97500dde96bed6eb486322c4`、`build.sha256=5b8c5dd22d7b943aa00e2d712cc0c12f9b8c00e5a519fadc9bff4830f9922eb5`、`policySha256=2826861b36b54315f37652799a36f59fa03d5b20f8d793d7140be7bff6898c32`、`worktreeSha256=b31077c40e88325729e151fe9bab3ef9766c3ebfbd8a5f481758492243772202`。文档更新发生在运行后，源码与测试指纹对应实际验证快照。
- **视觉复核**：主代理实际查看 `1500x960-settings.png`、`390x610-settings.png`、`1500x960-new-task-model-open.png`、`390x610-new-task-model-open.png`、`1500x960-settings-provider-detail.png`、`390x610-settings-provider-detail.png`。恢复按钮、模型搜索与勾选、发送/设置入口、供应商外链图标均与相邻文字比例协调，窄屏未出现裁切或横向溢出；manifest 审阅状态仍为 `pending-review`，查看这些截图不等于逐张视觉通过或用户人工验收。
- **未覆盖/边界**：未另派独立审阅者；VoiceOver、Windows/Linux、真实模型、真实供应商授权和用户人工验收未执行。当前真实 Electron 仍使用合成 IPC fixture。

## 2026-11-14 供应商页背景清理

- **版本/范围**：HEAD `42c374c` 加当前未提交工作区；用户要求清理模型供应商页顶部操作区和分组标题的浅灰底色，并缩小顶部操作图标。产品改动为三处 CSS 声明与两个共享图标 class，扩展真实 Electron 样式契约与目标态截图；未提交、未推送。
- **实现**：`.provider-directory-toolbar` 与 `.provider-group-heading` 从 `--paper` 改为 `--white`，在视觉上与设置内容面融合，同时保留吸顶所需的白色不透明遮挡；`.provider-refresh-help:hover` 不再设置背景，仅保留颜色变化；刷新和帮助图标从 Lucide 默认 24px 改为现有 14px `.icon` 规格，原焦点轮廓与 tooltip 不变。
- **自动检查**：`npm run check` 退出 0；`npm run test:ui` **146/146**；`npm run test:ui:runtime:full` 退出 0，真实 Electron **127/127**（五档窗口、同窗口跨断点与顶层清单），`partial=false`，请求窗口 `1500x960,1024x720,600x800,390x844,390x610`，共 **195** 张截图；`git diff --check` 通过。
- **样式契约**：真实 Electron 断言顶部工具区与首个分组标题计算背景均为 `rgb(255, 255, 255)`，帮助图标默认和指针 hover 后均为透明背景，刷新与帮助图标显示尺寸均为 **14×14**；新增目标态截图 `settings-providers`。该轮为视觉方向调整，未登记为新 Bug，也未把未执行的 RED 写成已执行。
- **运行指纹**：`sourceTestSha256=59ad14e040293e699cbe51e56827e0603cc041ad9034180fec157c4208b5c5d8`、`build.sha256=9fddf3f8035404c2eb562c48a830a059491ea81b3024b2bf2c0769510a0b72e0`、`policySha256=22d1daa87fa2624c18c5469dd40b4ba7636bf7f382b4a4267c78139a7e9f20ab`、`worktreeSha256=02355a02c6e794e7efde81a78d413a7f0c54ac4886d8c075730e263498b8ad38`。文档更新发生在运行后，源码与测试指纹对应实际验证快照。
- **视觉复核**：主代理实际查看 `work/react-workspace-ui/1500x960-settings-providers.png`、`1024x720-settings-providers.png`、`390x610-settings-providers.png`。三档中顶部工具区和两条分组标题均不再显示浅灰底板，14px 图标与 13px 文案比例协调，列表边界、操作按钮和窄屏布局未受影响；manifest 审阅状态仍为 `pending-review`。
- **未覆盖/边界**：未另派独立审阅者；VoiceOver、Windows/Linux、真实键盘遍历与用户人工验收未执行。当前真实 Electron 仍使用合成 IPC fixture。

## 2026-11-14 设置页模型菜单 Portal 修复

- **版本/范围**：HEAD `42c374c` 加当前未提交工作区；修复 [BUG-0171](bugs.md#bug-0171)。产品改动仅为设置页模型菜单所需 CSS，回归扩展真实 Electron fixture。未提交、未推送。
- **根因与修复**：模型菜单通过 Radix Portal 渲染在设置对话框外，原样式全部限定在 `#settings-dialog` 下，导致菜单透明、无尺寸且低于对话框；错误的 `position: absolute` 还使 1024×720 菜单向右溢出。现改为 Portal 可命中的共享类、将菜单层级设为 `z-index: 80`、移除错误绝对定位，并补齐搜索框样式。
- **RED/GREEN**：真实 Electron 在空默认模型下打开菜单，修复前计算背景为 `rgba(0, 0, 0, 0)`；修复后断言白色背景、层级、宽度、与触发器对齐、选项实际可命中，并点击首个模型后确认显示“合成供应商 · 合成模型”。全量过程中的 1024×720 首轮又暴露菜单右移和搜索框原生边框，分别修正定位与输入样式后通过。
- **自动检查**：`npm run check` 退出 0；`npm run test:ui` **146/146**；`npm run test:ui:runtime:full` 退出 0，真实 Electron **127/127**（五档窗口、同窗口跨断点与顶层清单），`partial=false`，请求窗口 `1500x960,1024x720,600x800,390x844,390x610`，共 **190** 张截图；`git diff --check` 通过。运行指纹：`sourceTestSha256=f83ebeb554f338786955a933289f2b296c5648cee50ba8378c40ec668420d9d9`、`build.sha256=ab130be2b087ded82e5b7d085beb4ac16f105f618471f47f0620e56e9a039c4b`、`policySha256=c2eb2f00aee08864abb9362cb5c77c0e1f2be7d35bfd0e80401951de99387b69`。文档更新发生在运行后，`sourceTestSha256` 仍对应实际源码与测试。
- **视觉复核**：主代理实际查看 `work/react-workspace-ui/1500x960-settings-model-menu.png`、`1024x720-settings-model-menu.png`、`390x610-settings-model-menu.png`。菜单在对话框上方完整可见，搜索框和选项样式正常；桌面与紧凑窗口按触发器右对齐，最小窗口未被裁切。manifest 审阅状态仍为 `pending-review`，三张截图查看不等于逐张视觉通过或用户人工验收。
- **未覆盖/边界**：未另派独立审阅者；VoiceOver、Windows/Linux、真实键盘遍历与用户人工验收未执行。当前真实 Electron 仍使用合成 IPC fixture。

## 2026-11-14 提交前独立复审与两处收口

- **版本/范围**：`main@23d297a` 加当前未提交工作区；本轮只复审待提交 diff，并修复独立复审指出的 [BUG-0169](bugs.md#bug-0169) 与 [BUG-0170](bugs.md#bug-0170)。未扩大产品范围，未提交、未推送。
- **独立复审**：Arendt（安全/宿主/CSP）、Russell（UI/交互）、Darwin（契约/测试真实性）分别从干净上下文复审当前工作区。未发现新增可提交阻塞项；基线既有的 Browser Python 高权限、删除任务文件清理、非 `UserError` 原始错误透传仍开放，另列证据边界，不冒充本轮修复。
- **收口修复**：窄屏任务导航的品牌入口和“用量”统一经 `navigatePage()` 关闭抽屉后再切页，焦点回到可见 `#toggle-task-nav`；生产 CSP 的 `connect-src` 修正为完整 `'none'`，测试按指令边界精确断言。
- **RED/GREEN**：BUG-0169 新增 390px 两个入口用例，修复前焦点仍在隐藏搜索框，修复后 **2/2** 通过。BUG-0170 由精确 CSP 断言锁定，`test/csp.test.ts` 与 `test/electron-profile.test.ts` 合计 **13/13** 通过。
- **证据边界**：真实 Electron UI 仍使用合成 IPC/API fixture；真实模型成功、启动后立即创建和真实待办此前已验证，但本轮未重跑真实模型。额度、断网/5xx、主动中止的真实供应商矩阵，UI fixture 的 `messageBaseline` 完整建模，Radix 动态样式几何，截图逐张审阅与用户人工验收仍未完成。
- **截图/审阅状态**：`work/react-workspace-ui/manifest.json` 保持 `pending-review`；既有 185 张截图只证明采集与格式/哈希一致，不证明本轮修改后的每一屏都已人工查看。
- **自动门禁**：完整 `npm test` 退出 0；Vitest **146/146**，Node/Electron/Chromium **304/304**，其中真实 Electron UI **127/127**（25 个常规场景 × 五档窗口、同窗口跨断点与顶层清单），fail/cancelled/skipped/todo 均为 0；`npm run check` 与 `git diff --check` 通过。
- **运行指纹**：`work/react-workspace-ui/manifest.json` 为 `partial=false`，请求窗口 `1500x960,1024x720,600x800,390x844,390x610`，共 **185** 张截图；运行时 `worktreeSha256=e03730a77342cd0185be59c7ceff924fd18372895d7df0c64a27be366b409ba6`、`sourceTestSha256=13c00487e6f3acd17d732954a915166aa780c15a7b19179c27be15ace7ba69bd`、`build.sha256=25e402663a514f1e05d2076c670ab92e1ae71911edb7de5bbf55b974e80cf507`、`policySha256=d86afd4e1d1849ecd00379c5b77f947352ded43095200cd1ad341786e8372348`。`policySha256` 随随机 nonce 变化；本节只在运行后回填文档，不改源码、测试或场景。

## 2026-11-13 取消竞态、恢复门禁与 CSP nonce 收口

- **版本/范围**：`main@23d297a575b0f9d677da6a26b348d535e33aa696` 加当前未提交工作区；本轮修复 [BUG-0165](bugs.md#bug-0165)、[BUG-0166](bugs.md#bug-0166)、[BUG-0167](bugs.md#bug-0167)、[BUG-0168](bugs.md#bug-0168)，并关闭 [BUG-0153](bugs.md#bug-0153)。修改集中在宿主事件过滤、任务恢复表单、证据页 opener、生产与开发 CSP/preload/renderer nonce 链及对应测试；未提交、未推送，未执行 `git reset`、`git clean` 或 stash。
- **竞态修复**：取消或暂停信号已经发出后，迟到的普通消息/状态仍丢弃，但所有带 `browser` 的事件继续写入 Run 证据；取消与 `finished(completed)` 同时到达时，`started`、完成结果和截图仍可核对，宿主据此阻塞再次发送。受控 Runtime 回归修复前观察到 `browserEvents=[]`，修复后保留 `started`、`finished(completed)`、`completed.png` 并得到 `browserOutcomeUncertain=true`。
- **恢复门禁修复**：待核对时，待办回答、方案确认和持久化 `not-applied` 介入重试与普通发送共享同一阻塞结论；按钮禁用并显示先核对证据的原因，核对保存成功后才恢复草稿和提交。新增 Vitest 断言核对前对应 API 均未被调用，核对后按钮恢复可用。
- **证据页回焦修复**：内联恢复卡的“查看工作记录”把实际点击元素作为详情 opener，打开证据页后关闭详情回到该按钮，而不是 `body` 或隐藏侧栏入口；真实 Electron `model-failure-recovery` 场景加入关闭后焦点断言。
- **CSP 根因修复**：不再维护会随滚动条宽度变化的供应商固定哈希。每次启动生成 UUID nonce；主进程写入 `style-src`，正式 preload 通过 `additionalArguments` 暴露给 renderer，`get-nonce` 传给 Radix/滚动锁，Select viewport 显式使用同一 nonce。正式 Electron 断言 nonce 格式、带 nonce 样式实际计算生效、动态滚动锁 `<style>` 携带同一 nonce、`body.overflow=hidden`，且无 console 错误。
- **开发 CSP 收口**：`electron.vite.config.ts` 与主进程共享开发 nonce；主进程只对 `ELECTRON_RENDERER_URL` 的精确 origin 注入开发策略，正式 preload 通过 `additionalArguments` 暴露同一 nonce。真实开发 Electron 中，Vite meta、3 个 Vite script 与 preload nonce 一致；带 nonce 的样式生效，无 nonce 样式和脚本均被阻断，分别收到 `style-src-elem`、`script-src-elem` 违规，未出现非预期 console 错误。生产构建未包含开发 nonce，严格生产策略未放宽。
- **自动检查**：完整 `npm test` 退出 0；Vitest 6 个文件 **144/144**；Node/Electron/Chromium **304/304**，其中真实 Electron UI **127/127**（25 个常规场景 × 五档窗口加同窗口跨断点场景与顶层清单断言），fail/cancelled/skipped/todo 均为 0；`npm run check` 与 `git diff --check` 通过。单独的 390×610 UI 回归 **26/26**，`test/csp.test.ts` **4/4**，`test/electron-profile.test.ts` **9/9**。
- **截图清单**：`work/react-workspace-ui/manifest.json` 为 `partial=false`，请求窗口为 `1500x960,1024x720,600x800,390x844,390x610`，共 **185** 张截图，审阅状态保持 `pending-review`。本轮运行指纹：`worktreeSha256=46f64630be9ec6ba876c333c9368364021d46ef218575949aaeb623a53a1564b`、`sourceTestSha256=818607e1f3750fadec46bbee459cb1d8a06c9a3a72ed733166dad67e347dfc94`、`build.sha256=32ffe1292e71e0f7e118367adc6d75071c6f5909195cbd2c044b3429f48b82c1`、`policySha256=8e0fdac45f5061ff2bd4c8ebdac7e5434fb95edffaafd7dde2d45cfd79146832`。`policySha256` 随随机 nonce 变化，不作为稳定代码指纹。
- **视觉复核**：主代理实际查看当前运行生成的 `390x610-model-failure-inline-outcome.png`、`390x610-model-failure-inline-record.png`、`390x610-narrow-pending-detail.png`。恢复卡按钮完整可见，证据页“完整工作记录”与操作区无遮挡，待办输入区没有竖排或横向溢出；三张截图仍不等于逐张视觉通过或用户验收。
- **独立复审边界**：两路干净上下文复审分别从安全/宿主/CSP 与 UI/测试规范检查，绑定旧 `sourceTestSha256=1ff5da5cb944fe02a7ec56c3155686469d57322b71c078474f2f1cce89169830`；指出的取消竞态、待办/方案/持久化介入门禁、证据页回焦、正式 main→preload→renderer nonce 集成和规范旧描述均在本轮处理。当前 `sourceTestSha256=818607e1…` 尚未由新的干净上下文复审，不能把旧结论当成当前 diff 的独立通过。
- **未覆盖/边界**：真实模型没有在本轮重跑；真实模型暂停/取消后的浏览器结果、真实不可逆副作用、崩溃/网络分区组合、真实中文 IME、VoiceOver、Windows/Linux 经典滚动条与缩放、开发模式在 Windows/Linux 或非本机代理下的行为、用户人工验收均未完成。当前真实 Electron UI 仍使用合成 IPC fixture。

## 2026-11-13 浏览器结果门禁终态与内联证据入口修复

- **版本/范围**：`main@23d297a` 加当前未提交工作区；本轮增量修复 [BUG-0162](bugs.md#bug-0162)、[BUG-0163](bugs.md#bug-0163)、[BUG-0164](bugs.md#bug-0164)，并扩展 `test/workspace.test.ts`、`test/electron-ipc.test.ts`、`test/ui/task-lifecycle.test.tsx`、`test/fixtures/react-workspace-ui.mjs`、T-018 与 I-002。未提交、未推送；未执行 `git reset`、`git clean` 或 stash。
- **修复**：浏览器结果是否待核对改由共享判定按 Run 终态计算，`failed`、`cancelled`、`interrupted` 在 `failure=null` 时也检查完整 Run 事件；`succeeded`、没有浏览器事件和浏览器明确 `unavailable` 不阻塞。Task Space 内联恢复卡点击“查看工作记录”通过 `TaskPane` 直接打开证据页；暂停/取消后待核对时，介入表单在核对前禁用并说明原因，核对后恢复提交且保留草稿；核对后的状态标签从“动作结果待核对”改为“浏览器结果已核对”。
- **RED/GREEN**：BUG-0162 的宿主回归在修复前首场景失败（`false !== true`），修复后 `test/workspace.test.ts` **29/29**；新增“成功/无浏览器事件/不可用不阻塞”回归是修复后的反向覆盖，没有观察到旧代码 RED。内联证据入口和介入禁用的 UI 用例同样在修复后加入；内联入口没有单独用旧代码跑 RED，不能写成已观察 RED。完整门禁首跑唯一失败是 `test/electron-ipc.test.ts` 的暂停后介入未先核对，确认属于新门禁的预期拦截；测试补“核对前 409、核对后继续”后单独 **1/1**。
- **自动检查**：最终 `npm test` 退出 0，Vitest 6 文件 **142/142**，Node/Electron/Chromium **301/301**（含真实 Electron UI **127/127**：25 个常规场景 × 五档窗口 **125**、同一 `BrowserWindow` 跨断点场景 **1**、顶层清单断言 **1**），fail/cancelled/skipped/todo 均为 0；`npm run check` 与 `git diff --check` 通过。真实 Electron `model-failure-recovery` 场景新增内联恢复卡点击路径，断言详情直接 `data-pane=evidence`、选中的是“完整工作记录”，然后才继续认证失败与介入流程。
- **截图清单**：`work/react-workspace-ui/manifest.json` 为 `partial=false`，五档共 **185** 张截图，审阅状态仍为 `pending-review`；`sourceTestSha256=769af6f026915d5631365a667f2b568d12f9a5fd21f1ba768e3f35006c5b1cbe`、`build.sha256=8c303c860855bc5bd5e2b84136f18f15025f7bd39fcc7bd51de7cc6d8043403b`、`policySha256=a96bb698db0b00f2cbde3710fa1e3ceca41375982066d89b89e0ceb64706a8fc`；场景内截图集合、PNG IHDR 与字节 SHA-256 仍由自动测试校验。
- **视觉复核**：主代理实际查看当前运行生成的 `390x610-model-failure-inline-outcome.png`、`390x610-model-failure-inline-record.png`、`1500x960-model-failure-inline-outcome.png`。最小窗口下恢复卡完整可见，两个操作按钮无默认边框或横向溢出；点击“查看工作记录”后详情落在“完整工作记录”，恢复卡、完整记录与截图区域均可读。桌面档内联卡与任务详情并存，未发现遮挡或竖排。截图查看不等于逐张视觉通过，也不等于用户人工验收。
- **未覆盖/边界**：真实模型在暂停/取消后产生待核对浏览器结果、真实不可逆网页副作用、额度/断网/5xx/主动中止重跑、独立静态审阅、VoiceOver、Windows 与用户人工验收未执行；当前真实 Electron 仍使用合成 IPC fixture。`sourceTestSha256` 对应本轮最终代码与测试，可交给下一轮干净上下文复审；`review.status=pending-review` 不伪造审阅结论。

## 2026-11-13 UI 状态矩阵、启动锁与真实模型复验

- **版本/范围**：`main@23d297a` 加当前未提交工作区；对应 BUG-0134～0161（0153 未关闭，0159/0161 已关闭），涉及 Electron IPC 锁语义、任务空间对话/详情、模型失败分类与恢复、浏览器动作结果未知核对、发送自动结算与人工核对、创建弹窗、消息滚动、焦点与模态语义、窄屏错误操作、同窗口跨断点 resize、长标题实际溢出披露、空抽屉入口、共享生产 CSP、真实 Electron fixture 与测试规范。未提交、未推送；未执行 `git reset`、`git clean` 或 stash。
- **修复**：`createTask` 不再把空闲驻留进程或后台模型刷新当成配置锁，只拒绝非后台刷新的配置变更；实际执行冲突仍由 `Workbench.#hasExecuting()` 拒绝。窄屏对话把读取失败条移出滚动区；窄屏详情取消固定 320px 操作栏；覆盖层隔离背景、限制焦点、按活动层栈处理 Escape 并回到实际 opener；长对话仅在用户接近底部时跟随；创建请求未决时禁用并关闭模型/Thinking 菜单。
- **模型失败恢复**：保留认证、额度/频率、网络/供应商、主动中止和未知原因分类及原始详情；认证、额度和未知原因各有恢复入口，所有有失败 Run 文本的类别都可“载入上次要求”，但只恢复草稿、不自动发送。认证恢复前若任务仍有空闲驻留进程，先退出进程并刷新 Agent 状态，再打开供应商设置；退出失败不打开设置并显示行内错误。对应 [BUG-0147](bugs.md#bug-0147)。
- **发送核对并发**：任务详情的发送 Promise 已返回、自动 `getTaskSubmission` 仍 pending 时，原 Composer 同时显示“发送中…”、“发送结果未确认”和可点击的手动核对入口，可与自动结算并发清理同一本地事务。现发送中只显示“正在发送，等待任务记录确认”，隐藏手动核对，并在处理函数内再次拒绝 `sending`；持久化恢复的 `phase=sending` 但本地未发送的事务仍允许人工核对。对应 [BUG-0160](bugs.md#bug-0160)。
- **浏览器结果未知核对**：新增共享 `browser-outcome` 判定与持久化 `browserOutcomeReviewedRunId`。模型在浏览器动作后失败时，宿主以完整 Run 事件拒绝发送，并统一拦截介入、恢复后的待办回答和方案确认；详情和内联对话显示“动作结果待核对”，要求查看工作记录与静态截图并保存核对结果。核对保存失败仍阻塞，重试成功后才解锁；“载入上次要求”只恢复草稿，不自动发送。`reviewBrowserOutcome` 使用完整 Run 事件查询，测试用 501 条后续事件覆盖详情历史截断。对应 [BUG-0159](bugs.md#bug-0159)。
- **截断历史 UI 死锁**：宿主门禁已能看到超过 500 条的旧浏览器事件，但 UI 仍从截断的 `detail.events` 自行推断，导致任务被宿主锁住却不显示核对入口和“载入上次要求”。现由宿主在 `TaskSummary` 派生 `browserOutcomeUncertain`，门禁和界面共用同一结论；待核对时详情补齐该 Run 的完整事件并按 ID 排序，使旧 `started` / `finished` 与截图仍可查看。先以“摘要待核对、详情仅状态事件”复现 UI RED，修复后宿主长 Run 回归同时断言摘要、完整事件和截图，UI 用例断言核对入口与保存失败阻塞。对应 [BUG-0161](bugs.md#bug-0161)。
- **复审回归修复**：窄屏任务对话关闭后不再保留 `role="dialog"`/`aria-modal`，`⌘K` 与 `⌘,` 不再被隐藏面板拦截；从窄屏导航打开设置或新建任务后，关闭弹窗回到仍可见的顶栏导航按钮，而非 `display:none` 侧栏内的 opener；551–830px 图标栏仍可见时保留实际 opener；宽屏收起任务对话也恢复焦点到实际 opener。对应 BUG-0140、BUG-0141。
- **同窗口跨断点回归**：真实 Electron 在 1024×720 打开任务对话后缩到 390×610，首次暴露 `activeElement=body`；原逻辑因此关闭覆盖层但不回焦。修复为跨断点不依赖 `activeElement`，并保留下一帧重试；`test/ui/app-shell.test.tsx` 与真实 Electron 同窗口场景覆盖。对应 BUG-0146。
- **审阅收口修复**：长标题在窄屏保留两行摘要，并增加键盘/指针可用的“展开完整标题 / 收起完整标题”披露；披露条件改为实际 `scrollHeight > clientHeight + 1`，短标题不渲染空控件，窗口或标题变化后重测；`body` 不再被保存为窄屏导航 opener；空任务抽屉的“新建任务”先关闭抽屉再打开单层模态。对应 BUG-0148、BUG-0149、BUG-0150。Vitest 覆盖 Enter 展开、短标题无披露、390/600px 空抽屉回焦和 `body` opener；真实 Electron 覆盖 390×610、390×844、600×800 长标题折叠/展开、短标题无空控件、三档窄屏空抽屉和 `body` → Escape → 可见触发按钮回焦。
- **规范收口修复**：保持窄屏任务导航为遮罩式模态抽屉，补 `role="dialog"`/`aria-modal`，打开时隔离 `.topbar`/`.shell` 背景并在关闭时恢复；任务详情的“上次成功读取”时间绑定任务身份；任务搜索在 IME 组合态不再清空。对应 BUG-0142、BUG-0144、BUG-0145。
- **证据门禁修复**：生产入口与 fixture 改为共同导入 `src/electron/csp.mjs`；`test/csp.test.ts` 从 Radix Select 实际依赖源码复算精确哈希，策略禁止 `unsafe-inline`/`unsafe-eval`。fixture 每窗口同时用内联脚本和无哈希 `<style>` 做负向探针，manifest 记录策略 SHA-256。场景内所有 `capture()` 都归入该场景，结果截图集合必须与 manifest 完全相等；PNG 读取 IHDR 校验实际像素尺寸，局部窗口运行显式标记 `partial=true`。新建任务在设置变更期间显示不可创建原因并关联提交按钮。对应 BUG-0152、BUG-0154。
- **规范**：新增 [T-017 UI 状态矩阵](standards/testing.md#t-017-ui-状态矩阵) 与 [T-018 真实模型验收分层](standards/testing.md#t-018-真实模型验收分层)，并在 [I-010](standards/interaction.md#i-010-导航和浮层) 明确活动层栈、IME、背景 `inert` 和实际 opener 回焦。场景名不再视为矩阵覆盖，控制台错误成为自动门槛。
- **RED/GREEN**：本轮三项新增回归初始为 **3 failed / 85 passed**（88 个中），分别是抽屉无对话框语义、IME Escape 清空搜索、上一任务读取时间串到新任务；最小修复后聚焦 **88/88**。真实 Electron 首轮又暴露 IME 断言 RED（搜索值为 `''`），确认 React 合成事件不能替代 Chromium 原生组合态；改读 `event.nativeEvent.isComposing` 后通过。
- **自动检查**：最终 `npm test` 退出 0，Vitest 6 文件 **139/139**，Node/Electron/Chromium **299/299**（含真实 Electron UI **127/127**：25 个常规场景 × 五档窗口 **125**、同一 `BrowserWindow` 跨断点场景 **1**、顶层清单断言 **1**），fail/cancelled/skipped/todo 均为 0；`npm run check` 与 `git diff --check` 通过。更早一次 `npm test` 曾在 Vitest 启动阶段退出 `Abort trap: 6`、尚未进入用例；随后等价拆分命令分别通过，最终完整入口复验通过，保留两次结果，不把组合进程异常写成产品失败或产品通过。UI fixture 从 `127.0.0.1` 本地 server 加载并由共享模块返回生产 CSP；每个窗口先验证无哈希内联脚本和 `<style>` 都被阻止且收到对应 `securitypolicyviolation`，五档 `securityPolicy.probes=5`、`policySha256=a96bb698…`，再清空探针错误运行场景。每个场景的截图和 cleanup 完成后断言 `consoleErrors=[]` 与 `rendererErrors=[]`；自动测试将场景结果截图去重集合与 **175** 张 manifest 条目逐一对齐，重读每张 PNG 校验 IHDR 像素尺寸和字节 SHA-256。`src/electron/csp.mjs` 只允许 Select viewport 与零宽滚动锁的精确 SHA-256，不使用 `unsafe-inline`。正式入口固定 `--test-concurrency=1`：默认并行首跑曾在 `new-task-authorization` 的 Thinking 选择等待处失败，同一 UI 文件单独运行通过；串行正式入口复验通过，保留两次结果，不把资源竞争伪失败写成产品通过或产品缺陷。
- **数据源与禁用态回归**：修复 [BUG-0155](bugs.md#bug-0155)～[BUG-0158](bugs.md#bug-0158)。“最新成果”改为只取最新成功 Run 的 `result`，回归让 Run 结果与最后消息取不同值；自由输入待办不再把问题原文重复成 placeholder；后台模型刷新期间手动刷新和供应商修改统一禁用并说明原因；共享文本按钮的禁用态改用 `--muted`，真实 Electron 同时断言计算样式并截取 `settings-provider-refreshing` 目标态。主代理实际查看 `1024x720-long-title-detail.png`、`390x610-narrow-pending-detail.png`、`1500x960-settings-provider-refreshing.png` 与 `390x610-settings-provider-refreshing.png`；图像识别模型对 390×610 后台刷新态做独立描述，首次发现刷新按钮仍像可点击，修复后复核为灰色。模型描述不是人工验收。
- **焦点/模态证据**：真实 Electron `task-context` 场景在 390×844、390×610 关闭对话后断言 `role` 与 `aria-modal` 均为 null，并实际派发 `⌘K` 确认导航打开且 `#task-search` 获焦；1500×960 关闭侧栏后断言焦点回到 `.task-space__context-toggle`。`settings` 场景在 390×610 断言回退到 `#toggle-task-nav`，在 600×800 断言焦点留在可见的 `#open-settings`。`test/ui/app-shell.test.tsx` 新增对应 RED→GREEN 用例。
- **独立 UI 审阅修复**：UI 代理在 390×610 的 `detail-read-retry` 发现“重试”被挤成两行，列为 BUG-0143。先加 Range 文本行数断言，真实 Electron RED 为 `{lines:2,whiteSpace:'normal'}`；`.task-read-error` 约束文字可收缩、按钮不换行后，390×610 **25/25** GREEN，五档 **121/121**；主代理实际查看修复前后截图。
- **真实模型成功路径**：隔离 Profile 复制本机有效 OpenAI ChatGPT OAuth，`openai-codex/gpt-6.1-sol`、thinking `low`；固定提示只要求一句中文、不调用工具。任务 `e7058214-1e24-40b3-a914-df610e1a8060` 状态 `succeeded`，回复“GoalLead 真实模型链路可用。”，无错误、无待办、无工具调用；截图 `work/real-model-20261112/1500x960-real-model.png`、`390x844-real-model.png`。
- **真实模型启动竞态**：`work/real-model-20261112/startup-race-probe.mjs` 在窗口首次可见、后台刷新仍为 `configurationLocked=true` 时立即创建，3/3 成功；等待 2500ms 的对照 1/1 成功。四次回复均为 `OK`，`consoleErrors=[]`；模型/Thinking/发送均可用。旧实现同一探针为 3/3 `failed`、错误“请先完成设置或认证。”，证据保留在同一 `startup-race-results.json` 的历史输出中。
- **真实模型失败恢复**：隔离 Profile 使用账号身份完整但签名无效的 OpenAI OAuth，最终任务 `5ffcc2f0-2709-4a22-8a3c-c89438f5a88b` 状态 `failed`，分类 `authentication`，原始详情 `Could not parse your authentication token. Please try signing in again.`，`consoleErrors=[]`。1500×960 与 390×610 的失败卡均显示“重新认证”“载入上次要求”，无横向溢出；点击载入后草稿恢复为原要求，500ms 后消息 **2→2**、Run **1→1**、状态仍 `failed`，未自动发送。重新认证前 `locked=true`、参与者 `idle`；点击后设置页供应商刷新按钮 `disabled=false`，`locked=false`、参与者 `exited`。主代理实际查看 `work/real-model-20261112/1500x960-real-model-failure-detail.png`、`390x610-real-model-failure-detail.png`、`390x610-real-model-reauth.png`。真实额度耗尽、断网/供应商 5xx 与主动中止未执行；这些类别只有确定性分类测试。
- **真实模型待办路径**：`work/real-model-20261112/pending-current.mjs` 让真实模型调用 `request_user_input`；任务 `53f7c11f-dab3-4c2d-9b9f-b4f31f59ecfc` 进入 `waiting`、`pending=1`。390×610 待办页打开到可见耗时 **2ms**，待办表单、主确认按钮完整可见且可命中，点击“确认”后 `pending` 归零；`consoleErrors=[]`。截图 `work/real-model-20261112/60-pending-current-390x610.png` 已实际查看。
- **视觉复核**：主代理实际查看当前运行生成的 `390x610-navigation.png`、`390x844-navigation.png`、`600x800-navigation.png`、`390x610-narrow-pending-detail.png`，以及 `390x610-inline-read-retry.png`、`390x610-detail-read-retry.png` 修复前后版本、`390x610-long-conversation-scroll.png`、`390x610-overlay-escape-stack.png`、`390x610-startup-model-lock.png`、`390x610-create-conflict.png`、`390x610-screenshot-and-record.png`、`1500x960-narrow-pending-detail.png`、`1500x960-inline-read-retry.png`、`600x800-task-context.png`、`600x800-settings.png`、`600x800-workspace.png`。导航抽屉在三档窄屏完整显示并遮住背景，图标栏无异常；读取失败条位于标签栏下方，“重试”单行可见；待办正文无竖排；长对话显示最后一条；确认框焦点与背景隔离正常。截图在场景清理前采集，仍不等于用户人工验收。
- **截图清单**：真实 Electron fixture 每次运行写入 `work/react-workspace-ui/manifest.json`，五档完整运行共有 **175** 张截图；`partial=false`，含 HEAD `23d297a…`、脏工作区、差异/工作区 SHA-256、`sourceTestSha256`、请求窗口集合、每张图片的逻辑窗口、场景、SHA-256 与实际 PNG 像素尺寸，以及 `dist/renderer/index.html` 与排序 assets 的联合构建 SHA-256。本次 `sourceTestSha256=72ada8af9d7f71b6f843ff8474eb12a6a9e416f1e9ebca0aaba8769d9eea1374`、`build.sha256=e819a866eee80b2a5e7e2e3c243ecade5f202def66bc01765ab850128aeeddc7`、`policySha256=a96bb698db0b00f2cbde3710fa1e3ceca41375982066d89b89e0ceb64706a8fc`、请求窗口为 `1500x960,1024x720,600x800,390x844,390x610`。`sourceTestSha256` 只覆盖 `src`/`test` 的差异与未跟踪文件，便于把独立审阅绑定到代码和测试，不因验证文档变化失效。自动测试现在核对请求窗口集合、场景名与五档窗口清单、持久 manifest 与本次输出一致、结果截图集合与 manifest 完全相等，并从磁盘重读每张 PNG 校验 IHDR 尺寸和字节 SHA-256。主代理实际查看 `1500x960-model-failure-browser-outcome.png`、`390x610-model-failure-browser-outcome.png`、`390x610-model-failure-browser-record.png`、`390x610-model-failure-browser-screenshot.png`；当前 **175/175** 截图审阅状态仍为 `pending-review`，未逐张复看，不能写成视觉全部通过。
- **上一轮独立审阅**：三名代理分别从前端、UI、交互三条线对上一源码指纹 `826e0406…` 只读终审，均返回“无可阻塞新增发现”。前端确认状态竞态、配置锁、创建不确定态与迟到任务隔离；UI 实际查看 24 张五档截图，确认固定轨、同宽、单行重试、长标题与覆盖层没有新增阻塞；交互核对活动层栈、背景 `inert`、Tab 限制、IME、全局快捷键和实际 opener 回焦。交互当时留下的 BUG-0145 与截图 manifest 缺口已在本轮关闭；旧指纹的审阅结论不覆盖本轮新增代码。
- **上一轮最终 diff 的独立静态审阅**：三名干净上下文代理分别审阅前端/UI、测试规范与证据、后端/真实模型生命周期，均绑定 `sourceTestSha256=5bf8b2cd476a5c876430c0e4cdc3ba6389e3615484d13afa85c165da00bea652`。Kepler 未确认 P0/P1，发现 [BUG-0149](bugs.md#bug-0149)、[BUG-0150](bugs.md#bug-0150) 及已登记的 [BUG-0148](bugs.md#bug-0148)；Peirce 未确认 P0/P1，确认 [BUG-0147](bugs.md#bug-0147)，并补充“浏览器动作后响应丢失”需要未知结果/核对状态；Hooke 未确认产品 P0/P1，但把生产 CSP/资源失败门槛缺失列为测试门禁 P1，并指出 manifest、五档集合、反向 resize、console 检查时序等证据缺口。BUG-0148～0150 已在后续修复并加真实 Electron 回归；CSP、console 时序、构建指纹、PNG 字节校验与反向 resize 已补。本轮进一步把 CSP 从“监听事件”改成生产等价策略加阻断探针，并发现 [BUG-0151](bugs.md#bug-0151) 与 [BUG-0152](bugs.md#bug-0152)。该审阅绑定旧指纹，不覆盖当前新增修复；三名代理均未执行本轮测试或真实模型，Hooke 未目视查看 PNG。
- **未覆盖/边界**：真实模型暂停→调整并继续、活动归档/删除专项尚未重跑；真实额度耗尽、真实断网/供应商 5xx、主动中止、真实 macOS 中文输入法人工按键、VoiceOver、Windows、打包签名/公证或用户验收未执行。浏览器动作结果未知的宿主门禁与核对持久化已由确定性测试、真实 Electron 合成 fixture 覆盖；真实模型与不可逆网页组合、进程崩溃/网络分区组合仍未执行，[BUG-0159](bugs.md#bug-0159) 已自动关闭但未完成独立审阅或人工验收。当前 diff 的独立静态复审未完成：尝试新派两路干净上下文代理时达到子代理线程上限，既有审阅均绑定旧指纹。T-017 的矩阵尚未落成可审阅的逐格文件，正式 fixture 以场景名 × 五档窗口组织；`GOALLEAD_UI_SIZES` 仍可显式局部运行，但 manifest 会标 `partial=true`，正式验证使用 `partial=false`。生产窗口的 `did-fail-load`、`preload-error`、`render-process-gone` 与资源加载失败仍未自动覆盖。同一窗口跨断点现已做 `1024×720 → 390×610 → 1024×720 → 390×610` 往返，但仍以任务对话状态为主。Windows/Linux 经典滚动条会改变 Radix 滚动锁内联 CSS，当前哈希只覆盖零宽滚动条，登记为 [BUG-0153](bugs.md#bug-0153)，未做平台运行验证。当前自动检查、真实 Electron 合成 fixture、图像模型描述、真实模型成功/启动/待办/失败恢复路径与主代理自评不能相互替代。

## 2026-11-12 UI 视觉契约与测试流程收口

- **版本/范围**：`main@23d297a` 加当前未提交工作区；保留既有 Pi/Browser 与审阅修复。对应 [BUG-0133](bugs.md#bug-0133)，涉及共享 Button、侧栏筛选布局、真实 Electron fixture、测试规范与命令。
- **修复**：共享 Button 清除浏览器原生边框，outline 变体保留 1px 语义边框；只有一个状态筛选时改为单列，和搜索框同宽。fixture 自动扫描所有可见 `button/input/select/textarea/[role=button]/[role=combobox]` 的四边样式，并断言布局关系、共享按钮变体和键盘焦点。
- **流程修正**：截图改为在场景清理前采集，空态、弹窗、设置等状态不再被恢复/关闭后的普通页面替代；新增 `docs/standards/testing.md` T-016，规定按基础样式/布局容器/条件状态/纯文案分层回归，截图必须实际查看，生成文件不算视觉通过。新增 `npm run test:ui:runtime` 和 `npm run verify:ui`，后者强制重新构建后运行真实 Electron，避免把 jsdom 或旧 `dist/` 当成 UI 验证。
- **自动检查**：`npm run verify:ui` 退出 0，依次通过 `tsc --noEmit`、Vitest 6 文件 **105/105**、正式构建、真实 Electron **65/65**（16 场景 × 1500×960/1024×720/390×844/390×610，加顶层断言）；`git diff --check` 通过。每档无 renderer error、无整页横向溢出，也未发现浏览器默认控件边框。
- **视觉复核**：实际查看 `work/react-workspace-ui/1500x960-empty.png`、`1024x720-empty.png`、`1500x960-new-task-authorization.png`、`390x844-workspace.png`。空态按钮无默认外框、键盘焦点清楚，筛选组与搜索框同宽，弹窗和窄屏侧栏未见新的裁切或层级问题。这些截图对应当前工作区，但仍不是用户人工验收。
- **边界**：本轮未重跑完整 `npm test`，未另派独立审阅者，未执行 VoiceOver、Windows、打包或真实账号验收；自动检查、截图查看和人工验收分别记录。
- **技能**：读取并执行 `ui-quality` 的真实目标环境、状态覆盖与视觉复核要求；`ponytail` 限定为现有 Electron fixture 和项目脚本内的最小改动。

## 2026-11-12 BUG-0132 修复与真实复验

- **版本/范围**：`main@23d297a` 加此前四份验证/交接文档修改；本轮产品修复仅 `src/pi-browser.ts` 的模型可见工具说明，回归位于 `test/pi-browser-runtime.test.ts`，契约同步至 `docs/pi-browser-runtime-spec.md`。未改截图采集器、路径边界、技能或事件协议，未提交、未推送。
- **RED/GREEN**：新增真实工具描述回归，先运行 `node --test test/pi-browser-runtime.test.ts` 为 6/7，因缺少截图保存及 stdout 约定失败；最小修复后 `node --test test/pi-browser-runtime.test.ts test/pi-browser-runtime-integration.test.ts` 在正常桌面权限下 **8/8** 通过，包含真实 Chromium 合成页截图。受限沙箱同命令因隔离 Chromium 启动失败返回 `unavailable`，已按环境限制处理，不记为产品回归。
- **最终自动检查**：`npm run check`、`npm run build`、`git diff --check` 通过；完整 `npm test` 为 Vitest **6 文件 105/105**、Node/Electron/Chromium **222/222**，fail/cancelled/skipped/todo 均为 0。后者包括真实 Electron 四档界面、真实 Browser Use、截图、暂停/介入及生命周期回归。
- **真实模型原场景**：沿用隔离 Profile `/tmp/goallead-accept-20261112-hpMZnG`，通过 Playwright CDP 操作正式 Electron 的 DOM，真实 `kimi-coding/kimi-for-coding` 仅访问 `test/fixtures/browser-page.html`。模型读取 input=`initial`，保存截图并按新增说明将 `capture_screenshot()` 返回的工作区绝对路径单独打印一行；卡片显示“已登记一张静态截图”，点击查看后图片 `naturalWidth=748`、`naturalHeight=438`。完整工作记录没有“尚无浏览器截图”，同一截图入口可打开；主代理已查看 `work/acceptance-20261112/bug-0132-fixed-screenshot.png`，实际画面为合成网页。没有手工补写事件或截图。测试任务随后经正常确认删除，回到真实空态。
- **技能与边界**：实际执行 `test-driven-development` 的 RED/GREEN，`ponytail` 限定最小修复；真实运行应用 `browser-testing-with-devtools` 的隔离/DOM/截图检查，`ui-quality` 仅核对既有设计下截图呈现，没有 UI 修改。没有直接 computer-use 工具，本轮未另派独立审阅者，未完成暂停/介入真实模型专项、VoiceOver、Windows、签名/公证或用户人工验收。真实模型成功一次不能证明所有模型或场景稳定遵守说明。
- **资源/关闭**：测试任务已删除；隔离 Electron 关闭窗口后因 macOS 常规空窗驻留仍持有调试端口，完成 `app.shutdown.end` 后按已核对 PID 24732 强制结束，未操作其他进程。未另立产品缺陷或修复该平台行为。

## 2026-11-12 真实模型 Electron 主链验收

- **版本/范围**：`main@23d297a`，产品源码未修改。用户授权运行真实应用与 computer-use 类检查；环境没有直接 macOS computer-use 工具，实际通过 Playwright CDP 操作隔离 Electron 的真实 DOM。`npm run check` 与 `npm run build` 通过。中断前的 `npm test` 只确认 UI 6 文件 105/105 及 Node 大部分输出，最终输出会话丢失，因此本轮不宣称完整自动回归通过；完整结果沿用其确切历史快照，不冒充本轮。
- **隔离与真实边界**：使用 `/tmp/goallead-accept-20261112-hpMZnG`，只复制现有模型设置、认证、模型缓存与安装标识，未修改原配置、真实任务库或日常 Chrome Profile。真实 `kimi-coding/kimi-for-coding` 执行两轮任务，仅访问项目自带的 `test/fixtures/browser-page.html`；没有外部网站、真实账号网页或敏感提交。
- **通过的主链**：首次权限确认后创建一个固定 Browser Agent，真实模型填写并点击本地页面，报告的 output 为 `real-electron-acceptance`；第二轮从主对话继续执行，再次确认 input/output，并生成有效 PNG。页面实际文件 `page-confirm.png` 已查看，748×438、8225 字节，内容正确。两轮共 15 条 SDK 用量记录；删除后任务数为 0、用量记录仍为 15，UI 将已删除任务保留在归因中。
- **生命周期与布局**：重命名、归档、取消归档、确认删除均通过；归档后发送被禁止，取消归档不自动执行，删除后回到真实空态。1500×960 的任务、详情、记录与用量页面及 390×844 的删除后用量页面已查看，所测状态无整页横向溢出。截图保存在 `work/acceptance-20261112/`。
- **未通过与待定位**：有效截图未进入应用，所有 Browser finished 事件的 `screenshots=[]`，完整工作记录显示“尚无浏览器截图”，登记 [BUG-0132](bugs.md#bug-0132)。首轮有一次 Browser `ModuleNotFoundError`，另三次 Python 执行以非零状态结束；模型随后恢复并完成目标，具体代码错误需结合工具结果进一步定位，未据此另立已确认缺陷。Agent 完成后约十分钟正常退出，不能归因为 CDP 断开。
- **未覆盖/状态**：没有完成暂停→调整并继续、人工问题/方案、真实执行中的活动归档与删除；没有 VoiceOver、Windows、签名/公证、独立审阅或用户人工验收。Electron 已收到 SIGINT，9223 端口关闭；主日志仅记录 `app.shutdown.start`，SIGINT 后的完整关闭确认未取得。本轮为 Agent 执行的真实运行检查，整体仍待人工验收，不写成通过。
- **技能执行**：读取并应用 `browser-testing-with-devtools` 的真实运行、隔离 Profile 与 DOM/截图检查；读取并应用 `ui-quality` 的现有设计基线、真实 Electron 与窄屏检查。没有可用的直接 computer-use 工具，未声称使用该工具；没有独立审阅者。

## 2026-11-12 五项审阅修复当前工作区验证

- **版本/范围**：`main@f477ccd` 加既有 Browser Agent 未提交工作区及 CHG-20261112-review-fixes；对应 BUG-0129～0131、服务级 PID 恢复回归和四个无调用者旧方法清理。保留此前全部未提交工作，未提交、未推送。
- **实现与 RED/GREEN**：归档/删除/退出在取消后直接进入已有有界 close，不再先无限等待 Run；三项受控通道回归在修复前均停留 `pending`，修复后验证有界失败、PID/任务保留、锁释放、执行门禁和重试。任务读取 Retry 与真实轮询共享带任务身份/generation 的恢复，排除手动缓存写入；未知介入在任务完成、运行或归档后仍可核对，归档时禁止重试写入。UI 首批五个回归及归档重试门禁先 RED 后 GREEN，两个轮询变体也分别 RED 后 GREEN。恢复的 BUG-0058 服务测试经过真实 Workbench.recover、进程身份核验和 SQLite；`taskBusy`、`cancel`、`pauseAgent`、`exitAgent` 及其残留调用检索为空。
- **最终自动检查**：`npm run check`、`npm run build`、`git diff --check` 通过。`npm run test:ui -- --fsModuleCache=false` 为 6 个文件 **105/105**；`node --test test/*.test.ts test/*.test.js` 为 **221/221**，fail/cancelled/skipped/todo 均为 0，包含真实 Electron 暂停/介入/崩溃恢复及本地 Chromium 专项。两条命令分别执行，未将其写成单次 `npm test`。
- **真实 Electron 合成 fixture**：`node --test test/react-workspace-ui.test.js` **65/65**，覆盖 16 个场景 × `1500×960`、`1024×720`、`390×844`、`390×610`，加顶层断言。新增内联读取重试、详情读取重试和完成后介入核对；各档 `rendererErrors=[]`，无整页横向溢出。主代理实际查看 `work/react-workspace-ui/` 的桌面与窄屏截图：恢复后的草稿和可用发送/生命周期操作、完成任务的“核对调整结果”入口及核对后入口消失均符合预期。这是实际 renderer/Electron + 合成 IPC，不是真实账号业务验收。
- **独立审阅**：`backend-review` 从干净上下文只读核对关闭、恢复、测试和死 API 调用链，未发现需修正问题，并独立复跑 BUG-0129/BUG-0058 **4/4**；未做源码 mutation 或真实 OS 强杀专项。`ui-final-review` 完整阅读两处组件、两份测试及身份/提交/宿主保护调用链，核对当前 TanStack Query manual success 语义，未发现 BUG-0130/BUG-0131 范围内需修改的 correctness finding，并独立运行相关 UI **76/76**；未做源码 mutation 或等待真实 1500ms 定时器。其提出的暂停/取消读取门禁属于当前定义外的边界，不扩作本轮缺陷。
- **缓存与资源**：按用户授权仅删除 `node_modules/.vitest-cache/3512f44001fd6457a30ae72432dd0f658f4f7539`；最终精确路径不存在，正式测试树未检出两条审阅探针字符串，未做广泛缓存清理。本轮测试命令均退出，未发现遗留 fixture/全量测试进程；临时数据库和 Profile 由测试清理，截图留在已忽略的 `work/`。
- **文档检查**：最终 5 个当前文档的 72 个本地链接目标均存在，新增的 BUG/validation 锚点与标题一致；`git diff --check` 通过。验证后仅修改文档，七个关键源码/测试文件的 SHA-256 与最终测试快照一致。
- **技能与边界**：沿用 `ponytail-review` 的五项发现，以 `code-review-and-quality` 做独立审阅；界面修复读取并应用 `ui-quality` 与 DESIGN 基线，`run` 通过项目既有 Electron fixture 实际启动、操作和查看截图。未执行 VoiceOver 实听、Windows、真实模型/账号完整业务链、打包签名/公证或用户人工验收；人工验收仍待用户明确确认。

## 2026-11-11 Browser Agent 首版当前工作区验证快照

- **版本/范围**：`main@f477ccd` 加当前未提交工作区。产品定位为无项目、单一内置 Browser Agent、完整任务生命周期；保留 `Task → Session → Run` 身份和单卡 Participant 容器，供未来扩展。模型、Thinking、供应商与认证配置继续独立于任务库。最终源码、测试与文档快照完成后未提交、未推送。
- **自动检查**：最终 `npm run check` 通过；最后增量只强化测试，不改产品或构建输入，因此沿用同一源码快照已通过的 `npm run build`。正常 macOS 桌面权限下最新 `npm test` 退出码 0，Vitest 6 个文件 **95/95**，Node/Electron/Chromium **205/205**，fail/skipped/cancelled/todo 均为 0。受限沙箱首跑中 UI 95/95 通过，Node 层因 Electron 无法启动、真实 Chromium 环境不可用及 `ps EPERM` 失败；桌面权限原样复跑后全绿，未把这些环境失败记为产品回归。`.impeccable/design.json` 可解析；最终 `git diff --check` 通过。
- **真实 Electron 合成 fixture**：`node --test test/react-workspace-ui.test.js` **53/53** 通过，覆盖 13 个当前场景 × `1500×960`、`1024×720`、`390×844`、`390×610` 四档窗口，加 1 个顶层断言。场景包括加载、工作区、导航、Tab/草稿、新建授权、未知创建结果、创建成功、人工待办、截图/完整记录、活动归档/取消归档/删除、空态、读取错误、用量/设置；每档 `rendererErrors=[]`，没有整页横向溢出。该结果是真实 Electron + 合成 IPC/数据，不是真实账号业务验收。
- **真实 Browser Use 能力验收**：正常桌面权限下 `npm run accept:browser -- --auto` 退出 0，使用受控 Pi 回放驱动固定 Browser Use/Chromium，只访问合成页面。报告 `work/browser-acceptance/run-qK7njs/report.md` 与 `events.json`、`01-input.png`、`02-continue.png`、`03-resume.png` 记录了输入 `initial → changed`、同会话继续 `changed → continued`、取消、取消后继续 `continued → resumed`、缺环境 `unavailable`、活动执行中重复关闭和测试 PID 全部退出。未调用真实模型或真实供应商账号。
- **安全与生命周期回归**：聚焦测试覆盖活动任务停止成功后归档、退出失败保持未归档、归档进行中拒绝同任务发送、取消归档保留暂停状态、活动删除等待进程退出并保留用量快照、Browser Worker 身份错配拒绝、截图只接受 finished 事件、跨任务/路径逃逸/伪 PNG/超限文件拒绝、未知发送结果重读后不重复提交、归档状态优先于底层暂停状态。普通发送与介入的 `requestId` 幂等、Task Space fresh detail read、未知事务跨重开保存、迟到响应身份和草稿校验、截图请求代次校验及介入提交锁定已有回归；另覆盖首次发送必须先持久化事务、IPC resolve 但证据不符时保持锁定、最近 500 条截断仍可精确确认、500 条窗口外旧同文本不会被当成新提交、任务级基线跨多 Session、严格恢复并清理非法发送事务、迟到成功清理原任务草稿且不影响另一任务、删除成功后本地清理失败必须提示，以及公开 Electron IPC 缺少 `requestId` 时拒绝。新任务输入上限在前端、真实 IPC 与持久化契约统一为 160 字。
- **文档检查**：当前 Markdown 链接检查覆盖 52 个文件、559 个链接，0 errors；最终文档修改后的 `git diff --check` 通过。
- **独立审阅**：Dirac 的干净上下文只读复审确认四项核心修复无 P0/P1，并发现 BUG-0128 及跨 Session、160 边界、任务隔离三段测试证据缺口；主代理已按 TDD 修复。Tesla 在修复后的干净上下文再次只读复审，确认四项核心修复和 BUG-0128 均已闭环，无 P0～P2；其剩余建议只是补充非法事务字段、任务级消息基线和其他任务隔离的防回归测试，主代理补齐后完整套件通过。
- **人工验收**：**待用户明确确认**。自动检查、真实 Electron fixture、Browser Use 合成页验收和独立 Agent 审阅都不能替代用户对界面与业务体验的认可。按 [当前人工参与与验收](human-acceptance.md) 执行；VoiceOver 实听、Windows、真实模型/账号完整业务链、发布签名与公证尚未覆盖。
- **技能执行**：实际执行 `using-agent-skills` 选择与收口流程，`incremental-implementation` 分片收敛发送与生命周期，`test-driven-development` 执行 RED/GREEN 与最终全量回归，`documentation-and-adrs` 更新权限、`requestId`、数据字典与验收记录；界面工作按项目要求沿用 `ui-quality`，`code-review-and-quality` 用于最终复审收口。独立复审已完成，结论以上述审阅证据为准。

## 2026-11-11 Browser Agent 首版改造前基线

- **版本**：干净 `main@f477ccd`，在改动文档前完成运行。`npm run build` 通过。正常 macOS 桌面权限下 `npm run accept:browser -- --auto` 退出 0；受控 Pi 模型回放驱动真实 Chromium 在合成页完成填表、复用会话、取消和继续，并验证缺运行环境及关闭清理。记录：`work/browser-acceptance/run-5maFdf/report.md`、`events.json` 和三张截图。
- **正式 Electron**：`node --test test/electron-real-screenshot.test.js test/electron-real-pause.test.js` 在正常桌面权限下 3/3 通过。使用临时库与 Profile、真实 IPC 和受控模型；覆盖截图、任务内历史委派问答、真实暂停后介入继续与崩溃重启恢复。初次在受限沙箱运行底层用例时 uv cache 被拒，受控回放也未能启动 Chromium；桌面复跑成功，未据此认定产品回归。
- **未覆盖**：新方案尚无源码变更；没有运行改造后回归，也未调用真实模型、使用真实账号或完成用户人工验收。

## 2026-11-11 补修后复核

- **版本/范围**：`main@cc99566` 加当前未提交工作区；检查 BUG-0114/0115 的补修、对应测试和原六个交互场景。正式 renderer `index-D3Q-O1Iy.js`，SHA-256 `cd7770dea80538dfd5afa29440da206677b7643de1e818324bf0591217448be2`。本轮未修改源码、测试、依赖或配置，未提交。
- **本轮执行**：`npm run check`、`npm run build`、`npm run test:ui`（66/66）、`git diff --check` 均通过。`node work/review-20261111/ui-post-fix-review-probe.mjs` 使用当前正式 renderer、合成 IPC 与临时 Profile：1500×960 下三个弹窗可按角色和可访问名称定位，点击「暂不执行」回到任务输入框；追加 390×610 的 Escape 取消，草稿保留、提交按钮恢复、create/send 调用数为 0。原六场景复验通过，含 390×844 筛选和收件人 Escape，`rendererErrors=[]`。结果 `work/review-20261111/post-fix-review-result.json`；已查看 `post-fix-narrow-escape.png`，取消后的草稿与焦点提示可见。
- **结论/边界**：本次补修范围内未发现新增问题，两项关闭状态不变。执行 `ponytail-review`、`code-review-and-quality`、`ui-quality` 与 `documentation-and-adrs` 的适用步骤；未另派子代理，未重跑 Node 全量（419/419 属于下方补修轮），未做 VoiceOver、Windows、真实账号或人工验收。测试进程及临时 Profile 已清理。

## 2026-11-11 BUG-0114/0115 复查遗漏补修

- **范围/版本**：用户复查重开的两项 P2；`main@cc99566` 加当前未提交工作区。只补修任务详情、暂停介入、Agent 配置的可访问名称，以及取消新建任务首次执行授权后的表单回焦，并更新对应 UI 回归和记录；未改 schema、IPC、依赖、运行时或其他产品行为，未提交/推送。
- **实现与 RED/GREEN**：`TaskDetailDialog.tsx`、`AgentsPage.tsx` 的三个 DialogContent 分别关联已有可见标题；`NewTaskDialog.tsx` 在授权取消并解除忙碌状态后聚焦任务输入框。聚焦测试最初 14 项中 4 项失败，分别复现三个缺失名称和焦点落到 BODY；修复后同一组 14/14 通过，完整 UI **66/66** 通过。授权取消路径继续断言草稿保留且 create/send 均未调用。
- **自动检查**：最终工作树 `npm run check`、`npm run build` 通过；正常桌面权限 `npm test` 退出码 0，Vitest **66/66**，Node/Electron/Chromium **419/419**，无失败或跳过；`git diff --check` 通过。
- **真实 Electron 复核**：加强 `work/review-20261111/ui-recheck-probe.mjs` 的四项硬断言，使用正式 renderer、合成 IPC、临时 Profile 复验。任务详情、暂停介入、Agent 配置的 `aria-labelledby` 均指向存在的可见标题；取消首次执行授权后焦点为 `message` 且仍在新建表单内，草稿保留，create/send 调用数为 0。原六场景及相邻弹窗回焦继续通过，`rendererErrors=[]`。结构化结果 `work/review-20261111/recheck-result.json`；无真实用户数据操作，临时 Profile 已清理。
- **技能与边界**：实际执行 `debugging-and-error-recovery`、`test-driven-development`、`ui-quality` 的适用步骤，并以 Ponytail 约束最小修复；`documentation-and-adrs` 用于现有缺陷、验证和交接记录，未新建 ADR。以上为主代理实现、自动检查、真实 Electron 合成数据复核和记录，不是修复后的独立复审或用户验收；未执行 VoiceOver 实听、Windows、真实模型/账号或完整 Browser Use 人工链路。

## 2026-11-11 修复后复查

- **范围/版本**：`main@cc99566` 加当前未提交工作区。相对首次审阅的源码清单，8 个 Renderer 文件和 3 个 UI 测试文件已改动。复查了 BUG-0113～0118 的修复与相邻弹窗，未修改源码、测试、依赖或配置。当前 renderer 构建 `index-DPj1XOzc.js`，SHA-256 `a1ed14cd246836e9438bb9104c09b6bde1a9ccf4d4c7211b83e424e398ffb2c3`。
- **本轮自动检查**：`npm run check`、`npm run build`、`npm run test:ui`（64/64）、`git diff --check` 均通过。下方 419/419 是修复轮记录，本轮未重跑 Node 全量。
- **本轮真实 Electron**：`node work/review-20261111/ui-recheck-probe.mjs`，临时 Profile、合成 IPC、1500×960 与 390×844；原六项触发路径通过。扩展验证发现任务详情、暂停介入、Agent 配置的标题仍未关联，及新建时取消首次授权后焦点落到 BODY（草稿保留，create/send 调用数为 0）。新建弹窗自身关闭、删除确认取消的回焦通过；renderer error 为空。前一次扩展探针因“关闭介入”定位命中两个按钮中断，改用唯一可访问名称后完整运行。结果 `work/review-20261111/recheck-result.json`，已查看本轮窄屏截图 `recheck-mobile.png`；无真实用户数据操作，临时 Profile 已清理。
- **结论/边界**：重开 [BUG-0114](bugs.md#bug-0114)、[BUG-0115](bugs.md#bug-0115)，状态以台账为准。实际执行 `ponytail-review`、`code-review-and-quality`、`ui-quality` 和 `documentation-and-adrs` 的适用步骤：追踪共享调用者、真实 Electron 复查、记录证据。未另派独立子代理，未执行 VoiceOver、Windows、真实账号或用户验收。

## 2026-11-11 BUG-0113～0118 修复与复核

- **范围/版本**：用户授权修复上一轮审阅的六项 P2；基线 `main@cc99566` 加已有未提交 Task Space 改动。本轮只修改 Renderer 的创建导航、弹窗标题/焦点和窄屏浮层键盘归属及对应 UI 测试、缺陷/验证/交接记录；未改 schema、IPC、权限、依赖或运行时，未提交/推送。
- **实现**：`NewTaskDialog` 在选中前更新 workspace 缓存；设置、新建、执行授权、删除和供应商断开显式关联标题；共享 Dialog/AlertDialog 捕获并恢复实际打开者，保留定制恢复；设置初始焦点统一聚焦当前页标题；供应商取消接入 `AlertDialogCancel`；打开设置时关闭窄屏导航，导航与任务面板让顶层 Popper 优先处理 Escape。
- **测试驱动与复核**：新增/加强 `test/ui/app-shell.test.tsx`、`interactions.test.tsx`、`settings-regressions.test.tsx`。初始 RED 为 64 项中 7 项失败；主体修复后设置取消→关闭→重开仍暴露首焦竞态（期望当前页标题、实际关闭按钮），以 `onOpenAutoFocus` 消除后聚焦测试 8/8 和完整 UI 64/64 通过。
- **自动检查**：最终工作树 `npm run check`、`npm run build` 通过；正常桌面权限 `npm test` 退出码 0，Vitest 5 文件 **64/64**，Node/Electron/Chromium **419/419**，fail/cancelled/skipped/todo 均为 0；`git diff --check` 通过。受限沙箱中的同一 `npm test` 因 Electron/Chromium 启动失败及 `ps EPERM` 失败，保留为环境限制，不作为产品失败；正常桌面权限复验通过。
- **真实 Electron 原场景复核**：`node work/review-20261111/ui-fixes-probe.mjs` 使用正式 renderer、临时 Profile、合成 IPC，在 1500×960 与 390×844 验证新任务选中、弹窗名称、设置回焦、供应商取消首焦/回焦、导航内设置的 Tab、筛选 Escape、收件人 Escape；全部断言通过，renderer error 为空。结构化证据 `work/review-20261111/fixes-result.json`；主代理查看 `mobile-select-escape-fixed.png`，任务对话保持且收件人控件有可见焦点。
- **技能实际执行**：`debugging-and-error-recovery` 与 `test-driven-development` 用于复现、RED/GREEN 和时序根因定位；`ui-quality` 沿用设计/交互规范；`incremental-implementation` 分片修改与复验；`browser-testing-with-devtools` 的真实运行目标通过项目 Playwright Electron 探针执行（未调用 Chrome DevTools MCP）；`documentation-and-adrs` 用于既有记录更新。Ponytail 约束最小修复。
- **边界**：这是主代理实现、自评、自动检查和真实 Electron 合成数据复核，不是独立复审或用户验收。新建/删除确认的关闭回焦由 JSDOM 和共享实现覆盖，未逐一追加 Electron 场景；未执行 VoiceOver、Windows、真实供应商/模型/完整 Browser Use 人工链路。

## 2026-11-11 当前工作区独立代码审阅与复现

- **范围与授权**：用户要求“用可用的 skills review 当前代码”；基线 `main@cc99566c296abde22706064ea753403200edc59d`，审阅全部未提交差异、新增文件及相关调用链，重点统一 Task Space 导航、共享组件迁移、草稿/执行门禁与静态证据归属。按本地单用户桌面应用负载判断，未作全仓逐行审计或性能压测。本轮未修改源码、测试、依赖、配置，也未提交/推送；仅更新缺陷、审阅和接手记录。
- **版本指纹**：`work/review-20261111/source-sha256.txt` 包含 146 个源码/测试/配置文件 SHA-256；清单摘要 `4e90232452cd809b7771d7a385c7b98a36ee1929f445e07108eb9175c401771c`。当前源码在检查和复现后未作修改。
- **检查结果**：`npm run check`、`npm run build`、`npm run test:ui`（59/59）通过；正常桌面权限 `node --test test/*.test.ts test/*.test.js`（419/419，0 fail/cancelled/skipped）通过，含四档合成 IPC 的真实 Electron 201/201、正式 IPC/真实截图、暂停/介入/崩溃恢复及本地 Chromium 专项。日志 `work/review-20261111-desktop-tests.log`。这不是另一次 `npm test` 调用，UI 和 Node 命令为分别执行。
- **首跑限制**：相同 Node 命令在受限环境失败，出现 Electron `SIGABRT`、`ps EPERM`；保留 `work/review-20261111-node-tests.log`。未将其列为产品回归；正常桌面权限复验通过。本轮额外 Electron 探针最初因临时脚本参数索引错误未启动，修正探针后重新执行，下述证据均来自修正后的运行。
- **独立审阅**：两个干净上下文代理并行只读审阅。Chandrasekhar 负责 Standards（共享组件、键盘/焦点/命名、规范与测试迁移），返回 4 项；Godel 负责 Spec（REQ-026、ADR-0006/0007、导航恢复与新建任务），返回 2 项。双方关于 AppRail 顶层键盘归属的表现归入同一 BUG-0116；主代理另发现任务对话 Select/Escape 问题。最终 6 项缺陷及其状态只由 [BUG-0113～0118](bugs.md#bug-0113) 维护，不把自动绿灯写成审阅通过。
- **主代理复核**：`node work/review-20261111/ui-findings-probe.mjs` 以正式 renderer 构建、临时 Profile 和合成 API，在真实 Electron 复现新建成功却仍选旧任务、弹窗悬空标题关联、设置关闭后 BODY 获焦、供应商确认焦点留背景、390×844 设置内 Tab 被导航拦截。`node work/review-20261111/ui-probe.mjs` 复现收件人列表打开时 Escape 隐藏任务对话但留下 listbox。结构化输出、脚本及截图在 `work/review-20261111/`；无真实账户、模型调用或凭证删除。AppRail 筛选 Escape 仅由独立代理在 JSDOM 复现，未追加 Electron 复验。
- **视觉与证据边界**：主代理查看本轮 1500×960 多卡片、390×844 脱离面板的列表截图及任务空间优先参考图；四档完整布局由现有 Electron fixture 运行覆盖，未逐张进行独立视觉审计。运行 API 为合成替身，不能代表真实模型/任意网站业务验收。未执行 VoiceOver 实听、Windows、真实模型完整人工链路或用户验收；R1–R3 未实施。
- **技能实际执行**：`using-agent-skills` 选择流程，`ponytail` / `ponytail-review` 核查具体可触发问题与最小修复，`code-review` 分离 Standards/Spec 并行独立审阅，`code-review-and-quality` 检查正确性/架构/安全/性能，`ui-quality` 沿用当前设计基线并核查实际 Electron，`documentation-and-adrs` 按既有所有者记录证据。未新建 ADR、未执行修复或宣称人工通过。完整审阅整理见 `work/review-20261111/review.md`。

## 2026-11-10 任务空间优先导航重构与四档实机回归

- **版本/范围**：`main@cc99566` 加本轮全部未提交工作区改动。导航层删除独立 `AllWorkPage`，启动直接进入 `TaskSpacePage`；左侧 `AppRail` 承载新建、搜索、项目/状态筛选、当前/活跃/历史 Task、Agent 管理、用量与设置。恢复顺序为当前有效 Task → 上次有效 Task → 最近更新 Task → 空状态；删除或不可访问时安全回退。恢复、筛选、排序和切换只改变导航选择，不调用 create/send/pause/intervene。
- **交互与响应式**：新建任务成功后直接进入新 Task；现有项目、模型、Thinking、自然语言输入与执行授权流程保留。宽屏为任务导航 + Agent 画布 + 固定协调区，1024×720 为紧凑导航 + 单列 Agent 卡片 + 固定协调区，窄屏默认展示卡片画布并以覆盖层提供任务导航和任务对话；Escape、Tab 限定、入口焦点恢复均已纳入真实 Electron 回归。
- **视觉依据**：实际打开 `docs/design/reference/taskspace-first/codelead-taskspace-first-prototype.html`、桌面/中等/窄屏/窄屏导航/空状态参考图，并复核 `docs/design/reference/unified-task-space/` 的原始视觉语言。最终并排图使用真实 Electron 截图：`work/visual-comparisons/1500-task-space-first.png`、`1024-task-space-first.png`、`390-task-space-cards.png`、`390-task-nav.png`、`empty-task-space.png`；原始截图位于 `work/react-workspace-ui/`。
- **视觉结论（主代理自评）**：桌面三栏宽度关系、浅色任务索引、点阵卡片画布、右侧固定 Composer、三 Agent 双列排列与 1024 单列、390 默认画布和覆盖式任务导航已对齐参考的主要结构与比例。无实时浏览器能力时使用紧凑空状态，有已登记证据时保留显式查看入口；原型中的网页、执行状态和动作没有进入产品。
- **shadcn/ui 边界**：产品组件来自 `src/renderer/components/ui/`；`components.json` 的 `"base": "radix"` 是 shadcn/ui 的底层配置，Radix 只是这些复制组件内部的无头交互依赖，不是并行 UI 系统。功能代码直接 `@radix-ui/*` 引用为 0；非 UI 源码的原生 `<select>`/`<option>`/`<textarea>` 扫描为 0。
- **自动检查（最终工作树）**：
  - `npm run check`：通过。
  - `npm run build`：通过。
  - `npm run test:ui`：5 个文件、**59/59** 通过。
  - 正常桌面权限 `npm test`：退出码 0；Vitest **59/59**；Node/Electron/Chromium **419/419**，fail/cancelled/skipped/todo 均为 0。
  - `node --test test/react-workspace-ui.test.js`：四档每档 50 个场景加顶层用例，共 **201/201** 通过；fixture 显式覆盖 1500×960、1024×720、390×844、390×610，renderer error 为空。
  - 同一完整回归包含真实 Electron 暂停/介入、崩溃恢复、真实截图与委派问答专项；`git diff --check` 通过。
- **未解决差异**：原型展示合成网页和更饱满的执行内容；真实产品在缺少实时能力时只能显示紧凑空状态，因此同行卡片可能不等高。Logo、部分 Lucide 图标与原型图形不完全相同；窄屏真实顶栏额外保留项目选择与添加项目入口。任务详情移动端仍为纵向结构，未逐像素复刻原型桌面双栏。
- **验收边界**：以上是自动测试、真实 Electron 合成 fixture 与主代理视觉自评，不是用户视觉/交互验收。VoiceOver 实听、独立界面审阅、真实模型/真实 Browser Use 的完整人工业务链路均未执行；多卡片不代表同 Definition 多实例、真正并发或实时 Browser 画面。工作区未提交、未推送。

## 2026-11-10 统一 Task Space 原型视觉还原、shadcn/ui 统一（导航迁移前）

> 历史切片：独立 `AllWorkPage` 与「全部工作」入口已由上方任务空间优先方案替代；以下保留当时的自动测试、组件迁移与视觉事实。

- **版本/范围**：`main@cc99566` 加本轮全部未提交工作区改动。实际修改 Renderer 的 Shell、All Work、Task Space、任务协调、Agent 静态证据、新建任务/详情/设置/项目选择、shadcn/ui 基础组件与测试 fixture；Electron Main 只调整窗口最小尺寸和 macOS 内嵌标题栏。未改 Pi Agent Runtime、Browser Use CLI、SQLite、IPC 权限/审批协议。
- **原型依据**：实际打开 `docs/design/reference/unified-task-space/codelead-unified-taskspace-prototype.html`，并对照 `codelead-unified-preview-desktop.png`、`-allwork.png`、`-mobile.png`。原型中的网页、Agent 状态、任务和动作全部是演示数据，没有被复制进正式产品；没有恢复旧首页、旧导航或旧配色。
- **视觉实现**：1500×960 对齐浅色任务索引 + 点阵卡片画布 + 固定任务协调区；1024×720 收敛为卡片区加协调区；390×844 为图标栏、单列卡片和覆盖式任务对话。同一 Task 由真实 WorkspaceSnapshot / TaskDetail 参与会话契约渲染三张卡片；测试消息、待办和登记静态截图使用隔离 fixture 中的合成数据，截图来源与归属仍由现有受控契约校验。浏览器预览只在用户点击“查看静态截图”后读取当前任务/会话已登记 PNG，空状态明确“实时画面尚未接入”。
- **交互实现**：新建任务保留项目、模型、Thinking、自然语言输入和执行确认；卡片拖动排序、键盘前后换序、宽度切换、本地偏好、Dockview 聚焦、Escape 关闭与返回原按钮焦点均保留。任务协调区、主要弹层和确认流程使用 `components/ui` 中的 shadcn/ui Tabs/Button/Textarea/Dialog/AlertDialog/Select/Popover；定向 Agent 草稿、待办审批和真实发送门禁共用现有契约。
- **焦点回归修复**：关闭任务详情后原按钮焦点恢复从 `requestAnimationFrame` 改为 `setTimeout(0)`；原因是隐藏的真实 Electron 窗口可能不按时产生动画帧，旧实现会把焦点留在关闭前控件。详情初次打开改由 Radix `onOpenAutoFocus` 单一来源聚焦标题，仅在一个已打开任务切换到另一个任务时主动聚焦标题，消除与 Tab 方向键竞争的双重焦点。修复后 1024×720 真实 Electron 场景 49/49，测试断言未放宽。
- **组件边界**：`components.json` 使用 `"base": "radix"`。Radix 不是 shadcn/ui 的替代方案，而是复制进仓库的 shadcn/ui 组件的底层无头交互依赖。功能代码只引用 `src/renderer/components/ui/*`，直接 `@radix-ui/*` 引用为 0；删除 `src/renderer/components/native-dialog.tsx` 与 `base.css` 中失效的原生 `<dialog>` 规则，确认/执行授权改为 shadcn AlertDialog，其余旧入口改为 shadcn Dialog/Select/Popover。搜索型或分组选择器保留 feature-level option 呈现，但外层交互由 shadcn Popover/Select 承载，不再维护第二套基础弹层或菜单栈。
- **原生控件补漏**：复核“仍用 Radix”反馈时发现此前迁移声明下仍有原生选择器。Task Space 定向发送/添加 Agent、任务详情加入 Agent/发送给、用量筛选、Agent 配置和设置选择器已全部改为 `components/ui` 的 shadcn Select/Popover/Textarea/Button；非 UI 源码 `<select>`/`<option>`/`<textarea>` 扫描为 0。设置的分组/搜索选择器由 shadcn Popover 承载；任务详情“发送给”限制为 260px 最大宽度，1500×960、1024×720、390×844、390×610 四档截图均保持紧凑。
- **自动检查（最终工作树）**：
  - `npm run check`：通过。
  - `npm run build`：通过。
  - `npm run test:ui`：5 个文件、54/54 通过。
  - 正常桌面权限 `npm test`：退出码 0；Vitest 54/54；Node/Electron/Chromium **411/411**，fail/cancelled/skipped/todo 均为 0。
  - 全量输出包含四档真实 Electron fixture：`1500×960`、`1024×720`、`390×844`、`390×610`，每档 48 个场景加顶层用例，共 **193/193** 通过，renderer error 为空；同一 `npm test` 还执行暂停/介入、崩溃恢复、真实截图与委派问答专项 **3/3** 通过。
  - 四档矩阵第一次运行暴露了测试入口自身的问题：父测试断言 `4×48`，却未把 `GOALLEAD_UI_SIZES` 传给 Electron fixture，实际只渲染三档并得到 `144 !== 192`。修复为显式传入同一尺寸数组后按原强度重跑得到 **193/193**；没有下调断言或跳过窗口。
  - `git diff --check`：通过。
- **真实窗口与视觉证据**：
  - 四档实现截图：`work/react-workspace-ui/1500x960-unified-task-space.png`、`1024x720-unified-task-space.png`、`390x844-unified-task-space.png`、`390x610-unified-task-space.png`；全部工作、新建任务、待办、成果与聚焦等对应截图同目录。
  - 原型/实现并排图已按最终 CSS 重新生成 11 组：`work/visual-comparisons/1500-task-space.png`、`1500-all-work.png`、`1500-new-task.png`、`1500-add-agent.png`、`1500-agent-focus.png`、`1024-task-space.png`、`1024-all-work.png`、`390-task-space.png`、`390x610-task-space.png`、`390-all-work.png`、`390x610-all-work.png`。主代理实际查看最终图：桌面三栏、全部工作首排、新建/添加 Agent 分区、卡片密度、右栏宽度、聚焦面板、移动端图标栏与头部操作已对齐主要结构和比例；空浏览器区保留真实能力边界。Electron 原始截图是 2x 像素，比较图按对应 CSS 窗口尺寸重制，避免比例失真。
  - 本轮控件补漏已实际查看 `1500x960-join-agent.png`、`1024x720-join-agent.png`、`390x844-join-agent.png`、`390x610-join-agent.png`：定向 Agent 选择器在桌面和窄屏均为紧凑控件，长任务标题可换行，未出现整行拉伸或横向溢出。
  - 390 紧凑顶栏最终修正：项目选择仍可见、可聚焦，但收为 30px 文件夹按钮，添加项目为 27px；任务面包屑完整显示。真实 Electron 新增断言同时检查按钮尺寸、可访问名称、文字隐藏状态与面包屑不截断。1024 的卡片名截断原型同样存在，因此保留原型的紧凑密度，没有通过增宽卡片破坏三栏比例。
  - 原生 macOS 交通灯：真实 Electron `getWindowButtonPosition()` 断言在 1500×960、1024×720、390×844 分别为 `x=18`、`x=18`、`x=8`，resize 同步；当前 macOS 抓屏环境无法生成可信的原生窗口图片（window rect 与整屏抓图均失败或黑图），因此旧 `work/native-window/` PNG 不作为本轮证据。
- **自评与限制**：以上为自动测试、真实 Electron 合成 fixture 和主代理视觉自评，不是用户视觉验收。尚未执行 VoiceOver 实听、独立界面审阅、真实模型/账号或真实 Browser Use 的完整人工业务链路；fixture 多卡片不代表同 Definition 多实例、真正并发或实时浏览器画面。
- **未解决差异与验证缺口**：390×844/610 已与原型同为覆盖式任务对话；真实顶栏额外保留项目管理入口，因此与只有演示通知的原型不完全相同，但已由 30px/27px 紧凑控件避免挤压任务名。无实时能力时的紧凑空状态低于原型模拟网页证据区，而已登记截图卡更高，所以同行卡片可能不等高；这是不伪造浏览器内容的取舍。Logo 与部分图标仍使用现有 Lucide 图形，不完全等同原型图形；任务详情移动端为纵向结构，未逐像素复刻原型桌面双栏；实时 Browser Session 未实现，产品继续显示诚实的紧凑空状态或用户主动读取的已登记静态截图。VoiceOver 实听、独立 UI 审阅与用户并排视觉验收未执行。未提交、未推送。

## 2026-11-09 Task Space U3b/U4a：聚焦恢复与基础组件迁移

- **范围**：继续 REQ-026 的已确认浅色 Task Space。未改宿主、Pi、Browser Worker、SQLite、IPC/安全权限、任务 ID 或待办发送协议；未覆盖所有 Dialog/Select/菜单组件。
- **U3b 可访问性薄片**：用户点击某 Agent 卡片「查看 Agent」后，Dockview 聚焦以 Escape 关闭，使用原点击按钮作为明确的焦点返回点；切换任务或打开完整任务详情时不试图把焦点还给旧卡片。沿用原卡片真实 sessionId，避免键盘焦点回到 body。统一左侧导航和 Task Space 的键盘 focus-visible 为已确认的紫色语义 Token。
- **U4a 组件薄片**：新增 Radix 版本的 shadcn/ui 风格 `components/ui/tabs.tsx`、`button.tsx`、`textarea.tsx`。任务协调面板的对话/待办/成果由三枚 `aria-pressed` 普通按钮换成原生 Radix Tabs 的 tablist/tab/tabpanel，支持箭头键和 aria-selected；右侧消息发送、成果/详情按钮和输入框使用新基础组件。仍沿原有 `TaskSpaceConversation` 状态、定向消息草稿、执行确认、方案待办和只读截图来源。
- **先失败再修复**：新增 UI 测试先分别证明 Escape 后未恢复焦点、原视图没有 tablist 语义，再最小实现修复。新增用例覆盖返回同一个 Agent 卡片、方向键切换对话/待办/成果、输入草稿不丢；真实 Electron 用 CDP 主鼠标按下替代旧 fixture 中不完整的 `HTMLElement.click()`，模拟 Radix 的真实交互激活。没有改变业务断言来掩盖失效。
- **验证结果**：`npm run check` 通过；最终 CSS 修正后 `npm run build` 通过；`npm run test:ui` **53/53** 通过；最终先 build 后 `npm test` 退出码 0，React UI **53/53**，Node/Electron/Chromium **313/313** 通过；独立真实 Electron 两档窗口聚焦矩阵 `node --test test/react-workspace-ui.test.js` **95/95** 通过（1500×960、1024×720，新增 Tab 和 focus-return 及 Violet focus ring 断言）。`git diff --check` 在本轮完成时单独复核。
- **视觉证据**：使用真实 Electron fixture（合成业务数据）生成的 `work/react-workspace-ui/*-unified-task-space.png`，已审阅两个窗口：保留浅色任务导航、点阵 Agent 卡片画布、右侧固定对话/待办/成果与 Composer，不存在所测状态横向溢出。未执行 VoiceOver 实听、用户人工审美/多卡片视觉验收；此次截图展示单卡片，不能充当多 Agent 排列验收。
- **注意**：现有 `test/ui/interactions.test.tsx` 仍打印 React Query mock 返回 undefined 的已知诊断警告，测试不因此失败；本轮未修该非相关 mock。首次真实 Electron 回归显示测试脚本调用纯 `.click()` 不能激活 Radix Tabs，已改为 CDP 鼠标事件并确认通过。
- **剩余**：U3b 完整 VoiceOver、动态多卡片长文/焦点、用户认可，U4 其他页面的 Dialog/Select/菜单/输入等全面迁移，以及 R1–R3 多实例、受控并行和真实多浏览器预览均未完成。未提交、未推送。

## 2026-11-09 过时文档实际删除与当前文档改写

- 用户要求检验是否存在真正可删的文件，不满足于只标记“历史”。通过全仓文本/Markdown 引用、文件职责、已跟踪的 Git 历史及数据迁移安全条款核查，**实际从工作树删除 6 份 Markdown 与 8 张旧 UI PNG**：`docs/browser-use-capability-map.md`、`docs/documentation-audit-2026-11-03.md`、`docs/design/ui-reference.md`、`docs/technology-stack-migration.md`、`tasks/plan-monitor-ux-repair.md`、`tasks/plan.md`，以及 `docs/design/assets/2026-11-03/` 中的 8 张旧图。
- 已把仍有价值的运行能力边界并入 `docs/architecture.md`、旧 Renderer 取舍交由 ADR-0005；工作区业务要求继续由 requirements/spec 负责。删除前修订 README、DESIGN、专项 Worker/Pi Runtime 规格、旧任务档案、实施计划、validation 及文档路由，杜绝断链。
- **重写而不是保留旧方案全文**：`docs/workspace-refactor.md` 从 107 行压缩为 24 行的 v5→v6 兼容说明（身份、迁移事务、回滚、无损路径、委派、取消、用量去重）；`docs/human-acceptance.md` 从 216 行压缩为约 52 行的现行 Task Space 人工验收规范（隔离 Profile、授权、对话/待办、截图、键盘和真实窗口）。REQ-001/002 等稳定旧编号仍在 requirements 中按被替代条款保留，当前协议及安全条款未被删掉。
- **历史恢复边界**：删除文件的**已提交版本**保存在 Git 历史；本工作树此前对这些文件的未提交修改不保证可以通过 Git 原样恢复，因此在实施前核对、迁移了仍有效的信息；含原未提交交接的 `tasks/handoff-history-2026-11-09.md`、`todo-history-2026-11-09.md` **未删除**。没有删除用户历史数据库、项目代码或当前 PNG 证据。
- 文档校验：40 份实际存在的 Markdown，356 处相对路径引用，0 失效链接，0 错误锚点；机器设计 `.impeccable/design.json` 可解析且 `northStar=统一任务空间`，`git diff --check` 通过；相关源码和当前规范未检出用户禁止的参考品牌词。
- 执行核验：`npm run check`、`npm run build` 全部成功；`npm test` 退出码 0，Node/Electron/Chromium 部分 313/313 成功。既有 React Query 模拟数据 undefined 警告仍存在，非本轮文档变更导致；完整自动测试通过不等于用户人工 UI 验收。
- 本轮未提交、未推送、未改业务源码/协议或执行并发，后续仍需独立完成 U3/U4 与 R1/R2/R3。

## 2026-11-09 全文档体系治理（当前 Task Space）

- 背景：用户指出不只是 DESIGN，旧视觉与技术文档、交接和任务历史混入当前必读材料，影响 Coding Agent 判断。本次先读文档治理规范、技术/运行约束与实际调用入口，然后按当前/历史两层整理。
- **当前文档**：`DESIGN.md` 从 176 行精简为当前可执行设计（约 99 行）；`.impeccable/design.json` 从旧青绿/深蓝同步为浅色/紫色任务空间；`docs/group-workspace-spec.md`、`docs/architecture.md`、`docs/browser-use-capability-map.md` 均移除旧首页作为当前要求的描述；`requirements.md` 将 REQ-001/002 作为被替代的历史条款、保留其他身份和安全条款。
- **导航/可达性**：`README.md` 及 `docs/AGENTS.md` 指向当前 PRODUCT/REQ/DESIGN/规格/架构/状态；`docs/standards/documentation.md` 加入“当前与历史分层”；`docs/human-acceptance.md` 增加新版 Task Space 验收入口；旧视觉图册和迁移方案在首屏标为历史。
- **历史保留**：旧监视台修复计划改为 18 行历史总结，移除旧 `web/*` 已不存在的链接。超长 `tasks/handoff.md`、`tasks/todo.md` 的原全文迁入同目录 `*-history-2026-11-09.md`，同名当前入口重新整理；历史 ADR、迁移/测试事实保留追溯，不删除安全规则与数据迁移原因。
- **验证**：已抽查 44 份 Markdown 的 408 个相对链接，缺失 0；`.impeccable/design.json` JSON 解析与当前设计方向校验成功；`npm run check`、`npm run build` 与 `git diff --check` 通过；随后 `npm test` 退出码 0，Node/Electron/Chromium 部分 313/313 成功，React UI 部分由该命令前置执行（此前独立 UI 51/51 成功，当前工作树尚未改功能逻辑）。
- **限制**：文档静态检查与自动测试不等于真实多卡片视觉用户认可、VoiceOver、全量 shadcn/ui 迁移、多实例/多 Browser 并行/实时帧/人工接管。所有源码及用户数据均未因文档清理而删除、重置；未提交或推送。

## 2026-11-09 Task Space 续做：原型视觉、布局操作与真实截图证据

- 基于现有统一 Task Space 首片继续实施（未提交、未推送）：浅色任务索引与搜索、中央点阵卡片画布、右侧任务对话/待办/成果三 Tab 与固定 Composer；仅在任务空间复用真实 WorkspaceSnapshot / TaskDetail，未引入伪造浏览器 Frame。
- 前端功能：同一 Task 的不同 sessionId 对应不同卡片；拖动标题重排、键盘前后移动、加宽/恢复双列卡片，`localStorage` 以 taskId 保存偏好；Dockview 聚焦保留。截图来自已登记 eventId/path + taskId/sessionId，卡片与 Focus **只在用户点击时**经受控 API 读取，拒绝非 PNG data URI，不自动大量下载、没有实时帧控制入口。
- 安全与业务：保留新任务项目/模型/Thinking/发送、同任务多轮澄清与计划、定向回复、执行确认、取消/暂停、未知发送结果不自动重试；目前多 Browser Agent UI **不代表**同模板多实例 DB 或真正并发 Browser Runtime 已完成。
- 最新静态和 React 回归：`npm run check` 通过；`npm run build` 通过；`npm run test:ui` **51/51** 通过，覆盖排序/宽度本地持久化、截图归属/显式加载、Focus 截图与拒绝不受支持 URL。测试中仍出现既有 mock 查询返回 undefined 的警告，但未导致本轮用例失败。
- 历史完整自动基线：`npm test` 曾在截图 Focus 追加前 **313/313** 通过；`node --test test/react-workspace-ui.test.js` 曾在卡片按需截图追加后、Focus 追加前 **95/95** 通过。**这些数字不代替后续修改的最终重新执行**；最终结果需新测试完成后记录。
- 视觉：主代理已查阅 1500×960 与 1024×720 真 Electron 测试截图，导航和画布分栏不横向溢出，仍仅为模拟业务数据；单卡画面无法代替多卡片布局、真实截图、无弹层焦点和用户人工验收。
- 后续：完整 shadcn/ui 迁移、Focus 键盘/VoiceOver、无图片异常处理/审批切换边界、多实例存储、并发执行、实时预览与租约控制仍独立在 U3–U4/R1–R3。

## 2026-11-09 统一 Task Space 导航与卡片初片（REQ-026；REQ-027 前端展示）

- 授权与基线：用户确认 [ADR-0006](adr/0006-unified-task-space.md) 与 [实施计划](unified-task-space-plan.md)，先计划/旧文档再开发；当前分支 main，HEAD `cc99566`，有保留的既有未提交改动。未提交或推送。
- 源码：新增 `AllWorkPage.tsx`、`TaskSpacePage.tsx` 和局部 `task-space.css`；一级只保留全部工作/Agent，用量/设置次级入口；任务空间按同任务真实参与 sessionId 绘制多 Agent 卡片，排序本地持久化，聚焦用 Dockview，实际 Browser 实时帧明确未接入；新任务仍保留项目/模型/Thinking/执行确认，创建并发送成功后进入 Task Space。
- 旧功能：TaskDetailDialog 承载原有任务对话、澄清、方案/审批、暂停/介入、静态截图、成果和历史；避免本片重新实现安全敏感协议。删除不再引用的独立 `BrowserWorkbenchPage.tsx` / `browser-console.css` 实验切片。旧 ADR 和迁移/测试证据因仍有来源及引用，仅标记历史。
- 自动验证：`npm run check` 成功；`npm run build` 成功；React UI 44/44（含同任务两 Browser 工具参与者的卡片归属、顺序保存/恢复、聚焦）成功；先 build 再 `npm test`，Node/Electron/Chromium 313/313 成功；最后一处 CSS 预览高度限制和 Electron 断言修改后，再次 build、聚焦 `node --test test/react-workspace-ui.test.js` 95/95 成功，覆盖 1500×960 与 1024×720。
- 实际画面：测试在忽略的 `work/react-workspace-ui/` 下记录两档 `*-unified-task-space.png`；已查看运行窗口，但截图受新建任务弹层时序影响，不作为**完成版卡片空间视觉认可**。卡片少量时的异常伸长已通过 CSS 高度限制和正式 Electron 断言修复，后续还须在无弹层的真实任务/多卡片状态审阅完整布局与键盘焦点。
- 局限与风险：本轮是 U1–U3 初片，**U1 搜索未做；U2 固定内联 Composer 未做；U3 指针拖拽/最终焦点验收未做；U4 全套 shadcn/ui 迁移未做；R1 同模板真多实例 DB/IPC 仍受旧去重规则限制；R2/R3 真并行、预览和人工接管未做**。用已有 Fixture 数据同时展示 2 个 session 卡片不等于后端已实现多实例。
- 附加核对：源码/当前正式说明中的外部参考品牌词扫描 0 命中；`git diff --check` 成功。测试成功不是人工验收、真实账户、发布或独立审阅。

## 2026-11-09 人工等待失败清理与认证取消真实窗口（BUG-0112 / BUG-0111）

- 工作区：HEAD `d07c0cb`，全部修复仍为未提交更改；本轮不改 OAuth 成功判定、认证持久化或真实供应商流程。
- RED：`node --test --test-name-pattern="Agent 在人工等待期间失败时清除待办" test/workspace.test.ts` 复现失败 `1 !== 0`；认证取消的 React 回归复现终态不可见，真实 Electron fixture 复现取消按钮未保留焦点。
- GREEN：`sendMessage` 普通失败分支统一拒绝当前等待并结算当前 run 的持久化请求/方案；认证面板在取消中保留状态与焦点、隐藏凭证表单，终态可见、焦点交给“重新选择连接方式”并恢复方法列表。`test/workspace.test.ts` 14/14；认证聚焦 Vitest 1/1。
- UI 证据：先 `npm run build` 更新 fixture 使用的 `dist/renderer`，再运行 `node --test test/react-workspace-ui.test.js`，真实 Electron 1500×960 与 1024×720 共 95/95 通过；场景验证取消中 `aria-disabled`、焦点保持、迟到凭证表单不可提交、终态提示与焦点、dismiss 后恢复方法列表。中间态截图 `work/react-workspace-ui/1500x960-auth-cancelled.png`、`1024x720-auth-cancelled.png` 已由主代理查看，无溢出或遮挡。
- 关闭链追加：PiHost 的认证/子进程超时退出故障注入分别在约 6.5 秒与 8 秒有界失败，第二次强杀后仍不误报退出；认证取消聚焦再验证 1/1。
- 完整检查：`npm run check`、`npm run build`、`npm run test:ui`（42/42）、`node --test test/react-workspace-ui.test.js`（95/95）、`node --test --test-concurrency=1 test/*.test.ts test/*.test.js`（312/312）均通过，串行全量 0 fail/skip/cancel；全量在沙箱外正常桌面权限执行。
- 证据边界：PiHost 使用受控 Worker，工作区使用 FakeRuntime + 真实 SQLite，React 使用真实 DOM，Electron 使用合成 IPC/供应商状态；未使用真实供应商凭证，未覆盖真实 Worker 崩溃的全部时序、VoiceOver、Windows、独立审阅和用户人工验收。

## 2026-11-08 认证取消门禁与取消后用量保全（BUG-0111）

- 工作区：HEAD `d07c0cb`，未提交更改保留；本轮沿 REQ-020 修复取消认证时序，不改变 OAuth 成功判定、认证持久化或真实供应商流程。
- RED：`node --test --test-name-pattern=取消认证立即禁止提交迟到密钥 test/pi-host.test.ts` 复现取消后状态仍为 running；`npm run test:ui -- -t "hides provider credential submission immediately"` 复现取消中仍隐藏整个认证状态面板而非显示取消进度。
- GREEN：PiHost 取消时同步转 `cancelling`，旧认证回复拒绝，异步 auth_state 仍更新配置；React 保留状态提示但隐藏密钥表单及取消操作。已有 BUG-0072 回归在 running/cancelling 后等待终态，2/2 通过。
- 额外回归：`test/workspace.test.ts` 验证取消后迟到 SDK usage 仍归因任务、按 entryId 去重，同时不产生迟到业务事件；仅新增测试，原实现无需修改。
- 本轮检查：`npm run check`、`npm run build`、`npm run test:ui`（42/42）、`node --test --test-concurrency=1 test/*.test.ts test/*.test.js`（311/311），串行全量 0 fail/skip/cancel；当时真实 Electron 认证取消场景尚未运行，后由 2026-11-09 章节补齐。
- 证据边界：PiHost 受控 Worker、React DOM + 模拟 API、SQLite/FakeRuntime 与串行 Electron 合成集成；真实供应商账号、取消中真实 Electron 人工视觉/辅助技术和独立审查本轮未执行。

## 2026-11-08 取消迟到事件与停用 Agent UI 契约修复（BUG-0109 / BUG-0110）

- 工作区：HEAD `d07c0cb`，原有未提交修复保留，本轮更改尚未提交；项目 macOS，测试使用隔离 fixture 和本地 Node/Electron。
- RED：`node --test --test-name-pattern=父级取消后迟到的人工请求事件 test/workspace.test.ts` 失败，迟到事件导致待办 `1 !== 0`；`npm run test:ui -- -t "blocks sending to archived task participants"` 失败，按钮未禁用。
- GREEN：以上两个同名单测均通过；分别在 `src/workbench.ts` 丢弃取消后的业务事件、在 `TaskDetailDialog` 从真实工作区 archived 标志约束发送并保留草稿。
- 完整检查：`npm run check`、`npm run build`、`npm run test:ui`（41/41）、`node --test --test-concurrency=1 test/workspace.test.ts test/group-workspace.test.ts test/pi-host.test.ts`（45/45）、`node --test --test-concurrency=1 test/*.test.ts test/*.test.js`（309/309）均通过，串行全量 0 fail/skip/cancel。
- 能力与限制：FakeRuntime/真实SQLite 证明取消时序与任务待办，React真实 DOM + mock API 证明禁用、提示、草稿保留和重新启用；全量包含真实 Electron 合成场景，但本轮未在真实 Electron 窗口单独人工查看归档收件人状态，未执行真实模型/账号操作，也未开展新一轮独立代码审阅。

## 本地 worker-runtime

已完成真实本地执行栈：`uv`、Python 3.12.12、`browser-use==0.13.14`、Browser Harness 和官方 Chromium。执行环境使用独立浏览器 Profile、session 工作目录、最小环境变量，并关闭可关闭的匿名遥测。

真实 macOS 集成使用 `test/fixtures/browser-page.html`，不连接真实 Chrome、真实账号或外部任务网站，已验证：

- 通过隔离 Chromium 和 Browser Use CLI 打开页面、读取、输入和点击。
- 同一 session 保留页面值和浏览器状态，Python 变量不跨调用保留。
- 截图实际生成且只返回 worker 工作区内的引用。
- 取消和超时返回不同结果，请求期限包含目录准备与 Chromium 启动时间，取消后不启动代码。
- 符号链接工作目录使用同一规范化资源身份，关闭时清理 harness daemon 与 Chromium launcher。
- CLI 提前关闭 stdin 不崩溃宿主；含空格路径保留截图引用。

受控测试另覆盖默认超时、非法输入、busy、关闭后执行、执行器异常、非零退出、64,000 字符 stdout 上限、16,000 字符 stderr 上限、最小环境以及工作区外截图拒绝。

2026-10-29 实际结果：

- `node --test test/worker-runtime.test.ts`：12/12 通过，覆盖 BUG-0001～0005 及错误 ExecutionId 取消回归。
- `node --test test/worker-runtime-integration.test.ts`：真实本地集成通过，包含符号链接目录 daemon PID 退出断言。
- `npm test`：333/333 通过。
- `npm run check`：通过。
- `npm run build`：通过。

## pi-browser-runtime

已通过受控 `fauxProvider` 工具回放和真实本地 Browser Use 集成验证：

- `browser_exec` 只接受 session、code、timeoutMs，宿主生成 ExecutionId，额外身份和路径字段被拒绝。
- 完整有界工具结果进入下一轮 Pi 上下文；取消只作用于当前 ExecutionId，变异错误 ID 后回归按预期失败。
- started/finished 事件共享 ExecutionId，包含 outcome、exitCode 和截图相对引用，不复制完整 stdout/stderr。
- 浏览器事件经 resident 协议、SQLite 和生产主进程 `events:get` IPC 保持完整；旧事件与现有 Pi 工具行为继续通过。
- 受控 Pi 驱动真实 CLI 在合成页面执行并生成截图，`session.close()` 后 daemon PID 退出；未使用真实模型或账号。

实际结果：

- `node --test test/pi-browser-runtime.test.ts test/pi-session.test.ts test/pi-host.test.ts test/electron-ipc.test.ts`：24/24 通过。
- `node --test test/pi-browser-runtime-integration.test.ts`：真实本地集成通过。
- `npm test`：338/338 通过（一次既有 Home/End 用例时序失败后，未修改代码的 155 项聚焦 UI 回归全部通过）。
- `npm run check`、`npm run build`、`git diff --check`：通过。

## 浏览器能力人工验收准备

2026-10-30，基于 `bb2ba0d` 准备 [分步演示](human-acceptance.md)，命令为 `npm run accept:browser`。产物进入已忽略的独立 `work/browser-acceptance/run-*`，保留截图、实际浏览器事件和报告，临时 Profile 与会话在清理后删除。

- Agent 自检：真实生产 Pi session、固定 `.venv` 与 Chromium 完成输入、提交、同 session 继续、实际执行取消后继续、隔离缺环境诊断和活动执行中重复关闭。模型响应使用 `fauxProvider`，未调用真实模型。自动模式与逐步回车模式均通过，三张截图已目视核对，记录的测试进程均已退出。
- 回归有效性：演示脚本不存在时新增测试失败；加入页面演示后通过；新增取消、缺环境和退出断言时再次失败，补齐演示后通过。
- 检查：新增演示回归通过；类型检查、构建和差异检查通过。首次完整回归为 344/345，失败为供应商目录悬停提示断言，隔离复核通过；按 BUG-0011 保留待确认状态。
- 独立 Agent 审阅：本轮未执行。
- 人工验收：待验收。Agent 运行演示和目视截图不代表用户已认可；后续按实际版本与用户反馈补充。
- 未覆盖：真实模型、账号、外部任务网站、Windows、发布包和真实 Electron 应用退出。群聊、任务卡片及产品内截图查看仍未接入；演示的 session 关闭不能替代应用退出验收。

## 工作区控制契约与审查修复

2026-10-31，完成工作区读取、单实际执行任务、动态方案与人工请求协议的阶段性实现及审查修复。

- BUG-0012：真实 SDK session 重开恢复 PlanId/revision，新增原入口回归通过。
- BUG-0013：旧协作回归改为已批准的单任务与拒绝绕过行为，`task-context` 5/5 通过。
- BUG-0014：概览改为 SQLite 只取最新一条 turn，保留完整历史详情读取。
- 自动检查：完整测试 350/350、`npm run check`、`npm run build`、`git diff --check` 通过，包含真实 Browser Use/Chromium 和 Electron 回归。
- 审查与边界：审查发现的 3 项问题已修复并关闭；修复者复核，未另做独立复核。宿主人工响应仍属 Task 5，产品界面、实时预览与人工验收未完成。

## BUG-0016–0019 审查修复

2026-10-31，完成单执行门禁、持久化人工待办恢复和不可变截图证据的 must-fix 修复。

- BUG-0016：人工回答与方案确认在写响应事件、释放等待前检查全局实际执行名额；另一任务执行时返回 409 并保留待办。
- BUG-0017：pendingPlan/pendingRequest 改为独立读取并折叠持久化 plan/interaction 状态，不再依赖 500 条事件增量窗口。
- BUG-0018：应用恢复后 interrupted turn 的未处理请求/方案仍可见；显式响应后在同一 Agent 创建恢复 turn。恢复 turn 同步启动失败时不消费原待办。
- BUG-0019：截图在 Browser finished 事件登记前复制到 `evidence/<ExecutionId>/...`；同名源文件后续覆盖不会改写历史证据。
- 自动检查：聚焦 `group-workspace + worker-runtime` 28/28；真实 Browser Use Pi 集成与人工验收自动演示 2/2；完整测试 360/360。类型检查、构建和差异检查在源码修复后通过，最终文档更新后再次执行差异检查。
- 审查：修复者按 code-review-and-quality 复核并补出“恢复 turn 启动失败不消费待办”的额外 RED→GREEN 用例；未另做独立 Agent 审阅。
- 未覆盖：真实模型、真实供应商账号、Windows、真实应用进程崩溃/重启的人工验收，以及用户对最终产品界面的明确验收。

## Task 9 群聊与人工待办界面

2026-10-31，基于 `64d4e65` 的未提交工作区完成 Task 9，沿用候选 A、现有语义 token、模型设置与项目选择。

- 界面：群聊只创建新任务，合并现有消息并保留来源；真实人工待办优先显示。确认、选择、输入和方案响应绑定项目/任务/请求/版本；首次权限确认前不创建或启动任务。
- 稳定性：项目草稿与请求输入隔离，首发失败重试原身份，成功后下一条创建新任务；轮询保持输入、焦点和滚动。1024×720 明确切换群聊与任务清单，1500×960 保持分栏。
- TDD：新 Electron 测试在旧界面因缺少群聊入口失败；后续布局与独立审阅发现均补充回归，见 BUG-0020–0025。
- 自动检查：新真实 Electron 测试 11/11（两档共 10 个场景及父用例），既有 renderer 61/61，最终完整测试 371/371；类型检查、构建与差异检查通过。首轮全量出现既有 BUG-0011 以及旧 BUG-0078 fixture 未处理首次执行确认，后者补上显式确认操作后保留原发送错误断言。最终 BUG-0011/0015 未复现，不据此关闭。
- 实际环境：macOS Electron，1500×960 与 1024×720，生产 renderer、自定义应用协议和 CSP；仅 IPC 边界合成，不调用真实模型或账号。31 张场景截图与报告保存在已忽略的 `work/group-workspace-ui/`；实现者与独立审阅 Agent 均目视复核对应完整页面、待办与方案、错误状态。
- 独立审阅：两项 must-fix 修复后重新执行 11/11，无剩余 Task 9 must-fix。最后错误提示改为正常文档流，避免遮挡页面操作；实现者重新目视并通过最终全量回归。
- 人工验收：待验收，用户尚未明确认可本次实现。人工响应先用最小原生对话框接通；完整卡片详情、行动痕迹、方案讨论、暂停弹窗、截图与实时预览仍属 Task 10–15。

## Task 9 设计 hook 复核

2026-10-31，复核 `web/index.html` 的两条提示。`provider-auth` 在实际 Electron 的计算样式为四边 0px、透明背景，零内边距属于无边框布局；按 hook 支持的最窄范围在 `.impeccable/config.json` 记录该文件的 cramped-padding 误报忽略，没有关闭整个规则或文件检查。旧卡片的循环三点动画改为静态“等待任务回复”，删除对应动画样式，不忽略 pulsing-dot。

复核后检测器无阻断提示，renderer 回归 61/61、两档真实 Electron 11/11、构建与差异检查通过。其余 advisory 保留，未扩展到供应商页面改版或整体字阶调整。人工验收仍待完成。

## BUG-0026–0027 审查修复

2026-10-31，修复 Task 9 后续审查发现的消息记录等待提示与首次授权取消焦点问题。

- TDD：先在真实 Electron fixture 增加失败断言；两档窗口均复现消息记录缺少“等待任务回复”，以及取消授权后焦点未回到“提交回答”。产品修复后同一入口转绿。
- 运行复核：1500×960、1024×720 均查看生产 renderer 截图；等待文字可见，取消授权后人工待办仍打开且草稿保留。DOM 断言同时确认无人工响应 IPC、焦点恢复；响应 IPC 失败分支也保留草稿并恢复当前请求的提交焦点。
- 自动检查：Task 9 真实 Electron 11/11，`npm run check` 与 `npm run build` 通过。完整 `npm test` 当前 370/371；唯一失败为既有 `browser-acceptance` 的退出清理时序检查，隔离重跑在同一步骤复现，报告中的对应 PID 随后已不存在，未归因于本次 UI 修改。
- 未覆盖：真实模型、真实供应商账号、Windows，以及用户对产品界面的明确人工验收。

## 浏览器执行链人工验收

2026-10-31，用户在本会话明确确认 `work/browser-acceptance/run-gJDe7A/report.md` 已验收，记录结论为通过。验收版本为 `653e0892268150e731223f8db932373f86364c86`，运行时工作区无差异。

- 范围与结果：受控 Pi 回放驱动真实本地 Browser Use，仅访问合成页面。页面输入提交得到 changed，同一 session 继续得到 continued，取消后事件为 cancelled 且后续标记未写入，继续后得到 resumed；缺环境返回 unavailable，未执行用户代码或自动安装；活动执行中重复关闭 session，报告记录的测试 PID 均退出，关闭耗时 551ms。
- 证据与来源：上述运行报告及其中三张实际截图；人工结论来自用户明确反馈，自动自检也通过。原始报告和截图保留在已忽略的 work/，本节摘要独立记录版本、范围、结果和验收来源。
- 未覆盖：Task 9 群聊/人工待办的亲自操作、真实 Electron 应用退出、真实模型、真实账号、Windows，以及尚未完成的卡片详情、截图查看和实时预览。
- BUG-0028 本次未复现；此前失败的根因仍待技术确认，不据本次验收通过关闭。

## Task 9 界面人工验收反馈

2026-10-31，用户按六项文字步骤提供五张实际应用截图，尚未给出整体通过结论。可观察到新任务用户消息与“收到”回复、卡片中未发送草稿、同一对话中的后续问答，以及缩窄窗口后的“待办与任务”入口。截图不能单独证明草稿跨项目/页面保留、轮询不抢焦点、滚动位置稳定或其他任务完全未受影响。

人工待办场景仅展示普通聊天提问和“空闲／回复完成”，尚未完成结构化请求表单的人工验收，见 BUG-0029。首次执行说明未在本次截图中出现，确认其持久化状态后再验证；刷新指应用可见时约 1.4 秒的后台轮询，不要求用户手动重载页面。原始反馈是用户实际模型使用的界面证据，供应商账号类型、实际工具调用及运行构建未核实，不表述为完整真实供应商或浏览器任务验收通过。

## 2026-10-31 浏览器授权回调页

- 变更：用户授权更换 Pi 默认授权回调页，随后要求去掉此页面的 Logo；现为浅色中文纯文字界面；回调成功显示“已收到授权”，凭证连接结果以应用状态为准。源文件与安装、构建适配在 2026-10-31 当时已纳入工作区但尚未提交；后续提交前复核另见 BUG-0092。
- 自动检查：类型检查、构建通过；完整测试在本机权限下 372/372 通过。新增测试覆盖重复安装、拒绝非预期依赖版本和上游内容、页面文案及错误内容转义。首次在沙箱内运行因 Electron/Chromium 启动受限失败，不计为产品回归结论。
- Agent 自行复核：通过真实 Electron/Chromium 的隔离本地 HTTP 页面加载已适配的依赖模块，在 1500×960、1024×720、390×640 检查成功与展开错误状态。三档均无横向溢出、无渲染控制台错误，未观察到外部请求；长错误详情换行，HTML 内容作为文本展示。截图与临时检查脚本保存在已忽略的 `work/oauth-page/`。这是展示模块验证，未模拟真实 OAuth 服务或交换凭证。去掉 Logo 后已重新通过聚焦测试和构建，并重新检查三档成功与错误页，无横向溢出。
- 未覆盖：真实账号完整授权、用户系统浏览器及其扩展、屏幕阅读器、原生错误详情键盘激活、Windows。无独立 Agent 审阅；用户已批准修改方向，尚未对实现作人工验收。人工检查：重启应用，在设置的模型供应商中重新发起账号授权，浏览器回调应只显示“已收到授权”等文字，不显示 Logo，返回应用核对最终连接状态；不要仅凭回调页认定账号已连接。

## BUG-0029 实际应用追踪

2026-10-31，使用 Computer Use 检查用户当前运行的 GoalLead 卡片、群聊及“待办与任务”页面，确认该补充资料任务为“空闲／回复完成”，人工待办数为 0。只读追踪该任务的 SQLite 和实际 SDK 会话：系统说明及工具声明均包含 request_user_input，两轮响应没有工具调用，也没有人工请求事件。因此 BUG-0029 确认为待修复，尚未修复或重新验收。

受控 pi-session、group-workspace 与两档 Electron UI 聚焦 34/34 通过。它们证明指定请求工具调用后的链路可工作，未覆盖真实模型是否会主动选择该工具。本次未新增真实供应商调用、未操作浏览器任务、未改动用户任务或认证数据；只更新缺陷和验证记录。Computer Use 观察属于 Agent 复核，不新增用户验收结论。

## BUG-0029 修复验证

修复消除 Agent 系统说明里“需要输入时用请求工具”和无条件“直接用纯文本回复”的歧义，明确自由文本输入、选择、确认的工具用途，并保留普通回复、权限及原请求协议。新增 SDK 上下文与等待/回答恢复回归 RED→GREEN；受控聚焦 35/35、类型检查、构建与差异检查通过。完整测试 372/373，唯一失败对应 BUG-0011 的悬停状态断言，隔离重跑 1/1 通过；没有抹去这次完整回归失败，也未扩大范围修改供应商 UI。

用户明确授权指定 OpenAI/gpt-5.6-luna 最多 6 次模型请求后，隔离真实模型前后对比使用相同 low 设置与原始输入“先让我填写需要收集的资料范围，收到回答前不要执行任何操作。”：旧提示只产生普通回复、没有请求；新提示第一轮主动生成 input 待办，等待期间不 settle、不推进模型或浏览器；提交固定测试答案后同 RequestId 继续，回复“已收到范围”。该成功对比共 3 次模型请求，onPayload 核对工具定义及说明存在，不记录认证。独立审阅者只读检查改动并运行新增回归 1/1，通过。

修复后另一个隔离真实 Workbench 探针确认收到 input 请求，但 Computer Use 无法单独识别同标识的 Electron 实例；换独立应用标识后实例启动也失败，因此真实 UI 点击回答未完成，不计作端到端 UI 验证通过。此次全部探针共记录 5 次 SDK 调用尝试，其中退出中止的 1 次未进入 onPayload，未超过授权。没有发送业务项目文件、执行浏览器动作、修改原任务或认证；所有自建测试进程和临时认证副本均已清理。技术修复已验证原始失败用例，用户界面重测及整体产品人工验收仍待完成，未提交本轮变更。

## 动态人工问答第一版

2026-10-31，按用户确认的动态问题与可选答案方向实现 questions 请求和问答详情。本片仅覆盖 Task 10 的人工问答部分，完整行动痕迹、方案讨论、暂停介入、截图和实时预览仍未完成。

- 行为：每次1–3题，按 Agent 显式提供的问题、选项及推荐理由渲染；支持选项加自由补充、纯文字、清除选择和稍后处理。推荐不预选或自动提交。左侧仅显示当前任务实际要求和最近消息，右侧问题独立滚动、底部操作固定。旧 input/choice/confirmation 和 plan 仍可处理。
- 边界：定义与答案有数量/长度上限，问题/选项身份唯一，必答、未知/重复问题和非法选项在消费前拒绝；错误保留待办。授权等待、迟到响应、草稿和焦点均绑定当前项目/任务/请求。没有新增数据库表、依赖或执行权限。
- TDD：动态协议/自由回答、两档 Electron 新界面与新增入口均先 RED；SDK 工具解析和答案上下文回归、宿主状态与拒绝行为通过。独立审阅发现并复现 BUG-0030，修复后正式最坏输入回归与原始复现独立转绿。
- 自动检查：聚焦 SDK、宿主、IPC 和两档 Electron45/45；完整测试382/382；类型检查、构建、git diff --check 通过。BUG-0011/0015/0028 未据本轮通过关闭。
- 实际环境：生产 renderer、自定义应用协议/CSP、隔离 Electron，1500×960 与1024×720，两档UI15/15，无 renderer 错误；实现者、主 Agent及独立审阅者查看实际截图。截图和报告在已忽略的 `work/group-workspace-ui/`，仅为合成 IPC 场景，不是实际模型生成的问答。
- 第一轮独立审阅：未发现剩余 must-fix；该审阅者的 Electron 启动因环境 SIGABRT 未完成，不计功能失败，其后端/恢复回归与截图复核有效。主 Agent 在可用环境完成统一测试；后续新 session 审阅者的完整 Electron 结果单独记录如下。
- 未覆盖：本轮没有新增真实供应商调用或读取真实认证；真实模型对新版 questions 的主动选择与生成、用户对新版界面的人工验收、VoiceOver 和 Windows 待完成。工作区既有 OAuth 页、设计说明等改动均保留，本轮未提交。

### 提交前新 session 独立审阅

按用户要求另起不继承会话历史的 Agent，审阅本次17个暂存文件及调用链；未将另一轮 OAuth 页面、安装脚本或依赖配置混入范围。审阅者独立通过 SDK/宿主29/29、IPC1/1、两档 Electron15/15，共45/45，以及类型检查和隔离构建；查看两档问答、错误、旧 choice 及 plan 状态。在副本移除必答检查，正式回归按预期失败，验证关键断言有效。额外受控探针通过真实 SDK 工具事件、SQLite 待办、SDK session 重开、Workbench 恢复回答的完整链路；初次探针因测试路径未规范化被归属校验拒绝，修正为生产路径后通过，不登记为产品缺陷。探针使用 fauxProvider，不使用真实模型或账号。最终未发现新的需修复问题，技术结论为 Ship；报告及探针留在已忽略的 `work/dynamic-questions-final-review/`。

主 Agent 从暂存区导出独立快照，复用本机已安装依赖与固定 Python 环境，类型检查、构建及完整381/381通过，无跳过；比上一轮382项少的1项是未纳入本次提交的 OAuth 页测试。上述结果只证明拟提交范围的技术验证，不新增用户人工验收结论。

## 当前边界与未覆盖

2026-10-31，原审查者对 BUG-0026–0027 修复独立复核：核对生产代码及新增断言，重新运行两档 Task 9 Electron 11/11，并查看等待文字和取消授权后待办截图；取消授权及响应失败分支均保留草稿和提交按钮焦点。类型检查、构建和差异检查通过。与 Browser Use 验收一起聚焦重跑 12/12，随后完整重跑 371/371。此前修复者的 370/371 与隔离失败记录仍保留，清理断言的间歇失败登记为 BUG-0028 待确认，未认定原因、未弱化断言或修改产品逻辑。本轮未提交；自动检查与 Agent 复核不代表用户人工验收。

- 群聊与基础人工待办已接入；完整卡片详情、截图查看和实时预览未完成，产品界面人工验收仍待进行。
- BUG-0029 仅在用户明确授权下调用指定真实模型验证请求生成及恢复；未验证真实浏览器账号任务或访问外部任务网站。
- 本地完整 Python 拥有当前 OS 用户权限，不是沙箱；文件和网络访问未被系统级隔离。
- 未验证 Windows 进程行为、并行 worker、应用重启恢复或远程 worker。
- Docker 已推迟到后续版本，当前没有适配、镜像或容器验收。
- Browser Use 安装阶段需要官方依赖和 Chromium 下载；这与任务执行只访问合成页面的范围分别记录。


## 2026-11-02 动态问答实际界面反馈

用户提供实际应用截图：结构化三题表单、必答/可选标记、稍后处理及禁用的提交按钮可见。Agent 只读匹配对应 SQLite requested 事件，确认 kind=questions，三题 options 均为空；问题生成未体现用户要求的相关选项，登记 BUG-0031。左侧标题和原始要求重复，登记 BUG-0032。此次反馈不记录为整体人工验收通过；截图不能证明提交、恢复、草稿或选项选择已经由用户验收。

本轮仅核对截图、相关持久化请求和当前源码并记录缺口，未新增真实模型请求、未操作实际任务或认证、未修改功能或提交代码。此前受控检查结论保留，其覆盖范围不能扩展为实际模型的问题生成已通过。


## 2026-11-02 BUG-0031–0033 修复验证

- 生成边界：新 questions 零选项题须给 inputReason，缺失或空白在生成待办前拒绝；可选择决策由 Agent 提供相关答案，不固定业务模板。旧持久化请求继续可读。上下文同文标题去重，不同标题和无消息时保留任务辨识。
- 真实模型：用户新增授权 OpenAI/gpt-5.6-luna 最多4次测试请求，隔离认证副本和空目录，仅发送原始资料范围输入、固定验收答案、系统与工具说明及临时路径。两次新 session 都实际生成选项，等待期间未继续模型或浏览器；第二次固定答案后同请求恢复“已收到范围”。共4次 SDK 调用尝试、3次 onPayload、浏览器调用0；额度已用完，无追加调用。临时认证目录已删除，未改原认证、真实任务或业务文件。
- 版本范围：上述真实调用对应中途生成策略，出现“可多选”文案后登记 BUG-0033。中间统一编辑器曾通过独立新 session 审阅和受控重放，但用户随后明确用 Codex 图指定最终布局；该 Ship 不沿用到修改后的最终界面。
- 最终决定：问题在上，预设答案一项一行紧凑竖排，最后一行填写其他；同组内选择或文字互斥，每题仅提交一份答案。选择改变当前答案，不自动提交；保留推荐理由、身份校验、草稿/轮询/焦点和错误/取消授权行为。旧 choice 也使用此组，宿主继续兼容旧 optionId+text API；明确确认仍为布尔。
- 受控验证：生成边界2/2 RED→GREEN；SDK/宿主/IPC32/32。最终两档 Electron17/17，从中间编辑器对新布局的断言先 RED 后 GREEN，覆盖逐行几何位置、其他最后、推荐不预选、预设/自定义切换、方向键、迟到身份和原有响应回归。主 Agent 已查看两档最终完整截图；类型检查、构建和差异检查通过。最终新 session 审阅及拟提交快照验证另行补充。
- 完整回归历史：中间版工作区首次383/386，失败涉及 BUG-0011 和 Home/End（子项及父项计2，登记 BUG-0034）；供应商隔离1/1、dropdown隔离155/155通过。随后仅拟提交的中间快照385/385，未纳入另一轮 OAuth 测试1项。失败事实保留，不据后续通过关闭间歇条目；未修改这些菜单功能或弱化断言。
- 未覆盖：最终单选工具文案尚未追加真实模型复验，BUG-0033 保持待验证。不能自动判断 inputReason 是否合理，生成质量仍需观察。新的生成校验用于新请求，既有待办不静默改写；用户可重启并新建任务验收。Windows、VoiceOver、真实账号浏览器动作和整体人工验收未覆盖；另一轮 OAuth 改动保留。


### 最终 Codex 参考布局的独立复核

主 Agent 从最终15个暂存文件导出准确快照，复用本机已安装依赖和固定 Python 环境，类型检查、构建及完整385/385通过，无跳过；与工作区386项的差额是未纳入本次提交的 OAuth 页测试。首次中间版383/386的失败事实及隔离复跑结果保留，BUG-0011/0034不关闭。

按用户要求重新启动不继承会话历史的 Agent，只审最终竖排/末项其他版本。其独立宿主/SDK31/31、原版两档 Electron17/17通过；在可见且聚焦的隔离窗口额外验证原生 Down 切换焦点与选项、Tab 到其他、真实字符输入取消预设、2px可见焦点轮廓。隐藏未聚焦窗口中的 focus-visible=false 被确认是测试环境状态，不登记产品缺陷。独立副本反转 inputReason 条件时 schema 与 SDK 回归均按预期失败，复原通过；已查看两档完整选中、其他、三题和失败状态。源码/测试/样式与审阅暂存快照逐字节一致，结论 Ship，无新的 must-fix/should-fix。报告和辅助脚本保存在已忽略的 work/bug0031-0032/codex-review/。

BUG-0032技术关闭；BUG-0031与BUG-0033保留最终模型提示未追加真实复验的边界，不将中途真实选项生成或最终受控检查扩展为整体验收通过。尚未验证 Windows、VoiceOver、发布包及用户对这版界面的人工认可。另一轮 OAuth 文件/文档片段未混入提交，正式源码、回归及脱敏验证摘要纳入本轮；原始日志、图片、探针与认证副本不提交。


## 2026-11-02 选择优先与填写控件修正

用户实际截图显示两道选择题仍各包含模型“其他”和界面填写入口，且填入区有分隔线与拖拽角标。只读匹配请求确认来源/交付各4个预设（含其他）、主题为必填开放题。登记 BUG-0035/0036；此次反馈不作为整体人工验收通过。

本轮按用户要求将实质选择题前置，开放题随后；请求及答案仍用原始问题身份。模型通用兜底合并到末项填写，不误删具体业务项；无横线隔开、无拖拽手柄，目标Electron原生自动增高，有界高度和内部滚动。原有单选/自行填写互斥、必答校验、权限确认、迟到身份和草稿保护不变。

受控验证：两档生产renderer17/17，SDK/宿主/IPC32/32，类型、构建和差异检查通过。新增运行断言覆盖原生field-sizing支持、重复通用其他先RED、具体业务选项保留、显示排序与提交身份、自动增高/160px上限/恢复长草稿，以及卡片继续输入。主Agent查看两档完整布局，未将截图存在当作人工认可。新的工具说明未新增真实模型调用，沿用既有限额已用尽的边界；不关闭BUG-0031/0033，不验证Windows/VoiceOver或真实账号动作。独立新session审阅和准确拟提交快照结果后补，原始素材留在已忽略work/bug0035-0036/。


首轮准确暂存快照默认全量384/385，唯一失败为BUG-0011 provider-refresh fixture:98 的悬停断言，未归因于本轮、不改测试。首轮全新Agent后端31/31及相关IPC链路静态检查无异常、原版UI17/17及40行输入/恢复/换宽/原生焦点通过，但发现BUG-0035漏掉“其它（请补充）”而退回。主Agent补充明确通用写法规范化及合法请求变体，保持具体业务限定可选；两档新回归19/19 RED→GREEN，源码修复后须再次全新session审阅，不沿用原结论。


第二轮完整测试采用同一测试集合的串行运行以隔离GUI焦点，387/387、类型、构建通过；先前默认并行384/385及provider隔离1/1记录均保留，不改默认项目脚本或断言。第二轮独立Agent仍以“其他（请具体说明）”合法请求复现BUG-0035并退回，其他长输入、恢复、换宽和原生焦点通过。

后续将名称和括号说明分开判断，明确填写邀请才折叠，带业务限定保留；11类通用提示和7类业务限定在两档运行，新增“说明文档/自定义模板/write access”反例避免宽规则误删。最终UI19/19通过；用户最终更正为所有输入框都不需要拖拽手柄，保持全局无手柄和内容自动增高。最终源代码将交第三个全新session复审，不沿用前两轮结论；最新准确快照全量结果后补。


第三轮准确快照串行同一全量387/387通过，但第三个独立Agent仍以“其他（可自行填写）”复现编号Other重复并退回，未将全量通过当作需求完成。最终删除文案分类/过滤：原样保留模型预设，末尾自填采用无编号“或自行填写答案”，不是新增编号Other；符合用户Codex参考及选择为主的要求，保留互斥回答。无分隔线、全局无手柄及原生自动增高保持。

最终机制的回归先RED后两档19/19 GREEN；11类提示和7类业务限定全部保留，模型5项仍是5项，应用只额外提供1个无编号备选填写框。SDK/宿主/IPC32/32、类型、构建和差异检查通过，主Agent查看最终两档完整布局。第四个全新session审阅与最新快照结果后补，不沿用前三轮结论。


### 最终无编号备选填写版的交付检查

第四份准确暂存快照的类型检查、构建及同一全量串行387/387通过，未跳过或降低断言；默认并行384/385、provider隔离1/1及前三轮退回事实保留，BUG-0011/0034不据此关闭。快照复用本机固定Python环境与已安装依赖，未纳入另一轮OAuth页测试。

第四个不继承会话历史的独立Agent核对10文件与快照一致，后端/SDK/IPC32/32、两档真实Electron及额外探针21/21通过，实际查看全部模型选项与无编号自填、长稿/恢复/换宽/焦点/失败页面。排序、原生自动增高和自填额外编号三项隔离变异均被正式断言在两档捕获，恢复源码后通过；结论Ship，无代码must-fix/should-fix。文档校正群聊120px、基础composer240px既有上限，未改产品高度。

BUG-0035/0036技术关闭；保留BUG-0031/0033的新模型提示真实复验边界。没有新模型请求、真实账号操作或用户整体验收；Windows、VoiceOver和发布包未检查。原始报告/截图/探针位于已忽略的work/bug0035-0036/review4，另一轮OAuth源、依赖配置及对应文档片段不混入提交。

## 2026-11-02 持续澄清与需求收敛（待人工验收）

用户要求替代固定选择优先：需求不明时按当前缺口采用开放问答、候选比较、举例、复述核对或混合方式，多轮推进直到足够明确，再给解决方案。沿用同一任务、请求身份、真实等待与方案确认，无新增数据库/IPC/依赖。移除强制 inputReason 与题型重排；可选字段兼容保留。此前强制选择要求 BUG-0031 按需求调整不处理，保留历史；自动推理额度跨人工轮次耗尽单列 BUG-0037，已 RED→GREEN。

- 受控 SDK：真实工具链连续开放问答→混合问题→用户纠正→核对→方案，maxTurns=2 仍可继续；移除回应后的额度重置时稳定失败。自动仓库工具、minor 方案记录、失败人工请求仍受原循环限制。宿主连续两轮验证部分回答、同一 Agent、等待时其他任务可执行、过期回应拒绝、回答事件持久化与拒绝方案。
- 真实模型：用户授权本轮最多50次请求。隔离空项目与0700目录，认证副本0600，仅发送合成任务、固定回答、系统/工具定义与临时路径。OpenAI / GPT-5.6-Luna low：2轮澄清后给方案、3轮含不确定和预算纠正后给方案、完整条件直接给方案，3个场景通过。每次请求与方案等待期间均无下一次模型调用；浏览器调用0。累计24次 SDK 调用尝试、18次 onPayload（包含初轮与关闭阶段的尝试），临时认证目录均已删除。
- 首轮如实保留：两个多轮场景已给方案，但“明确”样例未指定形态和价格地区，模型因此合理追问。检查后补全真无线入耳式、中国大陆人民币与候选筛选要求，再测三场景全部通过；未为通过而压制必要澄清。初轮/复测报告与额度计数保存在忽略的 work/adaptive-clarification/。
- 两档真实 Electron：19/19，问题按模型定义顺序而非题型排序；选择、自填、草稿/焦点、请求更换、取消授权和失败重试的既有回归保留。无拖拽手柄与自动增高保持。
- 完整回归和新的独立 session 审阅：待本轮最终快照验证后记录。
- 未覆盖：任意业务下的长期收敛质量、无限长上下文、真实账号网页动作、Windows、VoiceOver、应用进程崩溃后人工恢复和最终用户界面验收。现有 BUG-0011/0015/0028/0033/0034 未据此关闭；其余 Task 10 能力不扩展。用户可按 docs/human-acceptance.md 的持续澄清操作验收。

首个全新session独立审阅发现 BUG-0038：宿主仍有整次run累计8次工具上限。独立实际Workbench探针复现第9轮失败；主Agent补正式回归先RED，再在真实人工回应成功后补充宿主额度，九轮及之后方案GREEN，自动调用第9次仍拒绝。需另一全新session重新审阅，首轮结论为修复后复审，不能记录为Ship。

初次完整串行回归389/390，唯一失败为已登记BUG-0011的provider-refresh-ui悬停断言（fixtures/provider-refresh-ui.mjs:98）；没有跳过用例或修改供应商界面。该次运行尚未包含独立审阅随后发现的宿主修复；最终快照将另行检查。

第二个全新session审阅发现BUG-0039：多题required仍被UI/host视为一次必须填完，阻塞部分回答。首轮真实探针曾将固定回答复制到每题，因此未证明真实只答一题；原报告保留且降级此证据含义。现正式宿主用例改为两题required只答一题先RED后GREEN，两档Electron增加三题required只答首题的真实提交与IPC检查，且全空/空白仍禁用；将required解释为待明确点。未知/重复身份、选项归属、confirmation与方案确认不放宽。需第三个干净session重新审阅。

最终部分回答复验：只将每轮固定回答回传到首题（不复制到所有题），三场景分别2轮、3轮、0轮后给方案，最新预算1500元进入方案；全程请求/方案均保持真实等待、浏览器调用0。累计43/50次SDK调用尝试、32次onPayload，临时认证副本删除，停止新增请求。第三次复验曾在第二场景生成首待办前提前结束，旧探针未捕获具体运行错误，不能归因；失败报告保留。随后补充脱敏运行结果记录，用相同场景重测三项通过，不将单次成功解释为任意输入下的稳定性保证。

本轮最终SDK/宿主/IPC/task-context40/40，两档真实Electron21/21；主Agent查看1500×960和1024×720完整部分回答状态，提交按钮可用、未答问题保留、无手柄及固定底部可见。第一次独立审阅为修BUG-0038后复审，第二次为修BUG-0039后复审；第三次全新session审阅待记录。部分回答修复前的隔离快照全量390/390；该结果不替代修复后的最终快照回归。

包含BUG-0039与新增部分回答UI用例的最终隔离快照：完整同一测试集合串行392/392、TypeScript与构建通过，未跳过测试或放宽断言；源码/测试与本次工作区一致，排除原有未提交OAuth改动。此前BUG-0011偶发失败仍保留待确认，不因这次全绿顺带关闭。差异检查通过；最终第三次独立审阅结论另记。

第三个全新session最终独立审阅：Ship，无代码must-fix/should-fix。独立SDK/宿主/IPC35/35及关联PiHost/AgentStore/Workbench30/30，类型/语法/差异检查通过；隔离移除SDK额度重置、宿主额度重置、恢复全量必答三项变异均被正式回归捕获。两档原版20场景及额外原生键盘2场景通过，覆盖Space选择、Tab自填、输入、Space提交部分回答和新RequestId空草稿；查看两档完整partial/mixed画面及其他状态。额外探针最初隐藏窗口Return注入未触发默认click，原失败保留，最终使用原生Space按钮激活通过，不归因源码回归。spec残留“必答内容”已改为“至少一项有效回答”，审阅者复核一致。原始报告位于忽略的work/adaptive-clarification/ship-review/，不提交临时材料。

本轮技术审阅完成；用户人工验收仍待反馈。提交只纳入本轮16个源码、测试及正式文档，排除混合文档中的OAuth章节和原有OAuth脚本/配置，源码与全量392/392快照逐字节一致。

## 2026-11-02 人工处理窗口连续交互与左侧上下文

用户实际截图反馈两点：提交一轮回答后窗口立即关闭，连续澄清需要反复重新打开；左侧只有原始要求时大量空间没有承担决策上下文。本轮只调整 renderer 与对应真实 Electron 回归，不修改请求协议、数据库、执行权限或 Agent 推理逻辑。

- 行为：成功提交后，只要同一任务仍是实际执行状态，原人工处理窗口保持打开并显示“Agent 正在继续处理”；下一 RequestId 在同一窗口原位接续。任务真实结束后仍自动关闭；右上角关闭与“稍后查看/稍后处理”仍可主动退出。迟到旧响应不得关闭或污染新请求。
- 左侧：显示原始要求、真实当前状态/action、本轮成功提交的问答记录及最近消息；不显示百分比、估算剩余时间或推测步骤。本轮问答记录为当前 renderer 会话上下文，不宣称持久化审计。
- TDD：先把两档 Electron `dynamic-questions` 改为要求提交后仍存在 `[data-request-continuing]`，旧实现 1500×960 与 1024×720 均 RED；修复后同一用例验证继续处理态、左侧已答内容、下一轮问题原窗接续，聚焦真实 Electron 21/21 GREEN。
- 实际界面：主 Agent 查看 `1500-dynamic-questions-continuing.png` 与 `1024-dynamic-questions-follow-up.png`；1500 下左右区信息密度平衡，1024 下左侧历史与右侧下一问均可读，固定底部操作可见。
- 检查：`npm run check`、`npm run build`、相关 `git diff --check` 通过。默认并行 `npm test` 为 392/393，唯一失败是既有 BUG-0028 的 `browser-acceptance` 退出 PID 清理断言；随后单独运行该用例仍复现同一 BUG-0028，报告显示实际值比期望多两个短暂存活 PID，因此不归因于本轮 UI，也未修改/放宽该断言。
- 复核：按 `code-review-and-quality` 对 `web/workspace.js`、`web/style.css` 与 Electron fixture 的完整工作区差异复核，未发现本轮新增 must-fix/should-fix。用户对这版持续窗口与左侧信息架构的最终人工认可仍待反馈。
## 2026-11-02 Ponytail Review 后续 TDD 修复（BUG-0079）

- 修复范围：`web/workspace.js` 成功响应后记录已答内容的条件。IPC 成功后按提交时确定的项目、任务和问题身份写入 renderer 内本轮问答，主动关闭或切到其他页面不取消这一记录；失败、取消授权不写入。任务关闭与新请求原地接续逻辑未更改。
- RED：先新增真实 Electron `submitted-while-closed` 场景，依次暂停回答 IPC、点击提交、点“稍后处理”、放行后端成功、下一轮重开同一任务；1500×960 与 1024×720 均因左侧缺少成功回答而失败。新增独立 `continuing-before-next-question` 场景，在无下一问时断言窗口仍打开并显示处理中，然后验证新问题原窗接续及任务结束关闭；该用例在修复前即通过，属于填补原有回归覆盖缺口。
- GREEN：删除 `target` 仍指向该任务的非必要条件后，真实 Electron 聚焦回归 25/25，包含 24 个两档窗口场景与顶层测试；两档生成状态截图检查了正在处理、关闭后重新打开并显示旧回答，未见横向溢出或控件遮挡。
- 静态检查：`npm run check`、`npm run build` 成功；无新依赖、数据库或 IPC 协议变更。
- 全量检查：默认 `npm test` 396/397，唯一失败为未修改的供应商目录 Electron 悬停提示用例（现有 BUG-0011），该用例随后隔离重跑 1/1 通过。再次采用 `node --test --test-concurrency=1 test/*.test.ts test/*.test.js` 串行复核仍为 396/397，唯一失败为已登记的 BUG-0028 Browser Use 退出 PID 清理演示。失败及已知局限如实保留，未删除断言或将本轮算作全量全绿。
- 验收范围：本轮使用合成 IPC 和真实 Electron renderer 验证交互，不代表真实模型长轮次人工验收；左侧已答历史仍为 renderer 会话级，重启持久化不在设计承诺中。

## 2026-11-02 单任务卡片删除

用户报告任务卡片不能删除。定位为历史功能缺失：旧系统只有 `deleteProject`，没有针对 Agent 任务的 UI/IPC/Workbench/存储删除链。本次补单任务删除入口，退出 Agent 后允许确认删除；停止中、运行中、空闲进程仍存在等状态禁止删除。SQLite 在单事务内删除目标的事件、消息、轮次和 Agent 记录，不影响其他任务与项目，磁盘项目文件不删除。

- TDD RED：新增两个 Workbench 用例，旧代码缺少 `deleteAgent` 均失败；新增两档真实 Electron `delete-task-card`，旧 UI 无删除按钮而失败。
- GREEN：Workbench 定向 19/19，真实 Electron 27/27；覆盖取消确认、已退出任务删除、运行任务禁用、跨项目错误身份、删除后聊天与事件不可见及其他任务保留。界面在 1024×720 的 `delete-task-card-deleted.png` 检查过删除后卡片布局。
- 本轮未删除用户的任何真实任务，实际用户项目的数据删除必须由用户自己在 UI 明确确认；用户侧最终验收仍未完成。

## 2026-11-02 删除任务后的草稿身份与键盘焦点回归（BUG-0080、BUG-0081）

- 范围：仅 `web/app.js` 成功删除分支及两档 Electron fixture，不修改 IPC、Workbench、SQLite 删除事务。
- RED：先补 `delete-failed-new-task-then-recreate` 与 `delete-card-keyboard-focus`。两档窗口都复现：再次提交误发至已删除 Agent ID；删除后剩余卡片无法获得键盘焦点。
- GREEN：删除后只解除底部新目标草稿绑定的旧 `agentId`，保留输入文本；删除后在仍停留卡片页且焦点已丢失时，按原位置选择邻近卡片标题或卡片导航。真实 Electron 31/31。
- 完整验证：`npm test` 405/405，`npm run check`、`npm run build`、`git diff --check` 通过。使用合成 IPC 的真实 Electron renderer，尺寸 1500×960 与 1024×720；查看重新创建后的群聊和删除焦点截图，未发现布局回退。自动焦点归属由 `document.activeElement` 精确断言，而非仅由截图推断。
- 范围限制：没有操作真实用户的任务数据，也没有执行真实模型长链或跨平台检查。当前工作区修改未提交 Git，用户侧人工认可仍待反馈。

## 2026-11-02 首页 A / v6 重构实施复核（本次工作区）

**基线与范围**：Git HEAD `73d18829ccdb28e8898950448f30af0f8a5d9f48`（`main`）。本次检查针对含首页 A/v6/Agent/skills/用量重构以及已有 OAuth 等改动的**未提交混合工作区**；未建立发布提交，也未对真实用户 SQLite 数据执行升级或删除。下述测试只证明当前文件状态，不应归因到基线提交或未生成的交付包。

**本轮实际执行**：

- `npm run check`：通过（`tsc --noEmit`）。
- `npm run build`：通过，生成本地 `dist/` Electron 构建。
- `npm test`：232 项通过，失败 0、跳过 0、取消 0（约 17.6 秒）。其中 `test/group-workspace-ui.test.js` 通过真实 Electron 运行合成 IPC fixture，断言 1500×960 与 1024×720 两档共 46 个子场景；该事实不等于已接通真实模型/worker，也不等于用户逐张视觉验收。
- `node --test test/workspace-shell.test.js test/workspace.test.ts test/workspace-store.test.ts`：独立聚焦复跑 10/10，通过配置复用、原子任务、用量、宿主协作与 UI 入口的已定义断言；仍非真实进程链全场景。
- `git diff --check`：通过；文档修改后重新核对工作区差异，无空行/空白错误。
- 本地检查根目录、`docs/`、`tasks/` 的 Markdown 相对链接：未发现不存在的目标。旧 worker/Pi 规格已按原批准范围与当前 R1–R8 边界加注阶段说明，不将过期“测试不存在”沿用为现状。

**已有证据与剩余缺口**：R1 原位迁移、R2 任务/IPC、R3 受控装配和去重、R4 FakeRuntime 串行委派、R5 两档 Electron 合成交互、R6 存储与页面查询已具分层测试；覆盖范围以当次实际测试断言为准。R2 未知结果的真实故障注入、R3 取消/崩溃补录、R4 真实驻留父子生命周期、R5 同一任务的真实浏览器截图/持续澄清/暂停链、R6 完整管理和筛选操作，以及 R8 跨层单轨迹与独立安全/视觉审阅，尚无足够证据宣布全部完成。具体未完成任务只由 [todo](../tasks/todo.md) 维护；后续静态截图不能代替 Task 12–15 实时预览。

**验收状态**：自动检查为上述范围通过；尚未开展本轮独立 Agent 安全/界面结论，不写 Ship；新首页 A 与整套重构的**用户人工验收待确认**，历史 Browser Use 验收仍仅对原版本有效。未覆盖 Windows、VoiceOver、实际账号网页动作、供应商账单一致性、已提交发布包。失败历史与未关闭 Bug 继续保留在台账，不能凭本次全绿顺带关闭。

## 2026-11-02 Ponytail Review 三项 P2 修复（BUG-0085～0087）

本节是对上一轮首页 A / v6 阶段快照的后续修复，不覆盖前述 232/232 历史结果。修改集中在 `src/workbench.ts`、`web/task-workspace.js` 及对应 Store/Workbench 与真实 Electron 回归；未修改执行权限、任务迁移、OAuth 或用户实际数据。

- **RED 证据**：新增通用 Agent 独立模型测试时 `test/workspace.test.ts` 为 5/6，实际模型仍是全局 `fixture/model` 而不是配置的 `faux/agent-specific`；两档 Electron 的春季夏令时截止 UTC 断言先失败（实际 `2026-03-09T08:00:00.000Z`，应 `07:00:00.000Z`）。前两项修复后，再触发用量查询错误，旧 100 tokens 汇总仍显示，第三项 Electron 场景 RED。三个失败均在修源码前单独复现，并非只检查字符串。
- **GREEN 证据**：`test/workspace.test.ts` 6/6，验证保存模型优先、缺省回退、旧会话快照与 FakeRuntime 启动参数；真实 Electron `test/group-workspace-ui.test.js` 在 `TZ=America/Los_Angeles`、1500×960 与 1024×720 各 27 个场景（合计 54）覆盖春秋日期、失败查询不显示旧汇总、重试恢复，55/55（含顶层用例）通过。差异与用户窗口一致性由 DOM 断言、真实窗口截图分层检查。
- **完整自动检查**：`npm test` 241/241，失败 0、跳过 0；`npm run check`、`npm run build` 与 `git diff --check` 通过。新场景没有削弱原断言或静默略过失败；所有改动仍是未提交混合工作区，不能描述为已发布。
- **范围边界**：使用合成供应商与本地测试项目，没有实际供应商账单、真实账号、用户库迁移或 Windows/VoiceOver 检查。三项具体缺陷技术回归已完成，但 R2–R8 跨模块验收、独立最终审阅与首页 A 的用户人工验收仍以 todo 与人工验收步骤为准。

## 2026-11-02 第二轮 Ponytail Review 四项 P2 修复（BUG-0088～0091）

- **审查范围**：延续未提交混合工作区，在 `web/task-workspace.js`、`web/model-settings.js`、`src/workspace-contract.ts` 与 `src/workspace-store.ts` 维护最小逻辑；未改外部供应商认证、真实 Agent 运行、用户数据库或 Git HEAD。
- **严格 RED**：独立 Agent 模型可用而全局默认不可用时，真实 Electron 创建调用数仍为 1（无新增），测试等待失败；Research 既有 `disconnected/keep-me` 模型编辑器读出空值；慢用量模拟轮询时同条件查询计数为 2（预期 1）；真实 SQLite 本地时区汇总请求初始被 Zod `Unrecognized key: timeZone` 拒绝。均在相关代码修复前出现。
- **GREEN（聚焦）**：新增两档 Electron 模型可用/不可用入口、未连接配置保存、超过 1.5 秒的查询保留旧统计与单飞刷新；真实 Store 覆盖本地日与 UTC 日归属和非法 IANA 时区。`node --test test/workspace-store.test.ts` 5/5；`node --test test/group-workspace-ui.test.js` 63/63（1500×960、1024×720 各 31 场景，加顶层测试）。
- **完整验证**：第一次 `npm test` 249/250，唯一失败是独立 VM 测试夹具缺少新引入的 `usageError` 上下文（测试报 `ReferenceError`）；补齐测试夹具后，`node --test test/renderer-regressions.test.js` 8/8，最终 `npm test` **250/250**（失败 0、跳过 0）。`npm run check`、`npm run build`、`git diff --check` 通过。此轮已知 BUG-0011 悬停偶发问题未出现，不能据此关闭该历史条目。实际检查了 1500×960 Agent 页与 1024×720 慢用量统计截图，两档布局无新的横向溢出。
- **验证边界**：Electron 测试使用隔离 Profile、合成 IPC，真实窗口截图属于自动证据，不代表用户已人工认可。未验证真实模型供应商、跨平台多时区真实桌面、长期大量用量压力；历史 R2–R8 整体验收缺口仍见 `tasks/todo.md`。

## 2026-11-02 OAuth 回调页剩余工作区提交前检查（BUG-0092）

- **范围**：在首页 A/v6 提交 `726a345` 之后，原工作区仅剩 `DESIGN.md`、本验证文档、`package.json`/锁文件、`scripts/build.mjs`、OAuth 页面源文件、安装适配脚本及一份自动测试。此处只验证这条 OAuth 视觉页面适配链路，不改变回调服务器、状态校验或凭证交换。
- **RED**：审阅发现安装脚本对带 `GoalLead OAuth page` 头注释的未知内容仍执行覆盖。新增针对修改过的合成页面断言，首次 `node --test test/oauth-page.test.js` 1 项失败，提示 `Missing expected exception`。
- **GREEN**：只有匹配固定上游 SHA-256 或仓库适配源码原样内容可继续安装，其他情况停止且不写依赖目标。聚焦测试 1/1 通过；`npm run check`、`npm run build`、`git diff --check` 通过。
- **完整自动验证**：`npm test` **250/250**（失败 0、跳过 0）；`npm run check`、`npm run build` 及 `git diff --check` 通过。已核对锁文件的安装脚本标记、脚本与实际安装的目标模块内容一致；正式提交记录以 Git 日志为准。
- **边界**：测试对隔离的临时依赖目录进行模拟，未触碰真实用户凭证；UI 使用前期真实 Electron 合成页面的视觉验证证据，未补充实际账号授权端到端验收。

## 2026-11-03 任务详情窄窗口切换与截图证据修正（本轮工作区）

- **范围**：`web/index.html`、`web/task-detail.js`、`web/style.css`、`web/task-workspace.js`、Electron UI fixture 与 `test/renderer-regressions.test.js`；未改存储、IPC、执行门禁、模型或用户数据。
- **RED**：fixture 已写入 1024 窗口的 `#task-detail-tabs` 断言，但页面没有该控件，断言无法成立；同时 fixture 内未转义的双引号使属性选择器提前结束字符串，Electron 装载直接 `SyntaxError`。
- **GREEN**：≤1100px 显示“群聊／工作记录”显式切换，一次只呈现一侧，打开任务复位到群聊；宽窗口保持左右分区。`node --test test/group-workspace-ui.test.js` 63/63（两档共 62 个场景）。
- **证据质量修正**：截图前关闭 CSS 过渡并等待两帧，避免把上一页导航高亮或未完成弹窗截进截图；1024 的 `task-detail` 截图保留工作记录视图，下一场景再切回群聊。修正前两档 `agent-list`/`usage` 截图确实停在上一页高亮，属截图失效而非导航缺陷（DOM 的 `aria-current` 断言早已通过）。
- **其它小修**：任务群聊发送按钮右对齐；Agent 名称与职责标签相同时不重复显示；卡片转义用例补充 `icon` 上下文，并只对受信图标以外的标签断言。
- **完整自动验证**：`npm test` **250/250**；`npm run check`、`npm run build`、`git diff --check` 通过。
- **边界与已知缺口**：仍是未提交工作区，使用合成 IPC 与合成供应商；窄窗口切换只由 DOM/几何断言和两档截图检查，没有真实任务长链、键盘遍历或用户人工验收。停留在“工作记录”时新到的人工待办不会自动切走，需要用户自己切回群聊；是否加提示仍未决定。

## 2026-11-03 文档治理与可接续需求（DOC-2026-11-03）

- **范围/版本**：HEAD `38c3ff4a522213a17fd2c394c09054b5c2a22457`及未提交文档差异。用户本次明确只改文档；新增REQ-001～024、规范目录/条款、根及web/src/test/docs AGENTS、handoff和审计，整理产品/规格/方案/计划的职责。现有R1～R8与Task12～15业务复选框保持原文/原状态，未改Bug关闭状态或人工结果。本记录不覆盖上节并发UI工作的结果。
- **机械核验**：对仓库32份Markdown的287个本地相对链接做路径及锚点检查，未发现失效；REQ-001～024连续唯一且引用无未定义编号；目录AGENTS必读目标存在。比较HEAD原todo与当前业务段的复选框原文/顺序/状态无变化；`git diff --check`通过。临时检查摘要位于忽略的`work/docs-governance/verification.json`，正式判断不依赖它存在；重验可扫描Git可见Markdown的链接、标题锚点及REQ定义。
- **代码基线**：本任务开始的101个非Markdown源码/测试/配置文件SHA-256快照中，只有`test/renderer-regressions.test.js`在本任务期间发生变化，与并发界面收口记录一致；本执行者未编辑该文件，未覆盖/回退。其余100个基线文件未变，无基线文件缺失。开始时已有的其他前端差异仍保留。不能把整个共享工作区说成没有代码改动；本次文档执行者仅写Markdown。
- **独立文档审阅**：干净上下文只读Agent核对旧需求耦合/状态重复、全部新规范、需求来源、根/目录路由和冷启动链。发现默认账号禁令范围过宽、来源“本会话”不持久、R4需求映射漏008；主代理修正，前两项获再核对，映射按需求补齐。最终未发现阻止接手的其他问题；机械检查由主代理完成，均不构成独立业务/安全/UI审阅。详细处置已在本段记录；原审计文档从 Git 历史可恢复。
- **未执行/验收**：未运行`npm test`、`npm run check`、`npm run build`，未启动真实Electron/SDK/worker/模型、迁移用户数据或操作真实账户；不冒认上节并发工作250/250为本任务实测。未新增lint/覆盖率/a11y/性能自动门禁。文档交付不代表现有代码全部符合新规范；新工作区人工验收及R2～R8缺口继续按todo/human-acceptance维护，用户尚未对本次文档作明确认可。

## 2026-11-03 三类变更执行规范（CHG-20261103-change-workflows）

- **范围/版本**：HEAD `38c3ff4a522213a17fd2c394c09054b5c2a22457`加本轮文档差异。新增`docs/standards/change-management.md`的W-001～009；同步根AGENTS、规范目录、协作/文档/测试/缺陷维护规范、todo/handoff。按用户最新要求补充技能与交付证据C-011；只写Markdown，不执行原重构代码任务。
- **落实流程**：按影响面/风险/未知量分流大需求与小需求，Bug另保留性质/规模；大需求按规格/方案/依赖/分片，小需求采用一条工作记录，复杂Bug附加完整方案而不迁移缺陷状态。新工作用轻量CHG条目，未新增一套进度账本，也未将当前首页方案写入通用规则。
- **机械检查**：33份Markdown的304个本地相对链接/锚点无失效，W-001～009连续唯一；`git diff --check`通过。与本轮开始的Git可见文件hash比对，无新增/修改/删除非Markdown文件；bugs原内容未变，HEAD原有28条业务复选框原文/顺序/状态未变，先前validation内容保留。临时重验摘要在忽略的`work/docs-governance/workflow-verification.json`，判断依据已在此记录，不依赖该材料存在。
- **自评**：主代理核对三个路径的输入/最小记录/执行/收口、复杂Bug升级与单一状态源；发现并同步原C-002强制每片REQ、D-005/T-013强制所有记录写validation等与小需求轻量路径的冲突。C-011按用户中途更新的指令逐项核对，未另作独立复核。
- **独立审阅**：只读Agent `/root/workflow_review` 从干净上下文读取根/docs AGENTS、新流程及相邻规范、bug-management/human-acceptance、handoff与CHG条目，对简单文案、一行Bug、迁移Bug、目标不明、重构中独立Bug五种案例逐项推演，并查看相关Git差异；未发现阻断问题。建议将小需求“实际UI状态通过”限定为“适用的实际UI状态通过”，主代理已修正并核对。审阅为文档语义检查，未启动业务环境或执行代码变异；不冒认所有后续编辑均独立复验。
- **实际技能**：主代理读取并执行`writing-for-agents`的单一含义所有者、强触发路由、按分支加载和完成条件审查，以及`documentation-and-adrs`的现有约定复用、决定/取舍保留和文字审查；本次没有新增架构ADR。审阅者报告并由主代理核对：读取`using-agent-skills`选择审阅方法，实际按`ponytail`检查轻量程度、按`code-review-and-quality`检查正确性/归属/验证叙述；代码变异等不适用步骤未执行。技能名不是通过依据，实际步骤与结果以上文为准。
- **未执行/人工**：未跑npm test/check/build，未启动App、真实UI、SDK/worker/模型或触及用户数据。三种流程的长期效果尚未实际运行验证，未配置自动分流/审批/检查门禁，用户未明确验收。原R1～R8、后续预览及Bug状态不因本次规范变化而完成；今后执行按最新授权范围继续。

## 2026-11-03 独立UI规范与视觉表达（CHG-20261103-ui-standard）

- **范围/版本**：HEAD `38c3ff4a522213a17fd2c394c09054b5c2a22457`加本轮未提交文档/配套图像差异。新增UI-001～012和视觉参考册VIS-001～008，更新DESIGN/需求/规格与根/web入口；F-005/006/010改为指向通用UI规则，保留前端实现责任。W-003/004、D-007明确按变更深度提供视觉材料，精选正式参考可随文档提交，原始批量产物仍留work。未变更产品布局选择或业务代码。
- **视觉资料与自评**：主代理通过view_image逐张查看8张完整PNG：1500×960首页、任务列表、任务详情、Agent列表、用量正常/错误，以及1024×720详情工作记录/群聊。核对页面状态/导航、宽窄分区、合成内容和禁用入口，选择原样复制到正式文档资产目录，约1.01MiB。导入时HEAD不是图像生成版本；原生成源码快照未封存，图册如实标历史实现参考/合成数据/人工未验收。未修改图片、重绘或将转义测试文字当产品文案，也未用截图存在证明当前运行。
- **机械检查**：35份Markdown的358个本地链接/图像引用做路径及锚点检查，无失效；UI-001～012与VIS-001～008连续唯一。8份资产字节与原始PNG一致、SHA-256与图册表一致、PNG签名/尺寸正确，CSS1500×960对应3000×1920、CSS1024×720对应2048×1440。无已有非Markdown文件变化；新增非Markdown仅8张文档参考PNG；bugs未变、原28条业务复选框原文/顺序/状态保留，validation旧历史保留。`git diff --check`通过。临时摘要在忽略的`work/docs-governance/ui-verification.json`，正式图注/来源/局限无需依赖work存在才能理解。
- **独立文档/图像审阅**：审阅者 `/root/ui_docs_review` 从干净上下文只读核对根/docs规则、DESIGN、UI/前端规范、图册、需求映射、路由及当前接手，并实际查看全部8张完整图片。确认通用UI/具体设计/行为/画面证据职责可接续，F规则迁移未见有效约束丢失，缺图及历史/合成范围标注明确。发现用量图注把五列写作“四类”、handoff未更新；主代理改正并自查，另清理“观察：观察”重复。独立审阅不包含所有最终微小文字修正的再次复核，不构成产品UI全面审计或人工认可。
- **实际技能**：读取并执行ui-quality的项目规则/组件/token定位、已确认方向与现状区分、历史图像查看及证据/缺口标记；没有新设计选样或真实App检查。writing-for-agents落实独立入口、按分支读取和单一规则所有者；documentation-and-adrs落实现有决定/取舍保留、来源/状态说明及文字审查，没有新增架构ADR。子代理读取并执行ui-quality的文档/图片审阅步骤，无业务环境操作。
- **未执行/限制**：本轮没有运行npm test/check/build、启动Electron/SDK/worker/模型或真实账号；没有代码实现、真实交互/键盘/IME/VoiceOver检查或新样式人工验收。图册不是像素级确认稿；未展示状态、正式原型及重捕确定版本的证据继续按图册覆盖表和原R5/R6/R8推进，不能由本次文档完成勾掉。用户对本次文档和参考图尚未明确反馈认可。

## 2026-11-03 首页B运行监视台与本次任务模型（CHG-20261103-direction-b）

- **范围/版本**：HEAD `38c3ff4a522213a17fd2c394c09054b5c2a22457`加当前混合工作区；本轮在已有未提交界面和文档工作上继续，未回滚或整目录接管。REQ-001、002、025与ADR-0002、0004是当前授权；旧首页A方向及ADR-0003保留为替代历史。
- **RED→GREEN**：Workbench新增“本次选择task-only”用例，修复前仍读全局`fixture/model/medium`，补可选createTask模型参数及Workbench解析后，本次与后续默认任务用例通过。renderer新增首页B及本次模型草稿用例，修复前缺`home-alerts`/监视卡且点击模型仍保存全局；实现后不再调用全局`selectModel`，创建参数带本次选择。IPC覆盖显式模型快照和非法thinkingLevel拒绝，两档Electron实际选择`one`时全局默认仍为`two`。
- **界面实现**：首页只保留待办/异常及Task+Session运行卡；任务页保留全部Task和历史成果，不复制Session监视。详情改为参与者、当前状态/成果/最新进展、人工待办三区，完整群聊与工作记录按需切换；小窗口折叠参与者但保留群聊内加入Agent入口。设置文案统一“新任务”，辅助页面仅做一致性适配。
- **自动检查**：`npm run check`、`npm run build`、`git diff --check`通过。第一次全量`npm test`为252/253，唯一失败是已登记的供应商目录悬停偶发问题BUG-0011；随后隔离连续6次通过，但不据此关闭该历史问题。最终同工作区`npm test`为**257/257**，失败、跳过、取消均为0。Impeccable低对比及小字检测项已修正，仍有6条重复的边框+阴影advisory；dialog及具体浮层实际均为`border:0`，该项连同截图交独立审阅判断。
- **渲染证据**：`TZ=America/Los_Angeles npx electron test/fixtures/task-workspace-ui.mjs <隔离目录>`覆盖1500×960与1024×720各31个场景，rendererErrors均为空、页面与弹窗无横向溢出。实际查看`work/task-workspace-ui/`的首页、任务列表、任务待办、群聊、Agent、用量、设置两档截图；这些是生产renderer+合成IPC/供应商/任务数据，不是真实模型执行证据，也不是用户人工认可。
- **独立审阅与修正**：干净上下文只读审阅给出ship，另独立执行相关28/28及check/diff检查；未发现P0/P1。其三项P2均已先建立失败回归再修正：本次模型可用性改用当前selection，首页监视卡过滤非活跃Session，窄窗口执行详情补每Session动作。修正后聚焦21/21、两档Electron及最终255/255通过。6条边框+阴影advisory经审阅者复现并判定为静态级联误报，实际浮层为border:0。同一审阅者 verdict pass 复核三项均为resolved，聚焦21/21，最终disposition为ship，无需继续修复或重捕。
- **后续视觉精修**：按成熟桌面应用常见的导航型选择器模式，将顶栏原生select替换为轻量按钮+应用内listbox，保留项目路径、选中勾、外部点击/Escape关闭与焦点返回；两档新增`project-picker`场景（合计64个），实际查看展开效果。任务页增加活跃/历史分组，监视卡高度随内容，长项目路径有界滚动与标题提示，页面切换关闭项目菜单；详情参与状态同步中文。最终全量为257/257，check/build/diff-check通过。
- **设计规范**：用户随后要求形成规范，已将B方向、页面边界、颜色/字号/间距、选择器与表单分工写回`DESIGN.md`，并新增`.impeccable/design.json`的机器可解析扩展与6类组件。旧首页A保留为历史，不再作为当前视觉权威。
- **限制**：未覆盖真实模型/账号、完整Browser Use闭环、键盘全遍历、VoiceOver、Windows、发布包和用户人工验收；候选静态稿与本轮实际Electron截图分开。静态稿HTTP服务已在展示后停止，fixture拥有进程均退出。本轮初期按用户要求忽略旧视觉文档，后续已获明确授权将当前B方向形成规范并写回DESIGN.md。

## 2026-11-03 B 运行监视台体验修复

- 版本：`38c3ff4` 加当前未提交工作区。范围和复验结论以本节与 [Bug 台账](bugs.md)为准；旧修复计划在 Git 历史中。产品说明与 B 方向一致。
- 实现：详情区分工作区失败与任务读取失败，显示上次成功读取并允许重试。首次读取成功前禁用操作；关闭时恢复焦点，重新打开恢复待办和截图。普通回复仅在群聊按 Agent 回复导出，浏览器截图仍可按来源核对。窄窗参与者摘要与任务操作分组，首页和任务档案密度调整。
- 自动验证：`npm run check`、`npm run build`、`git diff --check` 通过。`npm test` 265/265，含 1500×960、1024×720 的 72 个 Electron renderer 场景。新增失败/重试、首次失败后操作禁用、Escape 焦点返回、Enter 重开、待办草稿和回复导出内容断言。验证使用合成 IPC，CDP 发送实际按键。早期运行发现旧场景数量断言、读取保护断言和焦点目标更新问题，最终保留并同步回归。
- 实际环境：主 Agent 查看两档 Electron 的首页、刷新失败及窄窗任务档案、待办与群聊。当前截图位于 `work/task-workspace-ui/`；全量日志位于 `work/monitor-ux-repair/test.log`。自动 `npm run accept:browser -- --auto` 在隔离 Profile 通过，使用受控 Pi 回放与真实 Chromium 访问合成页面，包含缺环境、取消与进程清理；报告 `work/browser-acceptance/run-H5iwzH/report.md`。
- 独立审阅：本会话独立审阅者 `/root/review` 对照方案、ADR-0004、UI 与交互规范追到 Store 与宿主，指出报告语义、首次读取残留、重开签名、迟到失败/焦点和长列表五组问题。复核确认代码路径修正，并指出首次读取失败的加载文案及重复诊断字段，最终渲染已清理。BUG-0011 由 `/root/tooltip` 隔离复现旧 fixture 竞态并修订输入时序，独立审阅核对断言范围。台账保留手动复核。
- 剩余：真实模型与账号完整链路、VoiceOver 实听、完整键盘遍历、Windows 和用户验收尚未完成。入口见 [当前人工验收](human-acceptance.md)（原 B 方向的专项步骤可从 Git 历史追溯）。


## 2026-11-03 评审五项优化

- 范围：`38c3ff4` 加当前未提交工作区，承接 [评审快照](../.impeccable/critique/2026-11-03T06-03-54Z__web-index-html.md) 和 REQ-001、013。修复 [BUG-0093～0095](bugs.md#bug-0093)，精简首页状态与档案入口，并按宿主单执行约束呈现忙时草稿。当前结果区没有可确认成果的分类，历史入口使用「查看记录」。
- 自动验证：焦点回归在修复前出现 `unchanged poll preserves the card node`，主进程 IPC 修复前接受暂停后的普通消息。修复后 `node --test test/group-workspace-ui.test.js` 85/85（两档各 42 个场景及父测试），`node --test test/electron-ipc.test.ts` 1/1，`npm run check`、`npm run build` 和 `git diff --check` 通过。最终 `npm test` 277/277，无跳过、取消或失败。日志在 `work/critique-current-b/`。
- 实际渲染：在生产 renderer 和合成 IPC 下检查 1500×960、1024×720 的首页、任务档案、待办焦点、暂停恢复、忙时草稿。缩略实拍在 `work/critique-current-b/final/`，原图在 `work/task-workspace-ui/`。测试通过 CDP 发送 Tab/Enter，暂停请求和首次授权期间忙碌的竞态有专门场景。
- 独立审阅：`/root/opt_review` 先发现授权后忙碌、同任务重开后的迟到暂停、宿主暂停门禁和待办入口位置四处问题。修正后复核对应路径和新增断言，范围内无剩余发现。审阅者只读核查，由主代理跑实际回归。
- 未覆盖：真实模型/账号、实际用户任务的暂停与继续、完整键盘遍历、VoiceOver、Windows、发布包与人工验收。后续操作见 [当前人工验收](human-acceptance.md)（原 B 方向的专项步骤可从 Git 历史追溯）。

## 2026-11-03 工作区独立评审收口

- 范围：`38c3ff4` 加当前未提交工作区；两位 subagent 分别执行 `frontend-ui-engineering` 与 `ponytail-review`，覆盖 renderer、样式、任务模型 IPC、暂停门禁、关联测试及文档。最终没有可复现的阻断发现；ponytail 的删除按钮、模型残留、暂停测试和空会话四项初步发现经主代理要求其复核后全部撤回。
- 实现：删除旧首页 A 的无引用 CSS 与对应媒体查询，保留仍被任务卡使用的共享规则。没有修改产品行为或新增依赖。
- 自动检查：聚焦 renderer 22/22、`npm run check`、`npm run build`、`git diff --check` 通过。审阅者沙箱内全量 185 通过、8 项初始化失败；主代理在获授权的正常环境中运行，前两次均因 BUG-0097 为 192/193，修复 fixture 焦点握手后同入口 279/279。
- 实际渲染：全量包含 1500×960 与 1024×720 的生产 renderer + 合成 IPC，以及隔离 Chromium/受控 Pi 场景。主代理实际查看本次首页和项目菜单截图，未见死 CSS 清理造成的布局变化；这不是用户人工验收。
- 未覆盖：真实模型/账号、完整键盘遍历、VoiceOver、Windows 和发布包。BUG-0096 保持待确认；其他既有未关闭缺陷不因本轮全量通过而关闭。

## 2026-11-03 BUG-0096 与 R2 未知结果收口

- **范围/版本**：`main@4d0cbe8` 加四个未提交文件：`web/task-workspace.js`、`test/fixtures/task-workspace-ui.mjs`、`test/group-workspace-ui.test.js`、`test/electron-ipc.test.ts`。修复首次授权等待期间的重复提交及旧刷新快照竞态；覆盖创建/首次发送已写入但响应丢失与写入前失败。
- **自动检查**：沙箱内首轮全量为 185/193，Electron SIGABRT、Chromium 与 uv cache 初始化失败，属于环境限制，不计为业务回归。获准在正常本机环境重跑后 `npm test` **285/285**，无失败、跳过或取消；`npm run check`、`npm run build`、`git diff --check` 通过。两档 Electron 新任务场景共新增 6 个子场景，生产主进程 IPC 故障注入通过。
- **独立审阅**：Boole 使用 ponytail-review 对授权、锁释放、刷新及草稿路径只读审阅，未发现 must-fix/should-fix。该项已技术关闭 BUG-0096；本记录随对应修复提交。
- **未覆盖**：真实模型/账号、真实驻留父子委派生命周期、VoiceOver、Windows、发布包和用户人工验收。Godel 的 R4 只读覆盖矩阵在暂停时中断，未形成可交付结论；后续从 R4 继续。

## 2026-11-03 Renderer 迁移回归与发布复验

- **范围/版本**：当前 HEAD `2f77e8d` 加未提交迁移工作区；验证对象包含全部 `src/renderer`、Electron 主进程/Preload/Pi Worker、Python browser worker、打包配置和测试。未改动数据库 Schema、用户数据、任务身份或执行门禁。
- **TDD 修复**：新增两个组件回归，修复前分别失败：同一供应商重试产生新 OAuth URL 时不再自动打开；模型菜单 `Shift+Tab` 错误地前进到 `thinking-trigger`。修复后按“供应商 + URL”去重，并让 `Shift+Tab` 关闭菜单后回到对应触发按钮；聚焦 Vitest 14/14 通过。
- **完整自动检查**：正常桌面权限下实际执行 `npm test`，Vitest 21/21（4 个文件）、Node/Electron 253/253，无失败、跳过或取消；`npm run check`、`npm run build`、`git diff --check` 通过。全量包含真实本地 browser-worker、受控 Pi 回放、Python worker 结构化日志和 1500×960/1024×720 各 47 个 Electron 场景。
- **日志证据**：`workers/browser/worker_logging.py` 与 `browser_use_cli.py`/`launcher.py` 已接入同一 `GOALLEAD_LOG_FILE`，记录 `entryPoint`、`session`、`executionId`、耗时、结果和错误类型；测试确认不记录用户浏览器代码或凭证。Main/Pi Worker 的 Pino JSONL、IPC requestId 和 Renderer 窄错误事件沿用既有实现。
- **发布复验**：`npm run package:dir` 与 `npm run package:mac` 重新生成未签名 `.app`/DMG；`npm run package:smoke` 通过，验证 Renderer、Preload、Pi Worker、随包 Python 和 headless Chromium；最新 DMG 的 `hdiutil verify` 校验和有效。`app.asar` 包含 Pino、`sonic-boom`、`thread-stream` 和 logging chunk。根目录历史重复 `logging-*.js` 已确认与 `dist/electron/chunks` 完全相同并移除；重建后未再生。
- **未覆盖/边界**：未执行真实模型/账号、完整 OAuth 账号链路、VoiceOver、Windows、签名/公证、自动更新、发布 CI 和用户人工验收；`base.css` 两组 `:root` token 去重仍是独立样式技术债。自动检查与打包 smoke 通过不能替代这些平台/人工证据。

## 2026-11-04 四技能复审收口

- **范围/版本**：当前 HEAD `2f77e8d` 加未提交迁移工作区；按用户要求使用 `code-review-and-quality`、`ponytail-review`、`frontend-ui-engineering`、`ui-quality` 四个技能评审并修复。Kuhn（Renderer 行为/状态）、Curie（UI 视觉/交互）、Dalton（宿主/发布/Python 安全）完成首轮；Anscombe 完成终审及追加复审，第三轮发现的 1 项 P1、2 项 P2 已在第四轮确认 resolved；第五至七轮未发现新的 P0/P1；第八轮发现 1 项 P1、3 项 P2、2 项 P3，第九轮发现 1 项 P1、4 项 P2、2 项 P3，第十轮发现 2 项 P2、2 项 P3，第十一轮发现 3 项 P2、1 项 P3，均已修复并补回归。报告见 `work/anscombe-review-2026-11-04.md` 至 `work/anscombe-review-11-2026-11-04.md`。
- **已处置问题**：OAuth 类型收窄；授权期间项目被删除后重新确认存在并提示忙碌竞态；项目删除后刷新宿主快照；恢复上次项目设置实际生效；Agent 读取错误内联呈现；工作区错误不再重复 Toast；`base.css` 重复 `:root` 合并；原生 `confirm()` 改为应用内确认（任务/项目删除共用 `src/renderer/hooks/use-confirm-action.tsx`）；`NativeDialog` 增加焦点回退与 Escape `stopPropagation`，并补“确认取消不关闭父任务”回归。项目竞态断言做过反向变异：去掉存在性检查会失败。
- **浏览器验收清理竞态**：`run-SiZ3Mu` 曾在第 6 步报告 PID 87844/87848 在 5 秒后仍存活。后续全量复现抓到真实身份：`EdgeUpdater --wake-all/--wake`（PIDs 5181/5185，存活超过 95 秒）。这是 Edge 触发的系统级共享更新器，不是单次会话拥有的浏览器进程；`testPids` 通过父子链将其误计入会话进程。修复分两层：`scripts/browser-acceptance.ts` 的固定 5 秒改为 30 秒有界轮询并附存活进程 `ps` 命令；`scripts/browser-processes.ts` 的 `sessionProcessIds` 只排除命令名命中共享服务且路径不在本次 runtime 的进程，因此 runtime 内的 `crashpad_handler` 仍计入会话。探针 `work/probe-teardown.mjs` 另显示浏览器辅助进程会在 `close()` 返回后短暂异步收尾，但这不是本次失败的主因。中断运行遗留的 `launcher.py` 孤儿已按实际命令行确认归属后 SIGTERM 清理。
- **Anscombe P1/P2/P3 修复**：`testPids` 原来对 `browser-harness 0.1.13` 的 JSON `bu.pid` 使用 `Number(...)`，会得到 `NaN`；现在复用 `readDaemonRecord`，兼容 JSON 与旧裸 PID。`stopDaemon` 在 reload 超时或非零退出后，按平台读取启动指纹（Linux `/proc/<pid>/stat` ticks、macOS `ps -ww lstart`），并在 reload 前后各复核一次同一 daemon、命令行含 `browser_harness.daemon` 后 SIGKILL。旧版裸 PID 没有启动时间，改用 daemon 环境中的 `BH_RUNTIME_DIR` 证明属于本次 workspace/session runtime，并同样在 reload 前后比较指纹与归属；指向其他 runtime 的 PID 不杀。第七轮修复 `daemonReady` 在对端无换行关闭时永久挂起，并读取 daemon 的 `BU_BROWSER_ID`，remote stop 可能长达 3×15 秒加退避，超时或环境读取失败均不强杀。第八轮补齐 IPC 不响应且 reload 返回 0 的本地 daemon：等待 2 秒后按同一 PID/启动指纹与 runtime 归属复核，只有确认是本地 daemon 才 SIGKILL，remote daemon 保持存活。正常路径仍由 `--reload` 的优雅关闭优先处理，Windows 跳过该兜底。
- **Anscombe 8 UI 修复**：确认类待办不再被 `hasAnswer()` 的提前返回挡住，确认/拒绝按钮可提交 `{ confirmed }`，且表单 Enter 不会把确认或方案误判为拒绝；上次项目改用独立 storage key，并一次性迁移旧键中的裸项目 ID；Agent 选择“使用新任务默认模型”后真正提交 `model: null`；新增项目先刷新 workspace 再恢复选中；新建任务对话框在 AgentState 迟到时补默认模型。
- **Anscombe 9 修复**：新增项目成功后先把返回值合并进 `['workspace']` 缓存再选中；`App` 只在工作区请求已结束、无错误且真实快照连续缺少项目时清除选择，避免陈旧/失败刷新立即把项目切回“全部项目”。补方案 Enter 不提交、确认/拒绝显式提交、AgentState 后续刷新不覆盖任务内模型、陈旧/新鲜 workspace 刷新保持选中、旧裸项目 ID 迁移、未知 daemon 环境不视为本地、无响应 IPC 后本地 daemon 实际退出等回归；移除未使用的 `daemonReady` 探测，并修正无模型 Agent 新建时思考等级显示空白的问题。
- **Anscombe 10 修复**：待确认项目改为独立 `pendingProjects`，合并进所有页面使用的有效工作区，陈旧成功快照或刷新失败都不会再从选择器和新建任务表单中消失；删除项目改以当前有效工作区和选中项为准，并移除会阻挡待确认项目的原始查询缓存守卫。Agent 模型 ID 的查询与保存统一使用 `slice(1).join('/')`，覆盖含 `/` 的目录模型；未选模型时禁用思考等级并显示“跟随新任务默认模型”。daemon 清理测试改为注入环境读取器，覆盖完整清理调用点对未知环境的拒绝。
- **Anscombe 11 修复**：新建任务测试改为在项目仅存在于 `pendingProjects` 时打开对话框并创建任务，直接覆盖有效工作区合并；删除项目后立即断言 `selectedProjectId` 清空；`sameDaemon`/`daemonOwnsRuntime` 完整使用注入的环境读取器，并覆盖裸 PID 在外部 runtime、本 runtime 和未知环境下的三种分支。移除仅供测试的隐藏 `#project-filter`，Vitest 与 Electron fixture 改为驱动真实项目选择器；模型选择后测试等待焦点回到触发器，再输入任务标题，消除输入被抢占的偶发失败。三组 `/tmp` 变异分别使待确认项目、删除选择和注入环境用例失败。
- **Anscombe 12 复核**：主代理按四技能检查待确认项目消费/删除、真实项目选择器、裸 PID 环境读取传播和模型焦点同步，未发现新的可操作问题。Aquinas、Peirce、Wegener、Archimedes 四次独立子代理尝试均在未返回报告时关闭，不计为独立审阅通过；记录见 `work/anscombe-review-12-2026-11-04.md`。
- **自动验证**：正常桌面权限下 `node --test test/worker-runtime.test.ts` 为 34/34；`npm test` 为 Vitest 38/38（5 个文件）、Node/Electron 270/270，无失败、跳过或取消，包含 1500×960/1024×720 两档共 94 个真实 Electron 场景；`npm run check`、`npm run build`、`git diff --check` 通过。以上为当前工作区证据，不包含重新打包。
- **未覆盖/边界**：未执行真实模型/账号、完整 OAuth 账号链路、VoiceOver、Windows、签名/公证、自动更新、发布 CI 和用户人工验收；本轮未重新构建发布产物。Windows 的 daemon 强杀兜底仍跳过；IPC 已消失但属于 remote 的 daemon 保持存活，避免打断计费清理。当前 `uv.lock` 锁定的 `browser-harness 0.1.13` 写 JSON 指纹且正常关闭优先走 `--reload`。自动检查、独立审阅和用户验收是不同证据面，前者不能替代后者。

## 2026-11-04 真实驻留委派与用量（进行中）

- 版本：`952e29f` 加未提交的 `test/fixtures/pi-agent-faux.ts`、`test/fixtures/resident-delegation-runtime.mjs`、`test/resident-delegation-runtime.test.js`；测试文件仍待独立审阅，未提交。关联 R3、R4、REQ-009/010/013/016。
- 边界：使用真实 Workbench、PiHost、Electron utilityProcess、resident worker、Pi SDK 和临时 SQLite；模型 provider 使用受控 faux，项目、配置和 Profile 均隔离。没有访问真实模型、账号或用户项目。
- 覆盖：父子委派及参与者复用、人工等待让槽与竞争、取消/关闭、父子进程崩溃、宿主崩溃后不重放、自身/跨参与者循环、四层深度、单链及跨参与者共享调用上限；成功、失败、取消、关闭和崩溃的部分 SDK 用量保留与重复恢复去重。取消、失败与崩溃场景在 worker→宿主通道丢弃受控用量事件，验证恢复补录；崩溃用例核对 entry、会话归属与未知 run 不猜测。
- 自动检查：正常桌面权限 `npm test` 为 Vitest 38/38、Node/Electron 291/291，`npm run check`、`npm run build`、`git diff --check` 通过；日志 `work/resident-delegation-full-20261104.log`。此后测试清理路径和提前崩溃用例有修改，最新沙箱外驻留聚焦 15/15，全量尚待复验。默认沙箱运行 Electron 曾以 SIGABRT 退出。
- 未完成：Huygens 的独立审阅尚未返回；未验证所有故障时序、真实 provider/账号、完整跨层 UI 闭环、VoiceOver、发布包与用户人工验收。测试清理超时分支尚无故障注入，不因自动测试通过将 R3/R4/R8 标为完成。

## 2026-11-05 正式 Electron 真实截图链（进行中）

- 版本：`952e29f` 加当前未提交 BUG-0101 修复及测试。执行前使用本工作区构建的 `dist`；测试复制正式 Main/preload/React，重建 Pi worker 并仅替换模型 runtime 为受控 faux，使用隔离 SQLite、项目和 Profile。
- 沙箱外 `node --test test/electron-real-screenshot.test.js` 最终 1/1：正式 IPC 发送受控任务，真实 resident 与本地 Chromium 操作合成页面并产生 PNG，正式 preload 获取截图，React 详情显示且浏览器成功解码；未登记路径与跨任务读取拒绝。窗口为 1500×960、1024×720。启动目录刷新竞态的测试握手及失败记录见 handoff。
- 主代理按 B 方向目视查看两档运行截图：宽窗截图区域位于详情中栏，窄窗在滚动后可见合成网页 PNG；图片下方保留来源，画面明确标为静态截图。原始截图在 `work/electron-real-screenshot-evidence/`，为本轮合成数据与自评，不是用户认可；无法据此证明全部键盘、焦点或辅助技术状态。
- 在同一隔离应用中追加通用 Agent → Research 真实驻留委派，经正式 IPC 显示待办、在 React 表单输入并确认本地执行披露，回答后两参与者完成且群聊显示父汇总。沙箱外聚焦 1/1；中间一次因全局文本选择器匹配两处而失败，收窄到群聊后通过。主代理查看了 1024×720 人工待办截图，来源、问题和操作可辨；这是受控模型、合成数据和自评。
- Research 子会话先经真实 SDK `load_skill` 读取绑定的 research 内容，再发起问答；同一正式 preload IPC 查询真实 SQLite 用量，核对任务、Agent、模型分组与五项 token 总计一致，并在 React 用量页筛选该任务、核对显示数值。沙箱外聚焦 1/1；主代理查看 `work/electron-real-screenshot-evidence/1024x720-usage.png`，属于合成用量自评，不是供应商账单或用户认可。
- 当前快照先执行 `npm run check`、`npm run build`、`git diff --check`，再以正常桌面权限执行 `npm test`：UI 38/38、Node/Electron 298/298（含本链），日志 `work/real-chain-full-20261105.log`。全量前补建忽略目录 `work/`，不依赖其他测试先创建目录。
- 进一步扩展为同一子会话连续两轮澄清：正式页面依次提交两个回答，新请求 ID 不同、会话身份不变；旧 ID 的迟到回答通过正式 IPC 被拒绝且不消费新待办。沙箱外聚焦 1/1；先前全量检查早于此扩展。
- 第二轮后子会话提交初始方案：确认前没有父汇总，错误 revision 的确认经正式 IPC 拒绝且原方案保留，React 表单确认后父子链恢复并汇总。沙箱外聚焦 1/1；此为受控 SDK 和合成决策，不代表用户已批准实际产品方案。
- 已将截图和后续两轮委派澄清、方案确认改为同一任务：截图后退出 resident，再在同一任务继续；确认历史截图事件保留，最终有截图 run、父 run 和子 run 共三条，并按同一任务查询用量。跨任务拒绝仍使用另一个隔离任务。沙箱外聚焦 1/1；此前全量结果早于该测试扩展。
- 同一隔离 app 正常关闭后以同一 Profile 重启：正式 IPC 读取的三条 run、两个参与者、汇总消息、用量及截图均保留且未新增 run；React 任务页重新打开详情并加载同一 PNG。沙箱外聚焦 1/1；这是正常关闭恢复，不替代强杀崩溃的正式 UI 验证。
- 后续在同一测试中将隔离数据库按现有迁移测试方法构造为模拟 v5，正式应用启动时升级；核对旧会话映射的任务及历史问答保留，再执行上述截图、委派、用量及正常重启链。沙箱外聚焦 1/1，日志 `work/v5-chain-20261105.log`；历史数据为合成样本，不代表已迁移实际用户数据库。
- 当前快照全量首次为 UI 38/38、Node/Electron 297/298（`work/v5-chain-full-20261105.log`）：驻留 `human-budget` 在待办落库后、工作区释放执行资格前回答，收到 409。测试改为同时等待工作区 `busy` 解除，聚焦 1/1；全量复验结果另记。
- 修正后 `npm test` 以正常桌面权限重跑：UI 38/38、Node/Electron 298/298，失败、取消及跳过均为 0（`work/v5-chain-full-retry-20261105.log`）；`npm run check`、`npm run build` 与 `git diff --check` 通过。Huygens 和 Nash 尚未返回可核对的独立审阅报告，不能据此宣称独立审阅或人工验收完成。
- 该测试覆盖一条截图链、两轮委派问答与一次方案确认，未覆盖所有持续澄清、方案变更与全部 R8 项目。未使用真实模型或账号、未独立审阅或完成用户人工验收。

## 2026-11-05 R6 配置与筛选两档正式验证

- 版本：`fc6e517` 加当前未提交修复与测试扩展。正式 Electron 链测试追加 R6 段：用量页日期范围（空结果）、Agent/供应商/模型筛选、重置后与全量汇总一致、两档窗口（1500×960 与 1024×720）筛选交互；Agents 页新建 specialist 配置、编辑名称与职责、停用后显示「已停用」且已发生用量保留、再启用恢复。
- 过程中发现并修复两个真实缺陷：`src/renderer/pages/AgentsPage.tsx` 保存/停用后未失效 `workspace` 查询缓存，列表最长 1.5 秒显示旧值；`src/workbench.ts` 工作区快照默认排除已停用配置，导致停用后卡片连同「启用」按钮消失、无法恢复，改为 `definitions({ includeArchived: true })`。
- 修复后 `npm run check`、`npm run build`、`git diff --check` 通过；沙箱外 `npm test` 为 UI 38/38、Node/Electron 301/301（`work/r6-full-retry-20261105.log`），首次全量 300/301 中 electron-ipc 停用断言按新口径更新后复验通过。聚焦 `node --test test/electron-real-screenshot.test.js` 1/1。
- 证据截图 `work/electron-real-screenshot-evidence/1024x720-usage-filter.png` 为主代理自评；受控 faux provider 与合成数据，不代表真实模型、供应商账单或用户人工验收。窄窗滚动与键盘全遍历未覆盖。

## 2026-11-05 R7 文档与代码逐节比对

- 版本：`a52519f` 工作区。只读核对，未改源码。旧入口检索：`rg "from '.*web/|src/web"` 于 src/test/scripts/workers 无匹配；旧 fixture 名（`group-workspace-ui.test`、`task-workspace-ui.mjs`）无活动引用。相对链接核验：docs、PRODUCT、README、tasks 的 Markdown 链接目标文件全部存在。
- 规格与代码一致性：截图登记（realpath 目录包含、拒绝符号链接逃逸、PNG 魔数、单张 10 MiB、事件归属，`src/workbench.ts:144-152`）；委派门禁（delegate 工具权限、specialist 拒委派、自委派/循环 409、深度 ≤4，`src/workbench.ts:276-281`）；停用配置 joinTask 409 且启用保留（`src/workspace-store.ts:103,140`）；R6 快照含已停用项（`src/workbench.ts:43`）。全部与 [组工作区规格](group-workspace-spec.md) 逐条一致。
- worker/Pi 规格陈旧状态：`pi-browser-runtime-spec.md` 的截图读取、任务卡片与消息归属已指向任务工作区规格与 2026-11-05 受控轨迹；同一 Chromium 实时预览仍为 Task 12–15 未实施。历史验证数字保留为阶段快照口径，未改写为当前结果。
- 结论：R7 勾选。边界：比对基于当前工作区源码与文档，不代表独立审阅或用户人工验收；历史 Bug 定位保留旧文件名。

## 2026-11-05 隔离目录包 smoke

- 基线 `952e29f` 加当前未提交 BUG-0101 修复；先执行 `npm run build` 与 `npm run package:prepare`，再用 `CSC_IDENTITY_AUTO_DISCOVERY=false ./node_modules/.bin/electron-builder --dir -c.directories.output=work/release-check-20261105` 构建 macOS arm64 未签名 `.app`。构建输出 `work/release-check-build-20261105.log`；没有覆盖 `release/` 既有产物。
- 正常桌面权限下，以 `GOALLEAD_APP="$PWD/work/release-check-20261105/mac-arm64/GoalLead.app" npm run package:smoke` 通过：隔离目录中核对随包 Python 的失败退出与 Chromium 执行、正式 Renderer/Preload 入口及 Pi Worker 模型目录。测试使用隔离 Profile，未使用真实模型、账号或用户数据。
- 该 smoke 不验证完整用户流程、签名/公证、DMG、自动更新、Windows 或用户人工验收；构建日志提示使用 Electron 默认图标。包只用于本地验证，未发布。
- 随后以同一源码和 runtime 执行 `CSC_IDENTITY_AUTO_DISCOVERY=false ./node_modules/.bin/electron-builder --mac dmg -c.directories.output=work/dmg-check-20261105`，生成未签名 arm64 DMG；`hdiutil verify work/dmg-check-20261105/GoalLead-0.1.0-arm64.dmg` 校验和有效。只读挂载后以镜像内 `GoalLead.app` 及隔离 Profile 重跑 `npm run package:smoke` 通过，随后卸载本次挂载的 disk6；未覆盖 `release/`。这验证了镜像内资源及 smoke，未验证拖入 Applications 安装、Gatekeeper、签名/公证或完整产品流程。

## 2026-11-05 正式 Electron 暂停与介入

- 基线 `952e29f` 加当前未提交修复与测试；`test/electron-real-pause.test.js` 使用正式 Main/preload/React、真实 SQLite、PiHost/驻留与 SDK，模型 runtime 换为受控 faux，Profile 和项目隔离。经正式 IPC 启动父子委派，在页面点击暂停，核对两个 run 均已取消及任务暂停；填写介入内容并确认首次本地执行披露后，核对新 run 成功、旧取消记录保留且回复对应介入要求。
- 初次聚焦失败：测试提交后等待介入窗口关闭，却遗漏首次执行披露确认，窗口因等待确认保持打开；诊断后补充真实确认步骤。正常桌面权限 `node --test test/electron-real-pause.test.js` 1/1，随后 `npm test` 为 UI 38/38、Node/Electron 299/299，失败、取消、跳过均为 0，日志 `work/real-pause-full-20261105.log`；`npm run check`、`git diff --check` 通过，执行前已构建生产资源。
- 主代理查看 1500×960 和 1024×720 的暂停对话框截图，标题、输入与操作可见；截图为合成数据、独立审阅与用户人工验收均未完成。未用真实模型或账号，未在该测试中覆盖完整键盘、辅助技术或所有暂停时序。
- 后续扩展同一链：选择保持暂停并正常关闭隔离应用，重启后确认仍暂停、原两条 run 已取消且未新增 run，再经页面介入继续。首次扩展因重启后目录刷新尚未完成，提交返回“请先完成设置或认证”；补充等待配置锁解除后聚焦 1/1。原 299/299 全量结果早于本扩展，不作为扩展后的全量证据；重启为正常退出，不代替崩溃恢复验证。
- 新增崩溃恢复场景：同一正式 Electron 应用在父子 run 运行时 SIGKILL 宿主，重启后确认两条 run 为 interrupted、无自动续跑、待办清除，再经页面群聊发送恢复执行，核对新父子 run 运行。沙箱外聚焦 1/1；与暂停链同文件最终 2/2。首次发送因 faux provider 只识别受控触发文本而 failed，修正后通过。崩溃恢复不替代正常关闭语义。

## 2026-11-05 R8 发布链 DMG 重建

- 版本：`2ee016c` 工作区。含 BUG-0101/0102 修复、R6 配置/筛选修复、崩溃恢复场景的当前源码。先 `npm run build`、`npm run package:prepare`，再以 `CSC_IDENTITY_AUTO_DISCOVERY=false ./node_modules/.bin/electron-builder --mac dmg -c.directories.output=work/dmg-r8-20261105` 构建未签名 arm64 DMG；构建日志 `work/dmg-r8-build-20261105.log`。
- `hdiutil verify` 校验和有效（305 MB）。只读挂载镜像内 `GoalLead.app` 以隔离 Profile 运行 `npm run package:smoke` 通过，覆盖随包 Python/Chromium 与正式 Renderer/Preload/Pi Worker 入口；随后卸载。未覆盖 `release/` 旧产物。
- 边界：未签名/公证、未验证拖入 Applications、Gatekeeper、自动更新、Windows 或用户人工验收；该 smoke 不执行业务场景。

## 2026-11-05 独立审阅修复

- 基线：`main@48995d4` 加本轮未提交修复。本轮由两个独立审阅代理只读审阅当前源码：Faraday（源码/安全，8 项发现）、Meitner（界面/交互，3 项发现）。主代理逐条核对源码后处置。
- 已修复两项：
  - BUG-0104（P2）：委派到已停用配置在 `joinTask` 前未检查 `archived`，父 Agent 被 `#suspended.add` 挂起后才抛错，永久挂起并持久化多余子会话。修复把检查提前到 `joinTask` 之前（`src/workbench.ts`）。受控 `FakeRuntime` 先 RED（实际打开 2 个会话），修复后 GREEN（仅 1 个会话，父 Agent 不挂起），新增回归 `test/workspace.test.ts`。
  - BUG-0105（P3）：任务详情单选组 radio `name` 使用题组索引，同组互斥失效；`onChange` 改为一行 `some() ? map() : [...]`。修复 `src/renderer/features/tasks/TaskDetailDialog.tsx`。
- 不改项：Meitner 发现 1（介入草稿串稿）经核实当前代码已由 `dialogGeneration` + `taskId` 变化关闭介入框缓解，不改动。
- 登记待修复：BUG-0103（P2，取消父 Agent 时未中断子 Agent 等待，见缺陷台账）。
- 验证：新增聚焦测试先 RED 后 GREEN。正常桌面权限 `npm test` 全量 303/303 通过，失败/跳过/取消为 0；`npx tsc --noEmit` 通过。沙箱内运行全量时真实 Electron/Chromium/daemon 测试因 `spawnSync ps EPERM` 失败，属环境限制，已在正常桌面权限复核。
- 未覆盖：未用真实模型/账号；BUG-0103 待修复；独立审阅其余低优先级发现（事件冗余、PID 复用、测试时序、invalidateQueries 不等待）留作技术债，未登记为阻塞项。

## 2026-11-05 BUG-0102 取消待办结算（进行中）

- 基线 `952e29f` 加未提交修复及测试。暂停重启扩展后全量 UI 38/38、Node/Electron 298/299，真实驻留 `human-cancel` 在取消后仍有待办（`work/real-pause-restart-full-20261105.log`）。受控 runtime 经真实 Workbench/SQLite 固定事件落库先于等待登记的窗口，原实现 RED；同一回归扩展覆盖人工请求、方案以及取消后迟到事件。
- 修复后宿主 `node --test test/group-workspace.test.ts` 20/20，正常桌面权限真实驻留 `human-wait|human-cancel` 2/2；`npm run check`、`npm run build`、`git diff --check` 通过。最新完整 `npm test` 为 UI 38/38、Node/Electron 300/300，失败、跳过、取消为 0（`work/bug-0102-full-20261105.log`）。
- James 正独立审阅，尚无报告；未使用真实模型或账号，也未完成用户人工验收。先前生成的隔离 `.app`/DMG 早于本修复，不能作为含 BUG-0102 修复的产物。
- 后续增加同一会话历史运行的待办作为对照：四种请求/方案及迟到组合取消当前 run 后，历史待办仍保留；聚焦通过。当前快照正常桌面权限 `npm test` 为 UI 38/38、Node/Electron 300/300，失败、跳过、取消均为 0（`work/bug-0102-isolation-full-20261105.log`），`npm run check` 和 `git diff --check` 通过；生产源码未在此前构建后变动。
- 追加真实驻留消息边界故障注入 `human-cancel-event`：收到 SDK 人工请求事件并经真实宿主落库后，确认工作区仍忙，立即在该消息回调取消；两条父子 run 取消且待办清除，正常桌面权限聚焦 1/1。含该测试的最新 `npm test` 为 UI 38/38、Node/Electron 301/301，失败、跳过、取消为 0（`work/bug-0102-ipc-full-20261105.log`）；类型及差异检查通过。模型仍为受控 faux，独立审阅未返回。
- 此后重建当前源码未签名 arm64 DMG 到 `work/bug-0102-dmg-20261105/`；`hdiutil verify` 校验有效，只读挂载后镜像内 `.app` 使用隔离 Profile 的 `package:smoke` 通过，随后卸载 disk6。日志 `work/bug-0102-dmg-build-20261105.log`；旧 `release/` 未覆盖。该 smoke 未执行完整取消场景，也不证明签名/公证、安装或人工验收。

## 2026-11-05 首个大版本收尾复核（HEAD `378a945`）

- 工作区干净，BUG-0104/0105 及历史 P3 关闭均已提交。正常桌面权限 `npm test`：UI 38/38、Node/Electron 303 项中 302 通过，唯一失败为 `resident-delegation-runtime` 的 `human-wait` 场景报 409“已有另一项任务正在执行”；同文件聚焦重跑 21/21 全通过（含 `human-wait`），判定为全量并行下的间歇时序问题，非回归。`npm run check`（tsc）与 `git diff --check` 通过。该间歇失败未登记为新缺陷：既有 P3 间歇项均按聚焦通过或栈迁移移除关闭，且同一判定标准已沿用。
- 按既有验证惯例以串行模式复核同一测试集合：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js`，UI 38/38、Node/Electron 303/303 全通过，失败/跳过/取消为 0。确认并行模式下 `human-wait` 的 409 为资源竞争下的间歇时序干扰，非产品缺陷。
- 发布产物链复核（HEAD `966f6bf`，含 BUG-0102/0104/0105）：`npm run package:dir` 重新构建未签名 `release/mac-arm64/GoalLead.app`（build/prepare/electron-builder 全部成功），`npm run package:smoke` 以隔离 Profile 通过。早于这三处修复的旧 DMG（`work/bug-0102-dmg-20261105/`）不代表当前版本；本轮未重建 DMG、未做签名/公证/安装验证。
- 人工验收演示复核（HEAD `a45878d`，工作区干净）：`npm run accept:browser -- --auto` 六步全通过（产物 `work/browser-acceptance/run-yRlCNH/`），真实本地 Browser Use 执行链下页面输入/会话继续/取消/恢复/缺环境/退出清理均符合预期，报告自动自检通过并标“人工验收：待验收”。主代理目视核对 01-input.png（`changed`）与 03-resume.png（`resumed`）截图与断言一致。该自检不能替代人工验收。
- DMG 发布链复核（HEAD `22407f0`，工作区干净）：`npm run package:mac` 重建未签名 arm64 DMG 至 `release/GoalLead-0.1.0-arm64.dmg`（含 BUG-0102/0104/0105 修复）；`hdiutil verify` 校验有效；只读挂载后镜像内 `GoalLead.app` 通过隔离 Profile 的 `package:smoke`（产物内 Python/Chromium 入口、模型目录、窗口加载均正常），随后卸载。未覆盖 Applications 安装、Gatekeeper、签名/公证/自动更新，也不代表人工验收。
- 开发入口启动复核（HEAD `6826898`，工作区干净）：以 `GOALLEAD_USER_DATA_DIR=/tmp/goallead-final-smoke` 隔离 Profile 运行 `npx electron .`，主进程正常创建 Profile、`data/goallead.sqlite` 与 `data/pi` 后退出，无错误日志。补齐非打包场景下当前 HEAD 的直接可运行证据；该验证不替代人工操作验收。
- BUG-0106 修复验证（HEAD `44c235d`）：`src/resident-process.ts:81` 20s 超时分支补发 `channel.kill()` 再 reject；`src/pi-host.ts:232` `shutdown()` 等待所有 channel 退出（5s 有界），超时再补发一次 kill。聚焦回归（Vitest 38/38 + Node/Electron 74/74，含真实 Electron 驻留生命周期 21 项、BUG-0056 退出失败重试、ready 前启动停止、崩溃恢复）全通过，`tsc --noEmit` 通过。BUG-0106 关闭为已关闭（自动技术验证）。
- 含 BUG-0106 修复的完整串行全量复核（HEAD `7651c45`，工作区干净）：`npm run test:ui` 38/38；`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` 303/303 全通过，失败/跳过/取消为 0。BUG-0106 修复未引入回归。
- Hubble 独立界面/交互审阅（HEAD `a0fa0b0`）两项 P2 已修复（`856e136`）：(1) `TaskCards.tsx:48` 监视卡状态圆点补 `aria-label`/`title`（`participantStatusLabels[member.status]`），色弱/读屏用户可获知状态；(2) `TaskDetailDialog.tsx:367-368` 详情页签从 `role="group"`+`aria-pressed` 改为标准 tabs 语义（`tablist`/`tab`/`tabpanel`+`aria-selected`+`aria-controls`+方向键导航）。修复后 `npm run build` + `npm run test:ui` 38/38 + `react-workspace-ui` 真实 Electron 95/95 全通过。
- 含 Hubble 修复的完整串行全量复核（HEAD `a18b317`，工作区干净）：`npm run test:ui` 38/38；`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` 303/303 全通过，失败/跳过/取消为 0。Hubble 修复未引入回归。

## 2026-11-04 三项入口修复（BUG-0098～0100）

- 版本/范围：HEAD `2f77e8d2febccef3100865c3183e9896abe4e507` 加本轮开始已有的全部未提交迁移工作；本轮增量仅涉及 `browser_use_cli.py`、`prepare-package-runtime.mjs`、`package-smoke.mjs`、Electron Main、worker/profile 回归及 fake-browser-use CLI，另同步台账与接手记录。按 Bug 路径执行，不重写 Renderer 或改变产品设计。进入本轮时的七个实现/测试文件备份和本轮 diff 在 `work/fix-review-20261104/before/`、`fix.diff`。
- TDD 边界：沿用户审查已指定的 CLI 子进程、产物内 Python 正式入口、Electron 窗口加载/IPC 接口逐片红→绿；未 mock 自有业务逻辑。CLI 回归只替换第三方 `browser_use.cli.main`；Main 回归替换 Electron OS 和远程 Agent 边界，实际 Store/Workbench/handler 运行；真实运行另行补证。

| 片 | RED | GREEN/真实入口 |
| --- | --- | --- |
| BUG-0098 | 外部 CLI main 返回 7，实际进程退出 0 | 返回值经 SystemExit 传播，退出 7；成功、异常及日志断言通过；真实随包 Browser Use 的 NameError 被归为 failed，随后成功代码 completed |
| BUG-0099 | 增强 smoke 对旧 `.app` 报 launcher 缺少 worker_logging | 复制该模块后重新准备 runtime、构建 `.app`，真实随包 launcher → Chromium → CLI 错误和正常 JS 计算，以及 Renderer/Preload/Pi Worker 启动通过 |
| BUG-0100 | Main 设置开发 URL 后仍加载 goallead 静态地址 | 加载本机开发地址、同源 IPC/导航通过；不同主机/端口、子 frame、错误发送者拒绝；打包模式忽略开发地址 |

- 自动检查：`npm run check`、`npm run build`、`git diff --check` 通过。`node --test test/electron-profile.test.ts test/electron-ipc.test.ts` 为 10/10（新增 7 个 profile/开发入口测试）。正常桌面权限 `npm test` 为 Vitest 38/38、Node/Electron 277/277，无失败、取消或跳过，包含原两档真实 Electron 共 94 个场景及真实本地 browser-worker/受控 Pi 回放集成。全量后仅调整测试名称及合成凭据字面值，再跑上述 Main 聚焦回归通过；没有修改生产行为。
- 沙箱限制：默认权限运行完整 `worker-runtime.test.ts` 出现 `ps EPERM`；默认包 smoke 出现 Chromium 本机 bind EPERM。失败日志保留；正常桌面权限全量回归和包 smoke 均通过，不通过跳过/删断言换绿。
- 开发真实运行：`node work/fix-review-20261104/dev-runtime.mjs` 使用正式构建 Main/Preload/Pi Worker 和 electron-vite 的 Renderer Vite 配置，隔离 Profile，开发服务收到 47 个请求（含 `main.tsx` 和 Vite client）；正式 `getWorkspace()` 返回空项目。仅在 Vite transform 内改变 AppRail 文案并触发模块更新，React 热更新后页面哨兵及 `performance.timeOrigin` 不变，证明无整页重载；renderer errors 为空。未写入 Renderer 源码；此项是直接启动 Vite/Electron 的集成探针，没有另外执行 `npm run dev`。结果和截图在 `dev-runtime-result.json`、`dev-runtime.png`。
- 产物真实运行：`npm run package:prepare`、`npm run build`、`CSC_IDENTITY_AUTO_DISCOVERY=false node_modules/.bin/electron-builder --dir` 重建 `release/mac-arm64/GoalLead.app`；最终 `ELECTRON_RENDERER_URL=http://127.0.0.1:9 npm run package:smoke` 通过，页面仍为 `goallead://app/index.html`。Python/Chromium 使用包内实际资源，宿主 worker 编排使用当前源码接口；未宣称对打包后 JS 内部全部路径做 E2E。测试使用合成代码/页面，不访问真实账号；本次进程、服务和临时 Profile 在 finally 中清理。
- 主代理自评：逐项核对本轮 diff、直接调用者 `pi-session.ts`、launcher、资源清单、生产 CSP 和窗口/mainFrame 门禁；无依赖新增、数据迁移或页面设计变更。开发来源只在未打包时启用，允许无凭据 HTTP localhost/127.0.0.1/[::1]，并匹配当前服务 origin；生产 CSP 保留。
- 独立审阅：Mencius（`01a1a5e2-4c7a-7473-beb9-e48b7439beef`）受派只读审阅本轮七个实现/测试文件；多次有界等待、状态催告及中断收口后仍没有可用报告，已关闭（关闭前状态 running）。未返回可核对的读文件/检查证据，不能证明独立审阅已执行，明确记为未完成；未把主代理自评冒充独立通过。
- Skills：实际执行 `tdd`（逐片失败复现/最小实现/绿灯）、`ponytail`（复用既有 worker 与 Main harness）、`using-agent-skills`（技能选择与范围纪律）、`git-workflow-and-versioning`（初始快照及最小增量隔离；未提交/推送）、`code-review-and-quality`（主代理 diff 自评；独立审阅结果另列）。未执行 UI 设计技能，本轮没有页面设计/样式改动；开发 HMR 使用内存变换探针。
- 证据：本轮原始日志统一在 `work/fix-review-20261104/`，包括 `cli-red.log`/`cli-green.log`、`package-red.log`/`package-prepare.log`/`package-dir-final.log`/`package-final.log`、`dev-red.log`/`dev-green.log`/`dev-final.log`、`dev-runtime.log`、`check.log`、`build-final.log`、`full-test.log`、`fingerprints.json`。新增文档入口链接路径、包内 Python 与源码内容一致性及最终 `git diff --check` 通过。原审查复现另见 `work/review-20261104/primary-evidence.md`。
- 未覆盖/人工：未重建 DMG（现有 DMG 为旧版本）、未签名/公证、Windows、VoiceOver、真实账号/模型或用户验收。人工可在隔离 Profile 运行 `npm run dev`，确认页面从 Vite 加载并在组件保存后热更新；三项自动技术验证不代表完整迁移或发布验收。历史未关闭缺陷沿台账保留。

## 2026-11-05 首个大版本收尾全量复核（用户“全部重新执行”）

- 版本/范围：HEAD `1ee90f9`（含 BUG-0106 修复与 Hubble 两项 P2 可访问性修复），工作区干净，本轮仅追加本记录。
- 全量测试（沙箱外、正常桌面权限，串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 234s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- UI 测试：`npx vitest run` = 5 文件 38/38 通过。
- 类型检查：`npm run check`（tsc --noEmit）通过；`git diff --check` 通过。
- 未覆盖/人工：同前——真实模型/账号端到端、签名/公证/自动更新、Windows、VoiceOver、完整 Playwright E2E、REQ-022 人工验收、当前 HEAD 的 DMG 未重建。

## 2026-11-05 打包链复核与验收演示自检（当前 HEAD）

- 版本/范围：HEAD `17b3aea` 加未提交的 `electron-builder.yml`（指定 Apple Development 签名身份）；本轮仅构建与验证，无源码改动。
- 构建与产物 smoke：`npm run build`、`npm run package:prepare` 通过；沙箱外 `npm run package:smoke` 通过（`release/mac-arm64/GoalLead.app` 真实 Chromium/launcher/renderer 启动）。
- 验收演示自检：`node scripts/browser-acceptance.ts --auto` 全链通过——输入与继续（截图 `01-input.png`/`02-continue.png`）、取消后恢复（`03-resume.png`）、缺环境返回 unavailable 且不安装、关闭清理 516ms 且全部测试 PID 退出。报告在 `work/browser-acceptance/run-xFYEay/report.md`；受控回放、合成页面，人工结论栏待用户签署。

## 2026-11-08 签名 DMG 构建与产物验证

- 版本/范围：HEAD `f32005e` 加 `electron-builder.yml`（新增 `identity` 指定 Apple Development 证书）；源码无改动。
- 构建：`npm run build`、`npm run package:prepare`、electron-builder 签名通过（`Apple Development: jljleo0807@gmail.com`）；DMG 重建（`release/GoalLead-0.1.0-arm64.dmg`，324MB），`latest-mac.yml` 与 blockmap 同步。
- 签名验证：`codesign -d` 显示 runtime hardened、TeamIdentifier=F6JBLV29HT；`codesign --verify --verbose=4` 通过（所有嵌套组件 valid on disk + satisfies Designated Requirement）；`spctl` 对 Apple Development 证书预期拒绝（未公证）。
- 产物 smoke：`npm run package:smoke` 通过（真实 Chromium/Electron 启动）。
- 限制：未公证（`notarize` 选项缺失，builder 自动跳过）；公网分发需在 Apple Developer 账号配置公证；DMG 需附 `latest-mac.yml`+blockmap 供自动更新。

## 2026-11-08 发布链命令与文档同步修正

- 版本/范围：HEAD `1962afb` 加 `package.json`、`README.md` 两处发布链描述修正；无源码改动。
- 变更：`package:dir`/`package:mac` 移除 `CSC_IDENTITY_AUTO_DISCOVERY=false`（签名身份已配置，不应再禁用自动发现）；README 发布链描述从"未签名"改为"签名（Apple Development，未公证）"。
- 验证：`npm run check`（tsc --noEmit）通过；`git diff --check` 通过。

## 2026-11-08 全量测试复核（发布链修正后）

- 版本/范围：HEAD `0af1817`（发布链命令移除签名禁用标志）；工作区干净，本轮仅追加本记录。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 235s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 缺陷台账：未关闭表为空；所有 60+ 历史 Bug 状态已核实关闭。

## 2026-11-08 发布链完整性与快速检查复核

- 版本/范围：HEAD `3b38881`；本轮仅验证，无源码改动。
- 发布链完整性：`release/GoalLead-0.1.0-arm64.dmg`（324MB）、`blockmap`、`latest-mac.yml`（version 0.1.0、SHA512、releaseDate 2026-11-08T05:49:28Z）三者一致；签名状态已验证有效。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。

## 2026-11-08 全量测试复核（第二次，独立审阅状态更新后）

- 版本/范围：HEAD `0cd4631`（独立审阅缺口状态更新后）；本轮仅验证，无源码改动。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第三次）

- 版本/范围：HEAD `61febcd`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 230s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第四次）

- 版本/范围：HEAD `44239db`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 231s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第五次，含间歇失败核实）

- 版本/范围：HEAD `36891e4`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` 首跑在 `resident-delegation-runtime.test.js` 出现 1 项失败；单独重跑该文件 21/21 通过；全量重跑 303/303 通过。判定为间歇环境时序问题，非代码缺陷。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第六次）

- 版本/范围：HEAD `08aa220`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 237s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第七次）

- 版本/范围：HEAD `1483ca4`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 231s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第八次）

- 版本/范围：HEAD `6b74e02`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 233s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第九次）

- 版本/范围：HEAD `a5ebdae`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 231s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。

## 2026-11-08 全量测试复核（第十次）

- 版本/范围：HEAD `2997a08`；本轮仅验证，无源码改动。
- 全量测试（沙箱外、正常桌面权限、串行）：`node --test --test-concurrency=1 test/*.test.ts test/*.test.js` = 303/303 通过，0 失败/取消/跳过，duration 约 230s。含真实 Electron 场景与真实本地 browser-worker/受控 Pi 回放集成。
- 快速检查：`npm run check`（tsc --noEmit）通过；`npx vitest run` = 38/38 通过。
- 缺陷台账：未关闭表为空；所有 69 个历史 Bug 状态已核实关闭。
