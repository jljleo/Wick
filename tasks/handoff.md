# CodeLead 当前接手（2026-11-14）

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
- 当前任务均为开发假数据；没有旧任务迁移义务。schema v8 不接受旧项目/模板库并保留原文件，开发库可确认后删除重建。
- 必须保留 `data/pi/settings.json`、`data/pi/auth.json`、模型、Thinking、供应商和认证状态。
- 不提交、不推送，除非用户另行明确授权。

## 工作区与实现

- 基线为 `main@23d297a`，相对 `origin/main` 有 4 个本地提交；当前修改还包含 Pi/Browser 修复、共享按钮与筛选布局、启动锁、覆盖层/焦点/Escape、长对话跟随、真实 Electron UI 契约、真实模型探针、测试规范和验证/交接文档，未提交、未推送。不要执行 `git reset`、`git clean` 或丢弃现有改动。
- schema v8 表：`workspace_tasks`、`task_participants`、`agents`、`agent_messages`、`agent_turns`、`agent_events`、`usage_records`。没有 `projects`、`agent_definitions`、`project_id`、旧 Manager/委派表。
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

1. 继续真实模型暂停→调整并继续、暂停/取消后待核对及活动生命周期专项检查。
2. UI 改动先运行 `npm run verify:ui`，并实际查看受影响状态截图；不要只跑 `npm run test:ui`。
3. 在 Windows/Linux 真实 Electron 验证 nonce 下的经典滚动条、缩放比例与嵌套模态；开发 CSP 已完成本机负向实测，平台实机与用户验收仍待覆盖。
4. 请用户按 [人工验收](../docs/human-acceptance.md) 检查界面与主路线，明确通过或具体差异。

人工验收目前为**待用户确认**。本轮复审后准备创建本地提交、不推送；隔离 Electron 已停止，证据截图在 `work/acceptance-20261112/` 与 `work/react-workspace-ui/`。
