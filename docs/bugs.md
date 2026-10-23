# 缺陷台账

记录与状态按 [维护规范](bug-management.md) 更新。修复完成不等于验证完成，已关闭也不代表已提交或已发布。

本台账只保留 2026-10-23 及之后发现、仍属于当前产品范围的缺陷。更早缺陷记录已从现行文档删除；如需追溯，仅通过 Git 历史查看，不再作为当前规格、验证或待办依据。

## 索引

| 编号 | 问题 | 优先级 | 状态 | 修复引用 |
| --- | --- | --- | --- | --- |
| [BUG-0038](#bug-0038) | 关于页将尚未实现的派工执行和授权描述为现有能力 | P3 | 已关闭 | 工作区，未提交 |
| [BUG-0039](#bug-0039) | 总管请求包含回调函数，子进程传输失败导致真实对话无法启动 | P1 | 已关闭 | 工作区，未提交 |
| [BUG-0040](#bug-0040) | 重建旧库前未确认遗留进程停止，PID 记录被删除 | P1 | 已关闭 | 工作区，未提交 |
| [BUG-0041](#bug-0041) | 正常运行被当作未确认旧进程，阻止其他项目发送 | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0042](#bug-0042) | 项目菜单切换后沿用上一项目草稿 | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0043](#bug-0043) | 发送响应迟到后清空后来选中项目的新草稿 | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0044](#bug-0044) | 小窗口模型菜单超出对话抽屉并被裁切 | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0045](#bug-0045) | 点击已配置供应商的“断开连接”却进入连接详情页 | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0046](#bug-0046) | OpenAI 浏览器显示认证成功后应用仍报“认证未完成” | P1 | 已关闭 | 工作区，未提交 |
| [BUG-0047](#bug-0047) | OAuth running 阶段状态已更新但供应商页仍停在“正在启动认证” | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0048](#bug-0048) | 账号授权拿到 OAuth 地址后仍需再次点击，且正常流程提示过度解释 | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0049](#bug-0049) | 任务工具同步校验异常逃出主进程消息监听器 | P1 | 已关闭 | 工作区，未提交 |
| [BUG-0050](#bug-0050) | 后续对话拿不到已保存任务标识，无法可靠更新已有规划 | P2 | 已关闭 | 工作区，未提交 |
| [BUG-0051](#bug-0051) | 轮询重建任务卡导致详情自动收起并丢失键盘焦点 | P2 | 已关闭 | 工作区，未提交 |

## BUG-0038

### 关于页将尚未实现的派工执行和授权描述为现有能力

- 发现：2026-10-23，Codex 重新梳理项目时核对现行文档与代码。优先级：P3。状态：已关闭。
- 影响：当前集群切片 a，核对版本 `915f48b`。用户可能误以为当前能够派工、修改代码、执行命令并逐项请求授权。
- 复现与结果：打开「设置 → 关于 CodeLead」。页面写有「由 agent 拆解并执行」及「worker 改代码与运行命令前会逐项请求授权」；预期明确当前仅支持只读项目对话，并将派工、worker 和命令授权标明为后续能力。
- 位置：`web/index.html`，`#settings-about`；对照 `docs/product.md`、`src/domain.ts` 的 `AgentRequest` 及 `src/pi-agent.ts` 的 `runPi()`。
- 原因与修复：界面说明先行描述后续产品方向，未区分已实现范围。关于页现改为明确区分：当前支持只读项目对话以及总管记录任务组/待执行任务；当前不会启动 worker、修改项目文件、运行终端命令，也没有命令授权流程。
- 修复引用：工作区，未提交。
- 验证：2026-10-23，本轮在真实 Electron 的「设置 → 关于 CodeLead」检查生产页面：旧的「worker 改代码与运行命令前会逐项请求授权」文案不存在，页面实际显示上述当前能力边界。切片 b 的任务规划工具另以受控模型和真实供应商分别验证，但这不改变 worker/文件/命令能力仍未实现的结论。

## BUG-0039

### 总管请求包含回调函数，子进程传输失败导致真实对话无法启动

- 发现：2026-10-23，Codex 审查，另一模型复核。优先级：P1。状态：已关闭。
- 影响：`915f48b`，模型配置可用时所有经生产 PiHost 发起的总管对话；不是供应商认证或网络故障。
- 复现与结果：Workbench 调用 PiHost.run，传入含 onEvent、onSpawn 和 signal 的 AgentRequest；PiHost 将整个对象交给 utilityProcess.postMessage。预期 worker 收到只含运行参数的数据；实际原生传输报「An object could not be cloned」，外层转换为「无法启动模型服务」。
- 位置：`src/pi-host.ts`，`run()` 的 request 传输；`src/electron/main.ts` 的 child.postMessage；`src/pi-contract.ts` 的严格 piRunSchema。
- 原因：集群改版删除了旧版 runRequest 字段挑选，误将含回调的本机对象用作跨进程 DTO。应只发送 kind、cwd、prompt、runDirectory，回调与取消信号留在主进程。
- 修复引用：工作区，未提交。
- 修复前验证：Codex 用独立 Electron utilityProcess 和同形请求复现原生克隆失败，未读取真实认证；另一模型用实际 PiHost 和执行结构化克隆的替身传输复现 configured/available 为 true 时 run 失败。现有 SDK 测试直接调用 runPi，IPC 测试替换 PiHost，均未覆盖此边界。待办：补生产 PiHost 的可克隆消息与 worker Schema 回归，再验证真实供应商对话。

- 修复：PiHost 仅发送 kind、cwd、prompt、runDirectory；回调与 AbortSignal 保留在主进程，返回类型显式为 ManagerResult。
- 修复验证：2026-10-23，Codex 新增实际 PiHost 回归，发送端先 structuredClone 再用严格 worker Schema 校验，验证结果、文本事件与 onSpawn。测试修复前失败、修复后通过；另以原生 Electron utilityProcess 和隔离 worker 验证生产 PiHost 完成传输与回调。另一模型只读复核通过。未调用真实供应商，此关闭仅确认原传输阻断已消除。

## BUG-0040

### 重建旧库前未确认遗留进程停止，PID 记录被删除

- 发现：2026-10-23，另一模型后端审查，Codex 用本机隔离子进程复核。优先级：P1。状态：已关闭。
- 影响：`915f48b`，旧版本异常退出且仍有执行进程时启动新版；旧版 worker 可能拥有写文件与运行命令能力。这是运行安全门禁，不等同于不迁移历史数据的产品取舍。
- 复现与结果：v2 SQLite 的 sessions.data 保存一个仍存活的旧运行 PID；构造新 Store 后再执行 Workbench.recover。预期重建前确认相关进程停止，无法确认则保留恢复信息并阻止新运行；实际 sessions 被删除，activeRuns 返回空，遗留进程仍在且新运行可以成功。
- 位置：`src/store.ts` 构造函数非 v3 重建分支；`src/electron/main.ts` 先构造 Store、后调用 recover 的启动顺序。
- 原因：重建丢弃了唯一的旧运行身份记录，当前恢复仅能处理新 runs 表。须在删表前处理或保留旧进程恢复信息。
- 修复引用：工作区，未提交。
- 修复前验证：使用临时 v2 带外键数据库和自行创建的无写入子进程，重建与恢复后确认子进程存活、activeRuns 为空、新只读替身运行成功；最后只结束该测试子进程。未启动旧版本真实写入 worker。待办：覆盖可确认停止、无法确认身份与停止失败的重建路径。

- 修复：非 v3 重建前校验旧 projects/sessions 中的运行记录，对 running/interrupted PID 只发信号 0 检查；仅 ESRCH 视为已停止。PID 存活、EPERM 等无法确认或记录损坏均保留原表与版本并拒绝重建，提示先在旧版本确认停止。不自动终止或认领旧进程。
- 修复验证：2026-10-23，临时真实 SQLite 回归覆盖 v1 projects、v2 sessions 中存活 PID 阻断且原库保留，ESRCH 后重建，EPERM 阻断、终态运行允许重建及负 PID 记录拒绝。原阻断测试修复前失败、修复后通过；另一模型复核通过。PID 存活测试使用测试进程自身且仅探测信号 0，ESRCH/EPERM 为系统调用替身；未重跑真实旧版写入 worker。

## BUG-0041

### 正常运行被当作未确认旧进程，阻止其他项目发送

- 发现：2026-10-23，Codex 与另一模型审查及复现。优先级：P2。状态：已关闭。
- 影响：`915f48b`，任一项目正在运行时，其他项目不能发送或删除；违反当前不同项目可分别运行的产品范围。
- 复现与结果：项目 A 发起挂起的替身 Agent 请求，项目 B 显示 busy=false；向 B 发送。预期 B 独立运行；实际抛「旧执行进程的停止状态尚未确认」。
- 位置：`src/workbench.ts`，`#unconfirmed()`、`sendMessage()`、`deleteProject()`；`src/store.ts`，`activeRuns()`。
- 原因：activeRuns 同时包含本实例正常 running 的记录，全局旧进程门禁未排除 #active 持有的运行。应明确区分正常活动与未确认遗留运行。
- 修复引用：工作区，未提交。
- 修复前验证：临时真实 SQLite、实际 Workbench 和挂起 Agent 稳定复现。当前并发测试仅断言 B 不忙，没有实际向 B 发送。待办：实际双项目并发、单项目并发拒绝和遗留进程全局拒绝分别回归。

- 修复：旧进程门禁按 projectId/runId 排除本实例 #active 中持有的正常运行；其他 running 或带 PID 的 interrupted 继续全局阻断。
- 修复验证：2026-10-23，真实 Store/Workbench 回归实际向两个项目并发发送并收到各自结果，确认单项目重复发送及忙时删除仍拒绝、空闲项目可删除、未确认遗留 PID 仍阻止所有项目发送和删除。修复前双项目测试失败、修复后通过；另一模型复核通过。

## BUG-0042

### 项目菜单切换后沿用上一项目草稿

- 发现：2026-10-23，Codex 实际 Electron 隔离窗口审查。优先级：P2。状态：已关闭。
- 影响：`915f48b`，通过项目菜单切换项目，可能将原项目的未发送内容误发到另一项目。
- 复现与结果：A 输入「A 的未发送草稿」，通过菜单选 B；预期 B 显示自己的草稿或空输入，实际仍显示 A 内容；在 B 输入草稿再切回 A，实际显示 B 内容。
- 位置：`web/app.js`，项目切换事件、`restoreDraft()`、`refresh()` 中依赖 document.activeElement 的恢复条件。
- 原因：切换只保存旧草稿，恢复放在轮询末尾且仅 body 无焦点时执行；菜单关闭后焦点回到 project-switcher，恢复一直跳过。应在明确的项目切换完成点恢复对应草稿，而不是依赖页面失焦。
- 修复引用：工作区，未提交。
- 修复前验证：1500×960 实际 Electron、生产 web 资源和隔离桥接数据复现，读取输入与焦点并查看完整截图；未调用真实模型。临时反转草稿恢复的焦点条件后，27 项测试仍通过；源码按原字节恢复，说明当前测试缺少草稿隔离回归。待办：覆盖鼠标与键盘切换、空草稿、往返恢复及轮询不覆盖正在输入的内容。

- 修复：新增统一 selectProject 边界，保存旧草稿后立即恢复目标项目草稿，添加和删除也复用此路径；取消依赖 document.activeElement 的轮询恢复。刷新按选择版本拒收迟到详情与事件，包含 A→B→A。
- 修复验证：2026-10-23，执行生产 renderer 事件处理器的 VM 回归覆盖菜单焦点、往返、空草稿、轮询、新增/删除及快速切换；原草稿隔离用例修复前失败、修复后通过。1500×960 实际 Electron 隔离窗口确认 B 初始输入为空、回 A 恢复原草稿，已查看完整截图。另一模型完成代码复核；窗口为修复者自行复核，非用户验收。

## BUG-0043

### 发送响应迟到后清空后来选中项目的新草稿

- 发现：2026-10-23，Codex 实际 Electron 隔离窗口审查。优先级：P2。状态：已关闭。
- 影响：`915f48b`，发送请求尚未应答时切换项目并输入，未发送内容丢失。与 BUG-0042 的恢复条件不同，是发送回调缺少上下文归属校验。
- 复现与结果：在 A 发送，桥接暂缓返回；切换到 B 并输入「B 的新草稿」，再放行 A 的响应。预期 B 的输入不变；实际输入被清空，queueDraft 又将 B 的内存草稿写为空。
- 位置：`web/app.js`，`#chat-form` 的 submit 处理，在 await sendManagerMessage 后清空输入并调用 queueDraft。
- 原因：异步回调使用了可变的当前输入和 selected，没有保存提交项目及草稿版本。应将发送收尾归属到提交时的项目，仅清理已发送版本。
- 修复引用：工作区，未提交。
- 修复前验证：生产 renderer、真实 Electron 与延迟可控的隔离桥接复现，记录应答前 B 输入非空、应答后为空。非真实供应商延迟测试。待办：覆盖发送成功与失败、切换及同项目继续输入后迟到响应均不丢新内容。

- 修复：发送时冻结项目与草稿对象版本，成功仅删除该项目仍未编辑的已发送版本；不清理其他项目输入，不改变其他项目焦点或抽屉状态。同项目编辑后即使改回相同文字，也保留新草稿。
- 修复验证：2026-10-23，生产发送处理器 VM 回归覆盖迟到成功、失败、跨项目新输入及同项目编辑再改回；关键用例修复前失败、修复后通过。真实 Electron 延迟桥接确认 A 应答后 B 新草稿保持不变。反转版本归属判断导致两个回归失败，按原字节恢复后通过；另一模型代码复核通过。未使用真实供应商延迟。

## BUG-0044

### 小窗口模型菜单超出对话抽屉并被裁切

- 发现：2026-10-23，Codex 实际 Electron 隔离窗口审查。优先级：P2。状态：已关闭。
- 影响：`915f48b`，1024×720 窗口打开对话栏模型菜单，名称、选中标记等内容可能被裁掉。
- 复现与结果：缩小窗口后展开模型菜单。预期菜单完整可见并可操作；实际抽屉宽 320px、菜单宽 360px，菜单横跨 x=672.5～1032.5，而抽屉仅覆盖 x=690～1010，其 overflow:hidden 裁切菜单两端，右端同时超出视口。
- 位置：`web/style.css`，`.model-popover`、`#manager-panel` 以及 1180px 响应式规则。
- 原因：菜单按视口计算固定宽度，没有适配抽屉可用空间和裁切祖先。应限制为容器可用宽度，或使用不受抽屉裁切且校正视口边界的浮层。
- 修复引用：工作区，未提交。
- 修复前验证：1024×720 实际 Electron，读取 DOM 边界并查看完整截图；模型名与供应商为明确标注的隔离示例。待办：最小与默认窗口覆盖长模型名、选中项、多模型滚动和思考菜单完整可操作性。

- 修复：模型与思考菜单改以 composer-footer 为定位容器，宽度不超过可用空间；思考菜单右对齐，模型控件可收缩并截断长标签。
- 修复验证：2026-10-23，真实 Electron 1500×960 和 1024×720 自行复核并查看完整截图。最小窗口模型菜单宽 294px，x=705～999，完整位于 x=690～1010 的抽屉内；26 个隔离示例模型可滚动选择长名称项，选择后菜单收起；思考菜单 Low/Medium/High 均可见并成功切换。另核对运行停止控件与草稿保持。另一模型完成代码复核，未声明用户视觉认可。

## BUG-0045

### 点击已配置供应商的“断开连接”却进入连接详情页

- 发现：2026-10-23，用户实际界面截图反馈。优先级：P2。状态：已关闭。
- 影响与复现：设置 → 模型供应商中，已配置供应商显示“断开连接”；点击该按钮。预期打开二次确认弹窗，实际进入“连接 OpenAI Codex (legacy)”等连接方式详情页，无法按入口语义执行断开。
- 位置：`web/provider-list.js` 的供应商列表按钮属性；`web/app.js` 的 `#provider-cards` 点击处理。
- 原因：列表按钮输出 `data-provider-action="disconnect"` 与 `data-provider-id`，但点击处理仍查找已经不存在的 `data-provider-disconnect`。查找失败后按钮自身又匹配 `[data-provider-id]`，因此错误落入“进入供应商详情”分支。
- 修复：点击处理直接消费列表现有的 `data-provider-action="disconnect"`，并从同一按钮的 `data-provider-id` 取得供应商身份；断开分支打开确认弹窗并立即返回，不再进入连接详情页。
- 修复引用：工作区，未提交。
- 验证：生产 handler 回归直接执行 `web/app.js` 的点击处理，确认断开按钮只打开确认动作且不设置详情页供应商；聚焦测试 7/7 通过。隔离真实 Electron 使用生产 `web/` 页面，点击“断开连接”后实际出现“断开 OpenAI Codex (legacy)”确认弹窗，供应商目录保持可见、连接详情保持隐藏；确认后 mock `disconnectProvider` 仅调用 1 次，供应商回到“连接模型”。截图位于忽略目录 `work/bug-0045/disconnect-confirm.png`，已人工查看。该窗口验证没有读取、删除或修改用户现有 Kimi/OpenAI 凭证。

## BUG-0046

### OpenAI 浏览器显示认证成功后应用仍报“认证未完成”

- 发现：2026-10-23，用户真实 OpenAI OAuth 截图反馈。优先级：P1。状态：已关闭。
- 影响与复现：设置 → 模型供应商 → OpenAI → 账号授权；浏览器回调页显示 “Authentication successful”，CodeLead 随后仍显示“认证未完成，未能确认凭证已保存。请重新连接”。预期应用明确区分浏览器回调、授权码换 token、凭证保存和本地状态同步，并在真正保存成功后才视为已连接。
- 现场事实：仅检查本机认证文件的 provider/type 元数据，没有读取或输出令牌内容；失败后 `auth.json` 中存在 `kimi-coding` 与 `azure`，不存在 `openai`。用户按新增分类重新登录后确认 token exchange 为 HTTP 403。随后用不含真实授权码/令牌的无效请求从 Node 网络栈探测同一 token endpoint，安全解析到 `error.code=unsupported_country_region_territory`；进程环境没有 `HTTP_PROXY/HTTPS_PROXY`，而 macOS 系统 HTTP/HTTPS/SOCKS 代理已启用，Electron `app.resolveProxy()` 对该 token URL 返回 SOCKS5、不是 DIRECT。
- 位置：`src/pi-auth.ts` 的认证失败分类；`src/pi-worker.ts` 的 OAuth notify 转发；当前 `@earendil-works/pi-ai@1.3.0` 的 `openai-chatgpt` OAuth 实现。
- 原因：当前 OpenAI provider 使用新的 Sign in with ChatGPT 流程。SDK 在 callback 收到 code 后先返回浏览器成功页，随后才用全局 `fetch()` 请求 token endpoint。CodeLead 的 Pi worker 原样使用 Node `fetch`，它没有采用 Electron/Chromium 的系统代理解析，导致浏览器经系统代理授权成功，而 token exchange 从不同的直连出口发出并被 OpenAI 以 `unsupported_country_region_territory` 拒绝。原错误分类又未识别新版 OpenAI OAuth 文案，因此最初只显示 generic“认证未完成”。
- 修复：Pi worker 安装由 Electron `net.fetch()` 委托的 global fetch，使 OAuth token exchange、token refresh 及同一 worker 中的模型网络请求使用 Chromium 网络栈并遵循应用/系统代理，而不是 Node 直连。认证错误分类同时覆盖新 OpenAI 与 legacy Codex 文案，新增 `unsupported_country_region_territory` 的明确区域/网络出口提示，并继续区分 token 契约、本机凭证保存及 `CredentialSynchronizationError`。正常 token exchange 状态最终收敛为“正在完成授权…”。
- 修复引用：工作区，未提交。
- 当前验证：认证分类聚焦回归覆盖新版 OpenAI HTTP token request、`unsupported_country_region_territory`、invalid refresh token、缺少 ID token/direct scope、嵌套凭证存储错误和 credential-synchronization，并检查固定提示不包含测试 secret。网络适配回归确认 SDK global fetch 可被 Chromium delegate 替换；Electron 只读代理解析确认 token URL 使用 SOCKS5。真实 utility-process 探针被运行器安全策略拦截，未计为通过。
- 修复验证：2026-10-23，用户在含网络出口修复的 CodeLead 中重新执行真实 OpenAI “Sign in with ChatGPT” 并明确反馈“认证完成”，原 HTTP 403/认证未完成阻断不再出现，因此按原真实触发路径关闭。随后对默认生产数据目录只读检查未发现 `openai` 条目，但当前 Electron 支持 `CODELEAD_USER_DATA_DIR` 独立 profile，无法确认该检查与用户正在运行的实例属于同一数据目录，因此没有把默认路径结果作为反证，也未据此宣称跨重启持久化已额外验证。

## BUG-0047

### OAuth running 阶段状态已更新但供应商页仍停在“正在启动认证”

- 发现：2026-10-23，用户实际界面截图反馈。优先级：P2。状态：已关闭。
- 复现：供应商认证开始后，主进程状态从“正在启动供应商认证…”更新为带 `auth.url/message` 的 running 状态，但 `locked`、settings 和 catalog 长度保持不变。预期供应商页显示新的认证说明和“打开授权页面”；实际 renderer 轮询已拿到新状态，却因刷新签名未包含 auth 内容而不调用 `renderProviders()`，页面看起来一直卡住。
- 位置：`web/app.js` 的 `refresh()` 与 `renderProviderAuth()`。
- 原因：供应商区域的重绘被项目刷新 `signature` 间接门控；该 signature 只包含项目、settings、locked 和 catalog 长度，没有包含 `auth.message/url/prompt/authProvider`。OAuth running 阶段内部状态变化因此可能完全不触发 UI 更新。
- 修复：每次轮询拿到最新 AgentState 后都调用 `renderProviders(agentState)`；供应商列表自身已有细粒度 signature，可避免无意义重建，而认证面板能及时消费每次 auth 状态变化。无项目状态也使用同一规则。
- 修复引用：工作区，未提交。
- 验证：生产 renderer 的 VM 回归覆盖 `locked=true` 保持不变、仅 auth running 内容变化的场景，确认供应商重绘次数增加并拿到最新授权说明；聚焦 renderer 回归 7/7 通过。

## BUG-0048

### 账号授权拿到 OAuth 地址后仍需再次点击，且正常流程提示过度解释

- 发现：2026-10-23，用户完成真实 OpenAI 认证后反馈。优先级：P2。状态：已关闭。
- 影响与复现：设置 → 模型供应商 → 供应商详情 → 账号授权。用户已经明确发起 OAuth，但 SDK 返回授权地址后 CodeLead 只显示“打开验证页面”，仍要求再点一次；认证中同时展示“浏览器成功仅代表回调完成，应用仍需换取并保存令牌”等实现细节。断开确认也包含重复标题和已下线的“相关会话”说明。预期正常流程只展示当前动作与必要风险，异常诊断留到失败状态。
- 位置：`web/app.js` 的认证状态渲染与 `openProviderAuth` 调用；`web/index.html` 的认证操作；`web/provider-list.js` 的断开确认；`src/pi-worker.ts` 的 OAuth 状态文案。
- 原因：renderer 只把 `auth.url` 暴露为手动按钮，没有在“用户已经主动选择账号授权”的认证轮次里触发浏览器打开；此前为排查 BUG-0046 临时加入的 OAuth 内部阶段解释也留在了正常状态。断开弹窗沿用了旧工作台语义。
- 修复：认证轮次首次出现 `auth.url` 时自动调用生产 `openProviderAuth`，同一 URL 的轮询只触发一次；用户重新选择认证方式时重置去重标记，因此设备码供应商即使复用固定验证 URL，新一轮仍会自动打开。自动打开失败只提示使用“重新打开授权页面”，保留取消和折叠的手动 callback 兜底。正常文案收敛为“请在浏览器完成授权。”/“正在完成授权…”。断开确认只说明删除 CodeLead 本机凭证，不影响供应商账号或外部凭证。
- 修复引用：工作区，未提交。
- 验证：生产 helper 回归确认同一 OAuth URL 连续轮询只调用一次 `openProviderAuth`，新一轮可再次自动打开；生产供应商 UI 聚焦测试 9/9 通过。生产 main IPC harness 验证 `providers:open` 经过 HTTPS URL 校验后调用 `shell.openExternal`。隔离真实 Electron 使用生产 `web/` 页面，OAuth 状态变化后 mock `openProviderAuth` 仅调用 1 次，页面实际显示“请在浏览器完成授权”“重新打开授权页面”“浏览器未自动返回？手动完成”，手动入口默认折叠；断开弹窗实际只保留一条凭证风险说明和“取消/确认断开”。截图位于忽略目录 `work/bug-0048/` 并已人工查看；窗口 fixture 为避免真实弹外部浏览器使用 mock，未触碰用户凭证。

## BUG-0049

### 任务工具同步校验异常逃出主进程消息监听器

- 发现：2026-10-23，Codex 审查当前相对 `915f48b` 的未提交工作区。优先级：P1。状态：已关闭。
- 影响与复现：manager 调用任务工具时给出格式正确但不存在的任务组 ID，或触发跨项目、跨组、自依赖、循环依赖等 Store 同步校验错误。预期向 worker 返回 `task_result` 的 `ok:false`，由模型处理工具失败；实际异常逃出主进程消息监听器，没有错误回包，可导致应用未捕获异常及本次运行等待到超时。
- 位置：`src/pi-host.ts`，`run()` 的 `task_request` 分支；`src/workbench.ts` 的同步 `onTaskMutation`；`src/store.ts` 的 `mutateTasks()`。
- 原因与建议：`Promise.resolve(request.onTaskMutation(...))` 会先同步执行回调，抛错发生在 Promise 创建前，后面的 `.catch()` 捕获不到。改为 `Promise.resolve().then(() => request.onTaskMutation(...))` 或显式 try/catch，统一处理同步和异步失败。
- 修复引用：工作区，未提交。
- 验证：Codex 使用真实 PiHost、真实临时 SQLite Store 和可控传输，向生产消息监听器投递不存在组 ID 的 `task_request`；在传输外层捕获到「找不到该任务组」，`task_result` 数量为 0。没有故意使用户运行中的 Electron 崩溃。现有 PiHost 回归只覆盖成功回调，Store 负向测试未经过该消息边界。待办：新增同步抛错与异步 reject 的主机协议回归，确认均回传 `ok:false` 且不产生未捕获异常。
- 修复：将 onTaskMutation 放入 Promise 的 then 内调用，统一把同步异常和异步拒绝转换为 task_result 错误；非 UserError 继续返回固定提示，避免泄漏内部诊断。
- 修复验证：2026-10-23，Codex 自行复核。新增生产 PiHost 回归，修复前同步场景失败、修复后同步与异步场景均返回 ok:false、无监听器外逸异常，模型运行能继续收尾；PiHost 聚焦 4/4 通过。全量 57/57、类型检查和构建通过。

## BUG-0050

### 后续对话拿不到已保存任务标识，无法可靠更新已有规划

- 发现：2026-10-23，Codex 审查当前相对 `915f48b` 的未提交工作区。优先级：P2。状态：已关闭。
- 影响与复现：第一轮 manager 通过正式工具创建任务组和任务，文本回复仅说「任务已记录，尚未执行」；第二轮要求修改刚才的任务。预期按已有实体 ID 更新；实际新一轮只有最近 16 条文本消息，没有任务快照或上一轮工具结果，模型无法从现有工具查询已保存任务，更新工具却必须提供 UUID。普通后续对话及重启后的任务调整均受影响；若历史回复偶然包含 ID，则仅可暂时绕过。
- 位置：`src/workbench.ts`，`sendMessage()` 的 history/prompt 构造；`src/pi-agent.ts` 的 `SessionManager.create()` 和 `createTaskTools()`。
- 原因与建议：每轮新建 SDK session，跨轮只带入聊天文本；四个任务工具只有写入能力，没有查询入口。向可信项目上下文加入包含 ID、标题、依赖的当前任务快照，或提供绑定当前项目的任务读取工具；不要依赖模型在面向用户的回复中暴露 UUID。
- 修复引用：工作区，未提交。
- 验证：Codex 通过真实 Workbench、Store、runPi 和 SDK faux provider 连续执行两轮。第一轮真实工具写入 1 组/1 任务；第二轮捕获模型实际上下文，确认组 ID、任务 ID 和任务标题均不存在。未调用真实供应商。现有工具测试均在同一轮内更新，并预先提供 UUID，未覆盖跨轮找回。待办：覆盖下一轮、应用重启后及超过聊天历史窗口后的已有任务读取与更新，同时验证项目隔离。
- 修复：Workbench 每次运行从可信 projectId 读取当前持久任务规划，将包含实体 ID、标题、说明、依赖和状态的 JSON 快照加入本次模型上下文，并明确其为数据，不依赖聊天回复携带 UUID。未增加模型可传入的项目身份。
- 修复验证：2026-10-23，Codex 自行复核。新增真实 Workbench/Store/runPi + SDK faux provider 集成回归，第一轮经工具创建实体，下一轮模型从实际收到的上下文读取 ID 并通过正式工具更新；关闭重开 Store、插入 18 条无关消息后再次成功更新，另一项目 ID 与规划内容均不进入上下文，另一项目数据保持原样。测试修复前失败、修复后通过。没有重新调用真实供应商。

## BUG-0051

### 轮询重建任务卡导致详情自动收起并丢失键盘焦点

- 发现：2026-10-23，Codex 审查并在隔离真实 Electron 复现。优先级：P2。状态：已关闭。
- 影响与复现：存在任务的项目中展开任一任务的「详情」，保持页面可见并等待一次 1400ms 轮询。预期继续阅读说明与依赖、键盘焦点保持；实际详情收起，原节点被移除，焦点从 `SUMMARY` 退回 `BODY`。任务数据完全不变也会发生，无法稳定阅读或继续键盘操作。
- 位置：`web/app.js`，`renderTasks()` 的 `grid.innerHTML`、`render()` 和 `refresh()` 的无条件 render。
- 原因与建议：每次轮询和其他 render 都重建全部任务 DOM，原生 details 的 open 与焦点属于旧节点，未保留。按项目和任务数据签名跳过无变化重绘，并在必要更新时按稳定实体 ID 保留展开/焦点状态，或增量更新节点。
- 修复引用：工作区，未提交。
- 验证：Codex 使用生产 `web/`、隔离桥接示例数据和独立 profile，真实 Electron 1500×960 与 1024×720 均复现：展开时 `open=true`、焦点 `SUMMARY`；等待 1700ms 后 `open=false`、焦点 `BODY`、旧节点 `isConnected=false`，任务组仍为 4 组。两种尺寸的前后完整截图已人工查看，临时材料在 `work/review-2026-10-23/`。未触碰真实凭证或模型。待办：回归覆盖不变轮询、聊天流式刷新、其他任务更新和项目切换时的详情/焦点状态。
- 修复：任务区域按项目及任务数据签名跳过无变化重绘；数据确有变化时按任务 ID 恢复原先展开的 details、详情 summary 焦点与任务区滚动位置。项目切换不继承上一项目展开状态，用户在聊天输入时不抢焦点。
- 修复验证：2026-10-23，Codex 自行复核。新增生产 renderTasks 的受控 DOM 回归，修复前 2 项失败、修复后 2 项通过；反转展开恢复守卫时更新状态回归明确失败，源码副本恢复后与生产文件字节一致。隔离真实 Electron 的 1500×960 和 1024×720 均确认：普通轮询和消息更新保留原节点、展开及 SUMMARY 焦点；任务内容更新后详情仍展开且焦点恢复；在聊天输入时任务更新保留 message 焦点与草稿；项目往返后详情默认收起。两种窗口无横向溢出，抽屉右边界分别为 1486px 与 1010px。六张完整截图已查看，临时材料在 work/fix-review-final-2026-10-23/；不是用户视觉认可。
