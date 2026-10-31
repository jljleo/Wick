# GoalLead 验证范围

更新于 2026-10-31。本文只记录个人 Browser Use 方向的实际检查，不把基础设施验证表述为完整产品已经完成。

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

## 当前边界与未覆盖

2026-10-31，原审查者对 BUG-0026–0027 修复独立复核：核对生产代码及新增断言，重新运行两档 Task 9 Electron 11/11，并查看等待文字和取消授权后待办截图；取消授权及响应失败分支均保留草稿和提交按钮焦点。类型检查、构建和差异检查通过。与 Browser Use 验收一起聚焦重跑 12/12，随后完整重跑 371/371。此前修复者的 370/371 与隔离失败记录仍保留，清理断言的间歇失败登记为 BUG-0028 待确认，未认定原因、未弱化断言或修改产品逻辑。本轮未提交；自动检查与 Agent 复核不代表用户人工验收。

- 群聊与基础人工待办已接入；完整卡片详情、截图查看和实时预览未完成，产品界面人工验收仍待进行。
- 未调用真实模型、真实供应商、真实账号或外部任务网站。
- 本地完整 Python 拥有当前 OS 用户权限，不是沙箱；文件和网络访问未被系统级隔离。
- 未验证 Windows 进程行为、并行 worker、应用重启恢复或远程 worker。
- Docker 已推迟到后续版本，当前没有适配、镜像或容器验收。
- Browser Use 安装阶段需要官方依赖和 Chromium 下载；这与任务执行只访问合成页面的范围分别记录。
