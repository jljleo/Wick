# 历史接手记录（归档；不作为当前入口）

> 2026-11-09 已归档。这里原有的“当前/最新”全部只代表当时快照。新入口见 [handoff](handoff.md)，新进度见 [todo](todo.md)。

## 2026-11-09 最新授权：统一 Task Space 全面改版

- 用户确认统一工作空间交互原型和完整执行顺序：**先写计划、后整理旧文档、最后开发测试**。产品决策见 [ADR-0006](../docs/adr/0006-unified-task-space.md)；新计划 [unified-task-space-plan](../docs/unified-task-space-plan.md)，稳定需求 REQ-026～028。
- 目标：取消重复“首页 B/独立任务页/工作台”一级入口，改为全部工作→Task Space；一个 Task 多 Agent 卡片、任务级固定输入/待办/成果；shadcn/ui + Dockview（仅聚焦）；新任务项目/模型/Thinking/发送及审批保持。
- 当前页面：浅色导航、左侧 Task 列表与搜索、中央自适应点阵 Agent 卡片、右侧对话/待办/成果三 Tab 和固定 Composer。真实已有参与会话卡片可拖拽排序、宽度切换并按任务存储；截图从任务已登记事件按 Agent Session 显式加载（卡片与 Focus），未接通实时预览依旧说明。保留旧 TaskDetail 完整记录/人工介入；**全量 shadcn/ui 组件迁移、多实例 DB 升级、有界并行和真实浏览器接管均未完成**，不改变全局执行门禁。
- 文档判定：旧 ADR/历史验证/技术迁移材料均含来源或被其它文档引用，保留并明确“历史”，删除须证明不存在唯一事实与有效调用。用户要求源码不出现其它产品的名称；目前已清理相关术语。
- 截至最新代码：`npm run check`、`npm run build`、React UI 51/51 通过；之前完整 Node/Electron/Chromium 313/313 和两档 Electron 95/95 通过（后续截图 Focus 改造需按当次新构建复测，见 [validation](../docs/validation.md)）。两档真实 Electron 的合成数据视觉图已由主代理查看，用户最终认可与 VoiceOver/真实账号 E2E 尚未进行。不提交、不推送。

## 2026-11-09 最新接手：Browser 工作台 UI 首片

- 用户选择：shadcn/ui + Dockview；保持现有 Pi、Browser Use CLI、SQLite、Electron IPC 与任务规则不变。
- 本轮新增：Dockview React 8.8.3；`src/renderer/pages/BrowserWorkbenchPage.tsx`、局部深色主题、导航「工作台」、shadcn/ui 官方 Card 与 `components.json`；只显示真实 Task/Participant/状态，实时画面明确为未接入。
- 容量/行为：旧全局执行门禁、暂停/介入逻辑均未调整；未开通浏览器输入、CDP 任意控制或跨 Session 权限。原页面仍可用。
- 验证：`npm run check`、`npm run build`、`git diff --check`、完整 `npm test`（UI 43/43、Node/Electron/Chromium 313/313）通过；真实 Electron 新工作台的视觉截图尝试被安全检查阻止，不计为通过。
- 待办：本轮完整回归结果、桌面两档截图/键盘/焦点、Dockview 真实视觉验收；新增其他 shadcn/ui 组件按独立切片完成。已存在的其他文档工作不覆盖、不重置。
- Git：在 `main` 的现有工作树上追加 UI 源码、配置、测试和文档，未提交或推送。

## 2026-11-09 最新接手：IPC 动作目录切片 1–3

- 授权：按架构审查推荐收拢 IPC 动作定义，保持 `GoalLeadApi` 的 30 个公开方法、签名、channel 字符串与用户行为不变；本轮未推送。
- Git：HEAD `dd1202f`，分支 `main`，开始时工作树干净；当前新增 `src/electron/ipc-channels.ts`、`src/electron/ipc-actions.ts`、`test/electron-ipc-channels.test.ts`，修改 `src/electron/main.ts`、`src/electron/preload.ts`、`test/electron-ipc.test.ts`、`tasks/todo.md` 与 `tasks/handoff.md`。
- 切片 1：共享 channel 表成为 method 到 wire channel 的唯一真源，preload 保留 30 个显式业务方法并只接受 `IpcChannel`；契约测试逐项锁定 wire 值并拒绝重复 channel。
- 切片 2/3：30 个 schema/handler 已迁入 `ipc-actions.ts`，main 只保留 registrar、受信 frame/ready/Zod/日志边界和目录对话框、系统浏览器 adapter；生产 IPC 测试断言注册集合与共享目录完全一致，新增项目响应补足 `busy: false`。
- 独立审阅：干净上下文审阅确认重复注册检测已解决；registrar 增加 `IpcWireInput<K>` 对象结构约束；Zod UUID/长度 refinement 仍属运行时约束，已补非法 UUID、超长 auth reply 两条正式 IPC 拒绝回归，其余 refinement 漂移保留为残余风险。
- 验证：`npm run check`、`npm run build`、聚焦 IPC `11/11`、UI `42/42`、`git diff --check` 通过；正常桌面权限完整 `npm test` 为 UI `42/42`、Node/Electron/Chromium `313/313`，覆盖真实 Electron 两档窗口、暂停/崩溃恢复、真实截图与驻留委派。正式 preload 产物仍只暴露窄 `call` 并含全部 30 个唯一 channel。
- 下一步：人工验收；本轮仅本地提交，未推送。
- 限制：未做人工验收；schema refinement 仍主要依赖运行时拒绝测试，当前结果不代表发布或用户认可。

## 2026-11-09 最新接手：完整自审与本轮修复

- 当前授权：使用适用的 review、UI、安全与 TDD 技能审查全部未提交改动，发现问题直接修复；不提交、不推送，保留已有工作区。
- Git：HEAD `d07c0cb`，分支 `main`；全部修复仍未暂存。当前自审新增 [BUG-0112](../docs/bugs.md#bug-0112)（人工等待期间失败后待办残留），并补齐 BUG-0111 的取消终态、键盘焦点与两档真实 Electron 证据。
- 主要行为：失败 turn 统一拒绝等待并结算本 run 的持久化请求/方案；认证取消中保留状态与焦点、隐藏凭证表单，终态可见并把焦点交给重新选择入口，dismiss 后恢复连接方法。需求与缺陷入口见 [REQ-020](../docs/requirements.md#req-020)、[validation](../docs/validation.md)。
- 当前验证：`npm run check`、`npm run build`、UI 42/42、真实 Electron 95/95、串行 Node/Electron 312/312 全部通过；真实 Electron 覆盖 1500×960 与 1024×720，认证取消截图已人工查看。隔离测试资源均已退出，无持续 Job。
- 下一入口：独立复核当前未提交 diff、真实供应商账号与辅助技术仍未覆盖；由用户决定是否分组提交或发布。历史 11-08/11-05 数字与旧包只代表各自快照，不能冒充当前发布成果。

## 2026-11-08 接手：BUG-0111 认证取消门禁

- 当前授权：使用 TDD/security-and-hardening/ui-quality 修复后续 Review 的 P2（取消认证后仍可提交敏感凭证），并补取消后 usage 回归；保留之前所有未提交修改，未进行 commit/push。
- Git：HEAD `d07c0cb`，分支 `main`，领先 `origin/main` 51 个提交；本轮增改 `src/pi-contract.ts`、`src/pi-host.ts`、`SettingsDialog.tsx`、`test/pi-host.test.ts`、`test/ui/settings-regressions.test.tsx`、`test/workspace.test.ts` 与需求/缺陷/验证文档。
- 规则：Abort 后同步展示 `cancelling` 并拒绝任何新 API Key 回复，Worker 退出后以实际凭证状态进入 `cancelled`；取消后迟到的 SDK usage 继续正常归因，但业务事件不再落库。
- 当前状态：[BUG-0111](../docs/bugs.md#bug-0111) 技术验证已完成，追溯见 [validation](../docs/validation.md) 最新章节。类型检查、正式构建、UI 42/42、串行 Node/Electron 311/311 全通过，测试资源均已退出。
- 下一入口：独立复核源码与测试、按需在隔离的真实 Electron 窗口查看取消中认证状态；人工验收和真实供应商账号仍未执行。旧 HEAD `1d0eecc`、旧安装包及前几轮测试仅为历史快照，不可冒充本轮发布成果。

## 2026-11-08 接手：BUG-0109 / BUG-0110

- 用户授权：依照 `tdd` 修复第三轮 Review 两项 P2，不做提交或推送；原有未提交文件保持。当前 HEAD `d07c0cb`，`main` 领先 `origin/main` 51 个提交；所有代码和测试修复仍在未暂存工作区。
- 行为：取消信号到达后忽略同 run 的迟到业务事件但保留用量结算；已停用 Agent 在任务群聊显示停用状态、禁止发送并保留草稿，重新启用后恢复。
- 状态所有者：[BUG-0109](../docs/bugs.md#bug-0109)、[BUG-0110](../docs/bugs.md#bug-0110)；可复现命令和范围在[验证记录](../docs/validation.md)。
- 当前验证：`npm run check`、`npm run build`、UI 41/41、Node/Electron 串行 309/309 通过；无持续测试 Job，隔离 fixture 已退出。自动验证不等于独立审阅、真实归档态 Electron 人工验收或发布。
- 下一入口：审阅本轮与原有未提交 diff，必要时在真实 Electron 窗口验证归档收件人交互，再由用户决定是否分组提交/发布；不得将历史 2026-11-05 干净 HEAD 或旧包当作本轮成果。

## 首个大版本收尾复核（2026-11-05）

- 当前 HEAD `1d0eecc`，工作区干净。代码层无可自动化的剩余缺陷：串行全量 `node --test --test-concurrency=1 test/*.test.ts test/*.test.js` 为 UI 38/38、Node/Electron 303/303；并行全量唯一间歇失败 `human-wait` 409 经聚焦 21/21 与串行全绿双重判定为非回归。
- 发布链已对当前 HEAD 复核：`npm run package:dir`/`package:mac` 重建未签名 arm64 目录包与 DMG（`release/GoalLead-0.1.0-arm64.dmg`，首个含 BUG-0102/0104/0105 修复的正式产物）；`hdiutil verify` 有效；只读挂载 DMG 内 `.app` 与目录包均通过隔离 `package:smoke`；开发入口 `npx electron .` 以隔离 Profile 启动正常。
- 人工验收演示链就绪：`npm run accept:browser -- --auto` 六步全通过（`work/browser-acceptance/run-yRlCNH/`），报告标“人工验收：待验收”。
- 仍阻塞（需用户或外部环境）：人工验收 REQ-022；真实模型/账号端到端（受额度限制）；签名/公证/自动更新、Windows、VoiceOver、完整 Playwright E2E；Task 12–15 只读实时预览（保留的后续范围）；R8 独立安全/界面审阅缺口（多轮子代理未返回，仍在记录）。

## 独立审阅修复（2026-11-05）

- 基线 `main@48995d4`。两个独立审阅代理只读审阅当前源码并返回报告：Faraday（源码/安全，8 项发现）、Meitner（界面/交互，3 项发现）。主代理逐条核对源码后处置，已提交 `9a4a5ea`。
- 已修复：BUG-0104（P2，委派到已停用配置在 `joinTask` 前未检查 `archived`，父 Agent 挂起后才抛错并持久化多余子会话；`#peer` 提前校验，新增 `workspace.test.ts` 回归）；BUG-0105（P3，任务详情单选组 radio `name` 用题组索引导致互斥失效，改用 `group.id` 并简化 `onChange`）。
- 不改：Meitner 发现 1（介入草稿串稿）经核实已由 `dialogGeneration` + `taskId` 变化关闭介入框缓解。
- 登记：BUG-0103（P2，子 Agent 卡住时取消父 Agent 仍等待子）由主代理复核取消链路后状态改为「待验证」；详见缺陷台账。
- 验证：新增聚焦测试先 RED 后 GREEN；正常桌面权限 `npm test` 全量 303/303 通过；`npx tsc --noEmit` 通过。证据见 [验证记录](../docs/validation.md#2026-11-05-独立审阅修复)。文档更新提交 `3d5b4c6`。

## R4/R5 勾选项收口核对（2026-11-05）

- 按当前已提交代码与测试逐条核对：R4 两项勾选——request_agent 只暴露宿主目录（`src/coordination-tools.ts`）、父等待期间计时暂停/恢复（`src/workbench.ts:265`）、取消/关闭等活动链停止且父取消不续跑（`cancel-child`/`exit-child`/`crash-parent` 场景断言「父 Agent 已汇总 Research 结论」消息不存在）；循环/深度≤4/共享限额场景齐。R5 两项勾选——问答/部分回答/方案确认/暂停介入在两档 94 场景与正式链测试；草稿按任务及请求隔离（`draft-per-task`、`pending-poll-draft`、`keyboard-reopen-keeps-pending-draft`）；截图登记/时间显示/未登记拒绝（正式链测试+`browser-screenshot` 场景）；用量页缓存/空/错/慢轮询场景在 `react-workspace-ui.mjs` 两档执行。
- 自动证据：全量 UI 38/38、Node/Electron 302/302（`work/crash-full-20261105.log`），check/build/diff-check 通过。本轮仅按既有证据勾选并更新台账，未新增测试或源码。
- 仍待：独立安全/界面审阅（Bohr/Ptolemy 等多轮委派未返回）、真实 provider 复验（R3/BUG-0033）、用户人工验收、签名/公证/自动更新、Windows/VoiceOver。历史间歇缺陷 BUG-0011/0015/0028/0033/0034 不靠全绿关闭。

## R8 发布链与独立审阅委派（2026-11-05）

- 当前源码（含 BUG-0101/0102、R6 修复、崩溃恢复）重建未签名 arm64 DMG 于 `work/dmg-r8-20261105/`，`hdiutil verify` 有效；只读挂载镜像内 `GoalLead.app` 通过隔离 `package:smoke` 后已卸载。验证记录见 [validation](../docs/validation.md#2026-11-05-r8-发布链-dmg-重建)。
- Bohr 与 Ptolemy 两个独立审阅子代理已启动（崩溃恢复/R6 测试与生产代码、IPC 边界与 recover 安全性），截至本轮超时未返回报告，不计为独立审阅通过。

## R8 崩溃恢复正式场景（2026-11-05）

- `test/electron-real-pause.test.js` 新增崩溃恢复测试：正式 Electron 父子 run 运行时 SIGKILL 宿主，重启后两条 run 为 interrupted、无自动续跑、待办清除，经页面群聊发送恢复父子执行。沙箱外聚焦 1/1，同文件 2/2。全量 UI 38/38、Node/Electron 302/302（`work/crash-full-20261105.log`），check/build/diff-check 通过。已提交 `ec4feaf`。
- 首次发送因 faux provider 只识别受控触发文本返回 null 而 failed；改用相同触发文本后 run 恢复运行，成功条件放宽为「两条 interrupted + 两条 running」（子 Agent 挂起不回复）。崩溃恢复不替代正常关闭语义。

## R7 文档与代码逐节比对（2026-11-05）

- 只读核对完成并勾选 R7：旧入口无活动引用、全部相对链接有效、组工作区规格限值与代码逐条一致、worker/Pi 规格陈旧状态已指向受控轨迹。验证记录见 [validation](../docs/validation.md#2026-11-05-r7-文档与代码逐节比对)。本轮仅改 todo/handoff/validation 三个文档，未动源码。
- 剩余大项：R3 真实 provider 复验、R5 完整持续澄清与独立审阅、R8 独立安全/界面审阅与异常恢复完整覆盖、用户人工验收；发布项（签名/公证/自动更新、Windows、VoiceOver、真实账号）未验证。历史间歇缺陷 BUG-0011/0015/0028/0033/0034 不能靠全绿关闭。

## R6 两档正式验证与缺陷修复（2026-11-05）

- 在 `fc6e517` 之上，正式 Electron 链测试追加 R6 段：用量页日期范围空结果、Agent/供应商/模型筛选、重置后汇总一致、两档窗口筛选交互；Agents 页新建/编辑/停用/启用配置。沙箱外聚焦 1/1，全量 UI 38/38、Node/Electron 301/301（`work/r6-full-retry-20261105.log`），check/build/diff-check 通过。
- 发现并修复两个真实缺陷：`src/renderer/pages/AgentsPage.tsx` 保存/停用后未失效 `workspace` 查询缓存；`src/workbench.ts` 快照默认排除已停用配置，导致停用后「启用」按钮消失无法恢复，改为 `definitions({ includeArchived: true })`。`test/electron-ipc.test.ts` 停用断言更新为新口径。
- 证据 `work/electron-real-screenshot-evidence/1024x720-usage-filter.png` 为主代理自评；受控 faux provider，不代表真实模型或人工验收。R6 勾选项已更新，验证记录见 validation 同名章节。本轮改动尚未提交。

## BUG-0102 取消时待办残留（2026-11-05）

- 暂停重启测试扩展后的全量为 UI 38/38、Node/Electron 298/299：真实驻留 `human-cancel` 停止后仍有一条待办，日志 `work/real-pause-restart-full-20261105.log`。定位为 SDK 事件先落库、宿主等待登记前被取消的窗口；不是单纯测试等待问题。
- 真实 Workbench/SQLite 受控 runtime 建立确定性 RED，工作区修复在中止 run 结束时结算其未关闭人工请求/方案，覆盖取消后迟到事件。宿主 20/20、真实驻留人工等待/取消 2/2、`npm run check`、`npm run build`、`git diff --check` 通过；当前全量复验结果另记。详情与状态只维护在 [BUG-0102](../docs/bugs.md#bug-0102)。
- 修复后的正常桌面权限 `npm test` 为 UI 38/38、Node/Electron 300/300，日志 `work/bug-0102-full-20261105.log`；先前隔离 `.app`/DMG 构建早于该生产代码修复，不能代表当前版本。
- 进一步给取消回归加入同一会话历史运行的未结算请求，验证请求/方案及迟到事件四种组合下历史请求不被取消；聚焦 1/1、类型和差异检查通过。此断言在上述全量之后加入，当前全量复验结果另记。
- 最新含历史待办隔离断言的全量 UI 38/38、Node/Electron 300/300，日志 `work/bug-0102-isolation-full-20261105.log`；审阅仍待返回。
- 新增真实驻留 `human-cancel-event` 故障注入：真实 SDK 请求事件刚被宿主落库且工作区仍忙时，在消息回调内取消；检查父子 run 均取消、待办清除。正常桌面权限聚焦 1/1，类型及差异检查通过；扩展后全量结果另记。
- 含上述跨进程注入的最新全量 UI 38/38、Node/Electron 301/301，日志 `work/bug-0102-ipc-full-20261105.log`。下一步接收独立审阅；修复后重新生成的发布包仍待验证。
- 修复后的未签名 arm64 DMG 已在 `work/bug-0102-dmg-20261105/` 重建并校验有效；只读挂载镜像内应用通过隔离 `package:smoke` 后已卸载。未覆盖 `release/`，不代表签名、公证、安装或人工验收；该 smoke 不单独执行取消场景。
- James 正独立只读审阅新修复；Huygens、Nash、Popper 和 Pasteur 尚无可核对结果。所有修复与测试尚未提交；运行中的全量或审阅需先接收真实结果，不能按超时记完成。

## 最新接续（2026-11-05）

- 基线 `952e29f` 加当前未提交修复、测试及文档；正式 Electron 同链测试追加模拟 v5 数据库升级，验证旧会话和历史问答保留后完成截图、委派、用量及正常重启，沙箱外聚焦 1/1，日志 `work/v5-chain-20261105.log`。数据和模型均为受控样本，不代表用户库或真实账号验收。
- 最新 `npm run check`、`npm run build`、`git diff --check` 通过。Huygens、Nash 的独立审阅等待未返回，不计为审阅通过；BUG-0101 和当前变更尚未提交。
- 最新全量首次为 UI 38/38、Node/Electron 297/298，`human-budget` 因待办事件已落库但工作区仍忙而回答收到 409（`work/v5-chain-full-20261105.log`）。测试现等待正式工作区 `busy` 解除再回答，聚焦 1/1；全量复验结果另记，不抹去首次失败。
- 上述测试修正后，以正常桌面权限重跑 `npm test`：UI 38/38、Node/Electron 298/298，失败、取消及跳过均为 0，日志 `work/v5-chain-full-retry-20261105.log`。这是自动验证；独立审阅和用户人工验收仍未完成。下一步接收独立审阅，处理发现后选择性审阅并提交；继续 R3–R8 剩余证据与发布验收。
- 续作已对照正式链测试更新 R5/R8 状态和 Pi 浏览器规格中的过时描述，并把技术栈迁移方案的旧数字标为阶段快照；只记录受控轨迹，未勾选未完成验收。相对文件及目标标题、`git diff --check` 已核对，本次文档调整未重复运行完整测试。Popper 正独立审阅正式截图链，Pasteur 在独立文件补 R6 正式应用验证；结果需接收并检查实际差异后才能采纳。
- 当前源码在 `work/release-check-20261105/mac-arm64/GoalLead.app` 重建未签名隔离目录包，`package:smoke` 正常桌面权限通过；未覆盖旧 `release/`，未构建新 DMG、签名或发布。范围见[验证记录](../docs/validation.md#2026-11-05-隔离目录包-smoke)。
- 随后在 `work/dmg-check-20261105/` 生成当前源码未签名 arm64 DMG，`hdiutil verify` 有效；只读挂载镜像内应用通过隔离 `package:smoke` 后已卸载。未验证 Applications 安装、Gatekeeper、签名/公证和人工验收；没有发布。
- 新增 `test/electron-real-pause.test.js`：正式 Electron/IPC 与受控 SDK 驻留父子委派后，经 UI 暂停、确认两 run 已取消，再确认本地执行披露并提交介入，验证新 run 成功且历史保留。聚焦 1/1；最新全量 UI 38/38、Node/Electron 299/299（`work/real-pause-full-20261105.log`），类型/差异检查通过。最初测试漏确认披露导致等待窗口关闭超时，已补步骤，详见[验证记录](../docs/validation.md#2026-11-05-正式-electron-暂停与介入)。两档截图已自评；独立审阅、真实模型和用户验收未完成。
- 上述测试后续增加保持暂停、正常关闭并重启：检查原两条 run 仍取消、任务保持暂停且无自动续跑，然后经页面显式介入。首次扩展因启动目录刷新未完成而返回配置锁错误；补等待锁解除后聚焦 1/1。扩展后的全量结果另记。

## R4 驻留委派测试进行中（2026-11-04）

- 当前基线 `952e29f`；未跟踪 `test/fixtures/pi-agent-faux.ts`、`test/fixtures/resident-delegation-runtime.mjs`、`test/resident-delegation-runtime.test.js` 为未完成的测试工作，不应视为已验收或直接提交。受控 faux provider 代替真实模型，其余路径使用真实 Workbench、PiHost、Electron utilityProcess、驻留 worker、Pi SDK 和隔离 SQLite。
- 已将挂起条件改为精确匹配子任务输入，并在收到子任务实际挂起的握手后触发取消、关闭或父子进程崩溃；使用测试专用认证避免目录显示未认证。`node --test --test-concurrency=1 test/resident-delegation-runtime.test.js` 默认沙箱内 Electron 四次 SIGABRT，沙箱外最终 5/5 通过。成功场景覆盖父子委派、复用参与者和重开数据库；取消/关闭核对两条 run 均取消，关闭后新 Workbench 的 recover 不启动任何进程；子进程崩溃后 faux 模型区分工具错误和成功结论，父会话报告子任务未完成；父进程崩溃后子 run 取消且无虚假成功总结。测试 worker 改用生产同名 `pi-worker.mjs`，以符合进程恢复的身份校验。
- 追加应用崩溃场景：在隔离 Electron 宿主的父子 run 都运行时 SIGKILL 宿主，另起宿主读取同一 SQLite 并调用真实 recover；两条 run 转为 interrupted、旧 PID 已确认退出、重复恢复不启动 worker 或新增 run。`node --test --test-concurrency=1 test/resident-delegation-runtime.test.js` 沙箱外最终 6/6；使用受控 faux provider，不证明真实模型或任意操作系统行为。
- 已移除 faux 对末尾 assistant 消息的特殊返回和无用控制状态；相同模型目录不再重复写入，减少文件观察竞态，最终驻留测试 6/6。独立审阅者 Huygens 正在只读核查测试可靠性与异常清理，结果尚未返回。
- 新增真实驻留人工等待：子 Agent 经 SDK 工具请求人工输入，另一任务取得执行资格并挂起；忙时回答被拒绝且请求保留，取消另一任务后回答并完成父子汇总。沙箱外完整驻留测试最终 7/7，受控 faux provider 非真实模型。
- 新增真实驻留调用限额：受控模型经 SDK 连续调用 `list_agents`，检查前八次返回目录、第九次明确返回上限错误。沙箱外完整驻留测试最终 8/8；未覆盖跨参与者共享预算及循环/深度限制。
- 新增真实驻留自身委派：SDK 调用 `request_agent` 指向通用 Agent 自身时，工具收到明确循环拒绝且没有创建新参与者。沙箱外完整驻留测试最终 9/9；多参与者循环和深度仍未覆盖。
- 新增真实驻留跨参与者循环：通用 Agent 委派 Manager，后者试图委派回原通用 Agent；宿主返回循环错误，只保留两个参与者和两条 run。沙箱外完整驻留测试最终 10/10；深度和跨参与者共享限额仍未覆盖。
- 新增真实驻留深度限制：隔离配置四个 Manager，沿实际 SDK 工具依次委派；前四层产生四条成功 run，第五层返回深度限制错误。沙箱外完整驻留测试最终 11/11。
- 新增跨参与者共享预算：父 Agent 先调用目录并委派 Manager，子 Agent 的前六次目录调用成功、第七次收到全链第九次调用的限制错误。沙箱外完整驻留测试最终 12/12。
- 基于 `952e29f` 加当前未跟踪测试，`npm run check` 初次发现 faux 的 ESM 扩展名缺失，改为 `.ts` 后通过；沙箱外 `npm test` 为 UI 38/38、Node/Electron 289/289，驻留聚焦 12/12。`npm run build` 及 `git diff --check` 在修正测试专用导入前通过；构建不包含该测试文件。自动测试不等于用户验收。
- 后续加强测试清理：区分预期 SIGKILL 和测试超时，超时不再冒充崩溃；宿主 shutdown 失败也执行子进程及 worker 文件清理，父测试按本次宿主 PID 清理遗留构建目录。修改后 `npm run check` 和沙箱外驻留聚焦 12/12 通过；上段全量通过早于此测试清理变更，不能宣称是当前最终快照的全量结果。
- 崩溃前保存本次两个实际 resident PID，恢复后逐个用 `kill(pid, 0)` 确认 ESRCH；不向这些 PID 发送结束信号。修改后沙箱外驻留聚焦 12/12。此前全量通过早于本次测试修改。
- 测试清理时对仍由本 fixture 持有的 utilityProcess 注册退出监听后结束，并等待退出；5 秒内未退出则报错，最终仍清理生成的 worker 文件。修改后沙箱外驻留聚焦 12/12；尚未故障注入此清理超时分支。
- 补充 R3 跨层证据：成功委派的真实 SDK 用量包含父子两种 Agent 归因，SQLite 重开后汇总不变；关闭前确认已有用量，关闭后 recover 不重复计数。`node --test --test-name-pattern='success|shutdown' test/resident-delegation-runtime.test.js` 沙箱外 2/2；未覆盖取消、崩溃时所有用量边界。
- 追加应用崩溃用量：强杀宿主前确认已有 SDK 用量并保存汇总；恢复后条数和各 token 汇总不低于崩溃前，第二次 recover 汇总完全不变。沙箱外驻留聚焦最终 12/12；未证明崩溃发生在 SDK 写入与事件落库间的补录窗口，也未覆盖真实模型。
- 已补上述补录窗口：测试在真实 worker→宿主通道故意丢弃一条已从 SDK 会话发出的用量事件，另保留至少一条已落库事件；强杀宿主后 recover 精确补回一条及对应各 token 数，再次 recover 不重复计数。隔离 Electron、受控 faux provider，沙箱外驻留聚焦 12/12；这是受控事件丢失注入，不代表真实模型或所有中断时序。
- 追加验证故障注入的 entry 在恢复前不在 SQLite 中；恢复后读取同一 entry，核对参与会话 ID、原始用量数据和未知 run 归因为 null。`node --test --test-name-pattern='应用崩溃后恢复' test/resident-delegation-runtime.test.js` 沙箱外 1/1；更广测试和独立审阅尚待当前快照复核。
- 追加取消用量注入：父子委派期间丢弃一条 SDK 用量事件，取消整条链并关闭驻留后 recover 精确补回该条用量，第二次恢复不重复计数。沙箱外驻留测试最终 12/12；真实 provider 和其他取消时序未覆盖。
- 追加受控模型失败用量：真实驻留 worker 收到 faux SDK 错误响应，run 为 failed；SQLite 用量与实际 SDK 会话 entry 各项一致，关闭后恢复不重计。最初按固定注入 token 断言失败，原因是 faux 流式 provider 重算用量；改为对照实际 SDK 会话后通过。沙箱外驻留聚焦最终 13/13，不代表真实 provider 错误计量。
- 扩展失败用量故障注入：故意丢弃唯一失败响应的 SDK 用量事件，确认初始账本为空、丢失内容与 SDK 会话一致；关闭并恢复后按各 token 字段精确补录，再次恢复不重复。沙箱外完整驻留聚焦最终 14/14，真实 provider 未覆盖。
- 当前测试文件快照已重新执行 `npm test`：UI 38/38、Node/Electron 291/291，日志 `work/resident-delegation-full-20261104.log`；`npm run check`、`npm run build`、`git diff --check` 通过。以上不能替代独立审阅或用户人工验收，独立审阅 Huygens 仍未返回。
- 崩溃测试增加兜底：记录本次 resident 的 PID 与身份 marker，父测试 finally 使用生产 `recoverAgentProcess` 确认退出或只结束身份匹配的进程；无法确认时保留隔离目录并报错。崩溃恢复聚焦 1/1；此前全量结果早于此修改，正常退出测试不证明兜底实际强杀路径，崩溃元数据写入之前的异常仍需复核。
- 进一步在每个 utilityProcess 的 spawn 回调立即记录本次 PID/marker，所有驻留场景的父测试 finally 均以生产身份校验确认退出；隔离目录在身份无法确认时保留。沙箱外驻留聚焦最终 14/14；spawn 回调前宿主退出、兜底强杀及清理超时尚未故障注入，独立审阅仍待返回。
- 新增宿主在崩溃元数据生成前退出的故障注入；父测试确认进程日志至少包含目录进程及父子驻留进程，并逐一确认退出。沙箱外完整驻留聚焦 15/15。此场景不证明 spawn 回调前退出或兜底强杀路径。
- 新增 `browser-screenshot` 聚焦场景：受控 SDK 经真实 resident→Browser Use/Chromium 操作本地合成页面并截图，真实 Workbench 读取登记 PNG、拒绝未登记路径；shutdown 后核对该次 browser daemon PID 已退出。沙箱外 1/1，未经过正式 IPC/Renderer，不代表完整 R5/R8 UI 闭环；其他浏览器进程树未逐一确认。
- 该真实截图场景追加跨任务拒绝及关闭 resident 后重开 SQLite/Workbench 的相同 PNG 读取，沙箱外聚焦 1/1。正式 IPC 已有另行合成截图测试，但尚未与此真实截图路径接成同一闭环。
- 真实截图后追加浏览器进程树检查：首次两次 RED，原因是以整个临时目录筛选时将仍运行的 Electron 测试宿主、GPU、网络和 esbuild 一并计入；按实际浏览器 workspace 与 daemon 父子关系筛选后聚焦 1/1，通过 shutdown 确认本次捕获的进程均退出。该筛选沿用 `scripts/browser-processes.ts`，共享系统更新器按既有规则排除；不证明所有平台或关闭竞态均无遗留。
- 新增 `test/electron-real-screenshot.test.js`：复制当前构建的正式 Main/preload/React 至隔离 app，仅将 Pi worker 的模型 runtime 替换为 faux；预置隔离 SQLite 与任务，经正式 IPC 发送任务，真实 resident/Chromium 截图，正式 preload IPC 取图并在 React 详情展示；未登记路径和跨任务读取被拒绝，核对 1500×960 与 1024×720 窗口及相同图片。沙箱外聚焦 1/1；初始测试因启动自动刷新未完成发送失败，改用窗口启动日志、主进程往返及配置解锁握手后通过。未用真实模型/账号；运行前需先构建 dist。
- 追加两档真实截图链画面并由主代理查看：`work/electron-real-screenshot-evidence/1500x960.png`、`1024x720.png`。窄窗需滚动到截图区域；合成网页与 faux 模型仅作自评，未执行用户验收或完整键盘/辅助技术检查，未修改生产 UI。
- 同一正式 Electron app 中追加真实驻留父子委派与人工表单回答：窄窗显示 Research 待办，用户披露确认通过后父子完成，群聊呈现汇总；沙箱外聚焦 1/1，主代理查看 `work/electron-real-screenshot-evidence/1024x720-human-pending.png`。用受控模型，不代表用户验收或完整多轮问答。
- 上述正式链已扩展为同一子会话两轮澄清：第二轮请求身份不同，旧请求回答经正式 IPC 拒绝且保留当前待办；两轮表单完成后父会话汇总。沙箱外聚焦 1/1；最新全量和人工验收仍待完成。
- 正式链进一步在第二轮后提交方案：确认前无父汇总，错误版本经 IPC 拒绝且方案保留，实际 React 按钮确认后父子恢复；沙箱外聚焦 1/1。使用受控模型与合成决策，不等于用户产品方案认可。
- 正式截图、退出 resident、两轮澄清、方案确认与用量查询已合并为同一任务；验证原截图事件保留与三条 run（截图、父、子），跨任务拒绝仍使用独立任务。沙箱外聚焦 1/1；全量、独立审阅与用户人工验收尚待当前版本复核。
- 正式 app 正常关闭并用同一 Profile 重启后，IPC 确认三条 run、参与者、汇总、用量与截图不变，React 任务页重新加载同一截图；沙箱外聚焦 1/1。未将正常退出等同崩溃恢复。
- 同一链追加 Research 绑定技能读取与真实 SQLite 用量：正式 IPC 查询任务/Agent/模型归因，逐项比对输入、输出、缓存及总量，并在 React 筛选结果核对显示；沙箱外聚焦 1/1。主代理查看 `work/electron-real-screenshot-evidence/1024x720-usage.png`；数据来自 faux，不是供应商账单或人工验收。
- 2026-11-05 当前测试快照先构建后全量：`npm run check`、`npm run build`、`git diff --check` 通过；沙箱外 `npm test` 为 UI 38/38、Node/Electron 298/298，含正式截图/问答/技能/用量链，日志 `work/real-chain-full-20261105.log`。独立审阅与用户验收仍未完成。
- 包含真实本地 Chromium 截图、跨任务隔离、重开与进程树检查的完整驻留聚焦在沙箱外 16/16；该结果仍未包含正式 IPC 与 Renderer 同链闭环。
- 追加活动委派的 `pauseTask` / `exitTask` 真实驻留测试：均等待父子 run 取消，暂停保留 paused 状态，退出后 PID 均清空且宿主不忙。沙箱外聚焦 2/2；以上全量结果早于本次测试追加。
- 暂停场景进一步验证普通发送被拒绝、无自动续跑；明确介入后创建新 run 并返回受控回复，原两条取消记录保留。沙箱外 `pause-child` 聚焦 1/1；真实模型和 UI 介入不在此测试范围。
- 新增真实驻留子 Agent 人工等待期间取消：父子 run 均取消、待办消失，旧 requestId 的迟到回答被拒绝且不创建新 run；连同正常等待/竞争恢复聚焦 2/2。真实账号和 UI 人工交互不在此测试范围。
- 新增真实驻留人工预算重置：先执行七次目录调用、发起第八次人工请求；有效回答后八次调用成功，第九次被限制。沙箱外 `human-budget` 聚焦 1/1；使用受控 SDK，不代表真实模型主动选择工具的行为。
- R7 顺手核对当前任务入口：将 R5 已删除的 `group-workspace-ui.test.js` 改为实际 `react-workspace-ui.test.js`，并将 R5/R6 活动范围描述更新为 React；三个验证路径存在、旧活动路径检索无匹配，`git diff --check` 通过。未据此勾选 R5/R6/R7。
- R7 继续清理架构入口：`docs/architecture.md` 不再把历史测试数字、旧 DMG 和历史审阅描述为当前结果，改指向验证记录与任务状态；架构职责和验收要求不变。
- 发现 [BUG-0101](../docs/bugs.md#bug-0101)：第五层委派被拒绝前仍持久化目标参与者。真实驻留测试先 RED（5 而非 4）；`src/workbench.ts` 将深度门禁移到加入参与者前后，深度及循环聚焦 3/3、类型检查通过。待全量回归和独立复核，修复未提交。
- BUG-0101 当前快照 `npm test` 为 UI 38/38、Node/Electron 293/293（日志 `work/bug-0101-full-20261104.log`），构建及差异检查通过；Nash 正对生产修复独立审阅，Huygens 对驻留测试审阅仍未返回。此前工作区全量结果不替代本次复核，尚未提交。
- BUG-0101 追加真实 SQLite 重开核对：拒绝第五层后参与者及 Agent 会话各保持四个，聚焦 1/1；上述全量测试早于此项断言追加。
- 当前测试及 BUG-0101 修复快照重跑 `npm test`：UI 38/38、Node/Electron 293/293，日志 `work/bug-0101-final-20261104.log`；`npm run check`、`npm run build`、`git diff --check` 通过。两位独立审阅者仍未返回，人工验收不包含在上述结果内。
- 下一步：接收并处理独立审阅，继续复核异常情况下清理与 PID 归属；变化后补验并选择性提交。真实账号、用户人工验收仍未完成。

更新时间：2026-11-04（Renderer/工程栈迁移交付快照；每次接手仍须核对Git）。本文件保存接续入口，不是第二份任务状态。维护要求见[协作规范C-005/006](../docs/standards/collaboration.md#c-005-接手记录字段)。

## 本次提交范围（2026-11-04）

- 用户在三项入口修复后明确要求 commit。本提交一并保存相互依赖的 React/electron-vite 迁移、宿主/浏览器清理与日志、回归/fixture、打包配置、正式文档和 BUG-0098～0100 修复；基准为 `2f77e8d`。实际提交号以 `git log -1` 为准，下方“当前 HEAD / 未提交”保留为提交前验证快照。
- 提交前逐文件用途核对、凭据模式筛查、已验证入口内容指纹与差异检查；`work/`、`dist/`、`release/`、venv、日志/Profile 未纳入。没有新增业务改动，因此沿用本聊天刚完成的 38/38 组件、277/277 Node/Electron、生产构建、真实开发 HMR 与 `.app` smoke 证据，未重复全量测试。
- 本次只提交本地 Git，不推送或发布；独立审阅未完成、用户验收与旧 DMG 限制继续沿下方验证记录。接手先核对 `git status` 与实际 HEAD，不把本提交视作发布或人工认可。

## 当前授权与三项入口修复（2026-11-04）

- 用户本轮仅要求修复审查确认的 CLI 非零返回、打包 Python 模块遗漏和开发服务未加载三项问题。当前 HEAD 仍为 `2f77e8d`，原迁移及本轮修复都未提交；开始时的大量已改/新增/删除文件保留，不按旧记录重置工作区。
- 本轮范围与下一动作见 [CHG-20261104-review-entry-fixes](todo-history-2026-11-09.md#chg-20261104-review-entry-fixes三项入口缺陷修复)，缺陷唯一状态见 [BUG-0098～0100](../docs/bugs.md#bug-0098)，实际命令、红→绿、真实运行与审阅范围见 [验证记录](../docs/validation.md#2026-11-04-三项入口修复bug-00980100)。
- 本轮修改入口：`workers/browser/browser_use_cli.py`、`scripts/prepare-package-runtime.mjs`、`scripts/package-smoke.mjs`、`src/electron/main.ts`、worker/profile 回归及 fake-browser-use CLI；未修改 Renderer 页面/CSS。原文件备份及本轮差异在忽略目录 `work/fix-review-20261104/`。
- 最新自动与真实运行基于本轮未提交快照：38 个组件和 277 个 Node/Electron 测试通过；真实开发 IPC/HMR 与最终重建 `.app` 的正式 Python/Chromium/生产页面 smoke 通过。独立审阅结果和人工边界沿本轮验证记录，不沿用下方历史通过声明。
- `release/mac-arm64/GoalLead.app` 已重建；现有 DMG 本轮未重建，不能作为含修复的产物。未签名/公证、未提交/推送。Vite/Electron/browser-worker 与临时 Profile 均为本轮创建并已关闭清理，无需后续接手者按旧 PID 杀进程。
- 不自动执行其他重构片、真实账号、发布或安装器验收；用户人工认可仍待明确反馈。

## 追加复审与验收收口（2026-11-04）

- 四技能追加复审已处理上一轮发现；Anscombe 8 发现 1 项 P1、3 项 P2、2 项 P3；Anscombe 9 又发现 1 项 P1、4 项 P2、2 项 P3；Anscombe 10 发现 2 项 P2、2 项 P3；Anscombe 11 发现 3 项 P2、1 项 P3，均已修复并补回归。Anscombe 12 主代理范围复核未发现新的可操作问题；四次独立子代理尝试均未返回报告并关闭，不计为独立通过，详见 [验证记录](../docs/validation.md#2026-11-04-四技能复审收口)。
- 浏览器验收清理竞态已修复：`run-SiZ3Mu` 曾剩 87844/87848；后续全量复现抓到真实身份是 `EdgeUpdater --wake-all/--wake`（存活 >95 秒的系统级共享更新器），被父子链误计入会话进程。归属计算已抽到 `scripts/browser-processes.ts`，只排除路径不在本次 runtime 的外部共享进程；第 6 步改为 30 秒有界轮询并在失败时附 `ps` 命令，runtime 内 `crashpad_handler` 仍会被检出。
- Anscombe 追加复审的 1 项 P1、2 项 P2 已修复：验收第 6 步复用 JSON/裸 PID 读取；`stopDaemon` 在 `--reload` 超时或非零退出后，按 Linux `/proc/<pid>/stat` 或 macOS `ps -ww lstart` 的启动指纹复核同一 daemon 再 SIGKILL；旧版裸 PID 再以 `BH_RUNTIME_DIR` 环境归属和 reload 前后指纹确认后清理。第七轮修复 `daemonReady` 对端无换行关闭时挂起，并读取 daemon 的 `BU_BROWSER_ID`；第八轮补齐 reload 返回 0 且 IPC 不可用时的本地清理：等待 2 秒后复核同一 PID/指纹，只有确认本地 daemon 才强杀，remote stop 保持存活。测试 fixture 按平台生成真实指纹，并覆盖旧记录、IPC 可用/消失/无响应关闭、零退出和 remote 超时场景。正常路径仍优先优雅关闭，Windows 跳过无法归属的强杀。
- 中断运行遗留的 launcher 孤儿（2:15PM 起、profile 指向 `work/browser-acceptance/run-xL433Z`）已按实际命令行确认为本仓库 launcher.py 后 SIGTERM 清理。
- Anscombe 9 修复：新增项目先乐观合并 workspace 再选中，陈旧/失败刷新不会立即清空选择；补齐方案显式操作、后续 AgentState 刷新保持任务内模型、旧项目 ID 迁移、未知 daemon 环境与无响应 IPC 清理回归；移除未使用的 `daemonReady` 探测；无模型 Agent 新建时的思考等级不再显示空白。
- Anscombe 10 修复：待确认项目独立保存在 `pendingProjects`，合并进各页面使用的有效工作区，陈旧成功刷新或失败刷新都不会让新项目从选择器和新建任务表单消失；删除项目使用当前有效工作区，不再被原始查询缓存阻挡。含 `/` 的模型 ID 统一用 `slice(1).join('/')` 查询和保存；未选模型时思考控件禁用并显示继承默认模型。daemon 清理测试注入环境读取器，覆盖完整调用点的未知环境拒绝。
- Anscombe 11 修复：新建任务用例改为在项目只存在于 `pendingProjects` 时打开并提交，直接覆盖有效工作区合并；删除项目后立即断言 `selectedProjectId` 清空；`sameDaemon`/`daemonOwnsRuntime` 完整使用注入的环境读取器，新增裸 PID 外部 runtime、本 runtime 和未知环境三种回归。移除仅供测试的隐藏 `#project-filter`，Vitest 与 Electron fixture 改走真实项目选择器。模型选择后等待焦点回到触发器再输入任务标题，消除输入被 `requestAnimationFrame` 抢焦点的偶发失败。三组 `/tmp` 变异分别使新增项目、删除选择和注入环境用例失败。
- 最新证据：`npm run check`、`npm run build`、`git diff --check` 通过；`npm run test:ui` 38/38；`npm test` 在正常桌面权限下为 Vitest 38/38、Node/Electron 270/270，无失败、跳过或取消；`node --test test/worker-runtime.test.ts` 为 34/34。Anscombe 第三轮发现的 1 项 P1、2 项 P2 已修复，第四轮确认 resolved；第五至十一轮追加发现均已处置。报告见 `work/anscombe-review-3-2026-11-04.md` 至 `work/anscombe-review-11-2026-11-04.md`。
- 探针脚本 `work/probe-teardown.mjs` 为临时诊断，留在 `work/`（已忽略），可删除。

## Renderer/工程栈迁移交付快照（2026-11-03）

- 当前 HEAD 为 `2f77e8d`，迁移改动仍在工作区，尚未提交。生产入口已唯一切换到 `src/renderer` 的 React 19 + TypeScript；`electron.vite.config.ts` 接管 Main/Preload/Pi Worker/Renderer，旧 `web/`、`scripts/build.mjs` 和旧 fixture 已删除。
- 样式采用 Tailwind 4 + `src/renderer/styles/base.css` 语义 CSS；旧 `web/style.css` 已移动，无跨目录 import；追加复审已合并两组 `:root`，保留 B 的实际生效 token。
- 追加复审实际验证：`npm run check`、`npm run build`、`git diff --check` 通过；`npm run test:ui` 为 24/24（4 个文件）；`npm test` 在正常桌面权限下为 Vitest 24/24、Node/Electron 253/253；1500×960 与 1024×720 真实 Electron 各 47 个场景，共 94 个通过。默认沙箱的 SIGABRT/Chromium/uv 权限失败已保留并重跑区分。
- 自动证据覆盖首页、任务、详情、待办/问答、暂停/介入、草稿隔离、迟到发送/暂停、设置/供应商、新任务、用量和读取失败恢复。真实 Electron 回归实际暴露并修复了受控输入、焦点返还、授权闭包、Query 旧缓存、迟到响应、Dialog 关闭和筛选重置等问题；独立审阅后又修复了空回答、菜单 Escape 误关宿主弹窗、设置滚动/快捷键、供应商错误分区、认证输入清理、陈旧 ARIA 引用、Dialog 跨周期焦点恢复、OAuth 重试新 URL 自动打开和模型菜单 `Shift+Tab`。
- 三份独立审阅已完成：Renderer 行为/状态、旧测试到 React/Vitest/Electron 的覆盖映射、发布链与 Python/Chromium/安全。P0/P1 已处置；剩余测试缺口、JSdom 无法证明的真实焦点时序、VoiceOver 和 Windows 见迁移方案 11.4/14.2。
- 发布链已落地：`electron-builder.yml`、Python/Chromium runtime 准备脚本、未签名 `.app`/DMG 已完成；最新源码重建后的 `npm run package:smoke` 通过，验证 Renderer、Preload、Pi Worker、随包 Python import 和 headless Chromium；最新 DMG 的 `hdiutil verify` 校验和有效。venv 控制台脚本已改为包内相对解释器，扫描旧构建机绝对路径为 0；`package:dir`/`package:mac` 均关闭签名自动发现，Windows 准备脚本明确拒绝。产物位于 `release/mac-arm64/GoalLead.app` 与 `release/GoalLead-0.1.0-arm64.dmg`。
- 结构化日志已接入 Main/Pi Worker/Python browser worker，Renderer 错误事件经 `diagnostics:renderer` 窄 IPC 上报：Main/Pi Worker 用 Pino JSONL，Python 用 `worker_logging.py` 输出 `entryPoint`、`session`、`executionId`、耗时和结果；IPC 记录 requestId、频道、耗时、结果和错误码，凭证/文本/URL/路径等字段脱敏。最新 `package:dir` 与 `package:smoke` 均通过。
- 迁移记录、逐项差距、收益分数和发布剩余项见 [技术栈迁移 ADR](../docs/adr/0005-renderer-stack-migration.md)；采用的栈与拒绝的备选见 [ADR-0005](../docs/adr/0005-renderer-stack-migration.md)。
- 尚未验证：用户人工验收、真实模型/账号/完整执行链、VoiceOver、Windows、签名/公证/自动更新、发布 CI、完整 Playwright Electron E2E。当前只有未签名 macOS arm64 产物。
- 历史章节中出现的 `web/*`、`test/fixtures/task-workspace-ui.mjs` 等是迁移前记录，不再是当前入口；不要按这些路径恢复旧实现或把它当回退基线。

下一动作优先级：先确认是否接受当前迁移基线和未签名产物；再补签名/公证/自动更新/发布 CI，随后做真实账号、Windows、VoiceOver 和人工验收。

## 首版收口暂停点（2026-11-03）

- 本次 R2 收口基于 `main@4d0cbe8`；修复、测试和对应 bugs/todo/validation/handoff 记录作为同一提交交付。每次接手仍以实际 HEAD/status 为准。
- BUG-0096 与 R2 已按该版本技术收口；正常本机环境全量 285/285，check/build/diff-check 通过，证据见 validation 同名记录。不是用户人工验收。
- 用户要求节省 token，本轮在 R4 开始前暂停。Godel 的 R4 只读分析已中断且无交付结论；下次先沿 `src/pi-host.ts`、`src/resident-process.ts`、`src/resident-worker.ts` 和现有 faux provider 测试补真实驻留父子委派成功、取消/关闭、崩溃恢复验证。真实模型/账号、VoiceOver、Windows、发布包及首版人工验收仍未完成。

## 最新用户范围与授权

当前用户授权继续界面评审改进，最新小需求为 [任务详情待办与截图信息精简](todo-history-2026-11-09.md#chg-20261103-detail-distill精简任务详情待办与截图信息)。沿用方向 B，只改 `web/task-detail.js`、`web/style.css` 和对应 fixture；首次授权偶发问题登记 BUG-0096，不在本轮修复。

最新增量见 [运行状态、待办与任务收尾](todo-history-2026-11-09.md#chg-20261103-monitor-clarity运行状态待办与任务收尾)。两档 Electron 与全量回归已完成，人工验收步骤留在任务条目。

**用户已完成界面现状调研、设计意图、参照与候选选择，最终授权实施首页B运行监视台。** 首页只呈现活跃待办/异常和Task+Session监视，任务页保留全部Task及历史成果；任务详情采用参与者、当前状态/成果/进展、人工待办三区，群聊和完整工作记录按需切换。新任务模型只影响本次任务，允许createTask可选model兼容扩展。决定见ADR-0002与ADR-0004，REQ-001、002、025，执行状态见todo的CHG-20261103-direction-b。

本轮忽略旧视觉token和旧首页A方向，保留四主导航、Task/Agent/Session身份、数据与执行安全边界；不新增通用对话、实时预览、团队协作或供应商认证业务流程。此前README/文档治理与旧R1～R8历史保留，不用旧首页A复选框替代本轮验收。

本轮使用生产renderer和合成宿主的1500×960、1024×720 Electron截图；用户选择B不等于最终人工验收，真实模型/完整执行链不在本轮渲染证据范围。

## 工作区指纹与既有改动

- 核对HEAD：`38c3ff4a522213a17fd2c394c09054b5c2a22457`，main。`726a345`是v6重构及模型/用量修复提交，`38c3ff4`已提交OAuth适配；不要沿用旧文字“OAuth仍全部未提交”。
- 原方案的`73d1882`只是实施起点，不是当前版本，也不能代表后来所有工作。
- 本轮开始已有未提交界面收口改动：`web/index.html`、`web/style.css`、`web/task-detail.js`、`web/task-workspace.js`、`test/fixtures/task-workspace-ui.mjs`、`test/renderer-regressions.test.js`，来源沿validation的2026-11-03“任务详情窄窗口切换”记录核对。本轮在其上继续，不回滚这些用户工作。
- 本轮首页B新增/修改：`src/electron/contract.ts`、`src/electron/main.ts`、`src/workbench.ts`、`web/index.html`、`web/style.css`、`web/task-workspace.js`、`web/task-detail.js`、`web/model-settings.js`及对应renderer/Workbench/IPC/Electron fixture测试；新增docs/adr与REQ-025。其他文档和未提交改动继续按Git diff区分，不整目录暂存。
- `docs/validation.md`保留此前文档治理及并发界面工作的追加记录；本轮README检查结果留在todo，不另追加验证历史。源码不靠回滚恢复到旧hash。
- 当前文档差异未提交；具体列表以`git status --short`和diff为准。根/目录AGENTS、requirements、standards、审计与handoff包含此前文档治理交付，不能只带走handoff而遗漏规范。

以上文档治理差异已在本轮README工作开始前存在。本轮仅编辑README、todo和handoff；期间观测到GLOSSARY.md并发变化，未编辑或回退，其他已有差异继续保留。

## 从哪里继续

| 要找的事实 | 唯一入口 |
| --- | --- |
| README优化的范围、静态检查及未覆盖 | [todo](todo.md)的CHG-20261103-readme |
| 产品方向、旧决定替代、逐条通过条件 | [PRODUCT](../PRODUCT.md) → [REQ-001～024](../docs/requirements.md) |
| 当前各片完成/缺口和文档任务结果 | [todo](todo.md)，不从方案快照推断 |
| 顺序、依赖和影响旧Task | [历史任务档案](todo-history-2026-11-09.md)、todo原Task迁移表 |
| 协议/限值、迁移和技术理由 | [工作区规格](../docs/group-workspace-spec.md)、[方案](../docs/workspace-refactor.md)、[架构](../docs/architecture.md) |
| 当前视觉与具体交互 | [DESIGN](../DESIGN.md)；两次不同的候选A不可混淆 |
| 怎么安全编码、测试和交付 | [根AGENTS](../AGENTS.md) → [规范目录](../docs/standards/README.md)及目录AGENTS |
| 缺陷状态、验证证据、人工步骤 | [bugs](../docs/bugs.md)、[validation](../docs/validation.md)、[human-acceptance](../docs/human-acceptance.md) |
| 这次为什么重组文档 | [历史验证记录](../docs/validation.md) |

源码定位：workspace-contract/store/view、Workbench、Electron contract/main/preload；agent-skill-catalog/saved-session-usage为纯目录/解析，agent-skills/pi-session为SDK装配；前端task-workspace/task-detail与既有settings/model-settings/provider-list。该映射帮助找入口，不表示所有路径已验收。

## 证据新鲜度

- 本轮README静态核对基于HEAD `38c3ff4`加当前差异，检查链接/锚点、命令与界面入口并完成文字自评；具体结果及未覆盖见CHG-20261103-readme。未重新安装/启动、跑业务检查或独立审阅，不改变原验证与人工结果。
- validation中2026-11-02的232/232、241/241、250/250分别对应当时工作区，不能当当前HEAD加全部未提交差异的新验证。
- 2026-11-03并发界面工作已追加250/250、check/build通过记录。本次文档执行者没有运行或独立复核这些业务命令，不能冒认自己得到该结果，也不能扩展为长执行链/人工通过。
- 本轮首页B已实际执行`npm run check`、`npm run build`、`git diff --check`并通过；最终`npm test`为257/257。首次全量出现已登记BUG-0011悬停偶发失败，隔离连续6次通过但不关闭历史问题。两档生产renderer+合成宿主截图已查看，独立审阅与人工状态见validation同名记录。
- 本轮UI文档及视觉资料的检查/独立审阅与代码hash比对以validation的“独立UI规范与视觉表达”记录为准；前两轮“三类变更执行规范”“文档治理”保留为历史。未运行npm test/check/build、真实UI或真实模型；规范不是已新增自动门禁的证明。
- 新工作区人工结果仍只以用户明确反馈更新；旧版本653e089浏览器执行链的认可不能扩展到新首页。独立审阅的范围也必须按其报告区分。

## 运行资源与清理边界

本轮为候选静态稿启动过127.0.0.1:8765的Python HTTP服务，已在展示后按实际PID停止。真实Electron合成fixture及全量测试拥有的进程均已退出；未启动真实模型、账号或外部任务网站。此前文档任务曾观测127.0.0.1:8769有Python监听进程PID55867，可能属于原型服务；本轮未复查、未停止。端口/PID仅为旧观测，重新接手先查所有权，禁止按旧PID或端口直接kill；不假定先前工具会话仍有效。

## 下一动作

- 详情精简已完成实现、两档 Electron 目视检查及 Confucius 独立增量审阅，类型/构建通过；全量 192/193 的剩余失败为 BUG-0096，验证范围见 `CHG-20261103-detail-distill`。人工验收：在 1500×960 与 1024×720 打开有人工待办的任务，确认中栏只显示「等待你处理」，右侧表单保留实际问题；在静态截图区确认每张图只出现一次时间，并尝试打开截图、保留回答草稿及从群聊返回待办。

- 最新交付为评审五项优化，`38c3ff4` 加工作区差异。实现与复验入口见 [任务状态](todo-history-2026-11-09.md#chg-20261103-critique-followupb-运行监视台评审五项优化) 和 [验证记录](../docs/validation.md#2026-11-03-评审五项优化)。下一动作是按人工验收入口走真实任务链，当前用户验收待反馈。

- 2026-11-03 Impeccable 只读界面评审完成，基于 `38c3ff4` 加当日未提交差异。两档生产 renderer 合成 IPC 回归共 72 个场景通过。评分与建议见 [评审快照](../.impeccable/critique/2026-11-03T06-03-54Z__web-index-html.md)，运行证据见 `work/critique-current-b` 和 `work/impeccable-assessment-b`。已登记 [BUG-0093](../docs/bugs.md#bug-0093)、[BUG-0094](../docs/bugs.md#bug-0094) 和 [BUG-0095](../docs/bugs.md#bug-0095)。临时 Electron 进程与配置已清理。后续按用户选定优先级推进，真实任务链和人工验收仍待核。

当前首页B实现与检查结果看todo的CHG-20261103-direction-b和validation同名追加记录；README、文档治理与旧首页A记录保留为历史。下一步由用户查看实际截图并指出修正或明确人工验收，不自动扩展到旧R1～R8未完成项。

若继续真实产品联调，先取得HEAD/status并区分本轮与其他未提交工作，优先验证新createTask模型参数的真实preload/IPC路径及任务创建后全局默认不变；真实模型、完整执行链、键盘全遍历、VoiceOver、Windows和发布包仍需单独范围与证据，不能从合成renderer结果推定。

交接更新：核对日期/HEAD/status、最新范围、验证后变化、运行资源、todo入口和立即下一动作；长期要求写入拥有的requirements/规格/标准，运行事实追加validation。

## B 运行监视台体验修复接续入口

用户再次明确选择 B，并授权实施评审及补充项。接手先读 [当时的验证记录](../docs/validation.md) 与 todo 中 CHG-20261103-monitor-ux-repair。当前工作区含前序改动，按实际 diff 区分。成果采用保守分支，普通回复在群聊中明确导出，实际截图沿用原证据链；正式成果协议须有明确来源及历史兼容决策。验收入口见 [当前人工验收步骤](../docs/human-acceptance.md)（原 B 专项步骤见 Git 历史）。

2026-11-03 用户授权处理独立评审并提交当前工作区。两位 subagent 分别执行 `frontend-ui-engineering` 与 `ponytail-review`；最终无可复现的阻断发现，清理旧首页无引用 CSS，详见 todo 的 CHG-20261103-review-cleanup。审阅者沙箱内 uv/Chromium 初始化失败，主代理获授权在正常环境重跑；最终全量 279/279、类型、构建和差异检查通过。BUG-0097 的 fixture 焦点握手已修复并在原全量入口复验，BUG-0096 保持待确认。已查看两档 Electron 合成 IPC 的首页及项目菜单，真实模型、VoiceOver、Windows 和用户人工验收仍未完成。

## 2026-11-05 首个大版本收尾状态（HEAD `87fe641`）

- 已提交：BUG-0102/0104/0105 打包链修复、BUG-0106 超时清理、BUG-0107/0108 核实关闭不处理、Hubble 独立界面审阅两项 P2 修复（`856e136`）、Hilbert 独立源码审阅完成；缺陷台账未关闭表已清空。
- 全量复核（沙箱外、正常桌面权限）：Node/Electron 303/303、Vitest 38/38、tsc 与 `git diff --check` 通过；记录见 validation 2026-11-05 条目。工作区干净。
- 发布链：`release/GoalLead-0.1.0-arm64.dmg`（11-05 17:44）含 BUG-0102/0104/0105，但早于 BUG-0106 与 Hubble 修复；当前 HEAD 未重建 DMG。未签名/未公证。
- 阻塞（需用户/外部环境）：REQ-022 人工验收（演示链就绪，可跑 `npm run accept:browser`）；真实模型/账号端到端受额度限制；签名/公证/自动更新、Windows、VoiceOver、完整 Playwright E2E。
- 下一动作：优先由用户执行人工验收或明确是否重建 DMG；代码层无可自动推进的剩余缺陷。

## 2026-11-08 签名 DMG 与公证阻塞（HEAD `20c894f`）

- 已提交：`electron-builder.yml` 新增 `identity` 指定 Apple Development 证书；签名 DMG 重建（`release/GoalLead-0.1.0-arm64.dmg`，324MB，含 BUG-0106 + Hubble 修复）。
- 验证：`codesign --verify --verbose=4` 通过（runtime hardened、TeamIdentifier=F6JBLV29HT、全部嵌套组件有效）；产物 smoke 通过；`latest-mac.yml` 与 blockmap 同步。早前 `codesign --verify --deep` 的 "invalid signature" 是 Electron 嵌套组件重复验证的已知假阳性，verbose 校验证明签名本身有效。
- 公证阻塞：electron-builder 26 需 `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` 环境变量；本机未配置，builder 自动跳过。公网分发需 Apple Developer 账号凭据，属用户环境阻塞。
- 仍待：REQ-022 人工验收（演示链报告在 `work/browser-acceptance/run-xFYEay/report.md`，人工结论栏待签署）；真实模型/账号端到端（额度限制）；Windows、VoiceOver、完整 Playwright E2E；公证与自动更新服务器配置。
