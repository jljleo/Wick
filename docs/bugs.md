# 缺陷台账

更新于 2026-10-31。当前方向为个人 Browser Use 控制台，维护流程见 [缺陷维护规范](bug-management.md)。

## 未关闭条目

| 编号 | 优先级 | 状态 | 问题 |
| --- | --- | --- | --- |
| [BUG-0011](#bug-0011) | P3 | 待确认 | 供应商目录 UI 回归偶发丢失悬停提示状态 |
| [BUG-0015](#bug-0015) | P3 | 待确认 | IME 模型搜索回归中普通 Enter 偶发未保存 |

## 已关闭条目

| 编号 | 优先级 | 状态 | 问题 |
| --- | --- | --- | --- |
| [BUG-0001](#bug-0001) | P1 | 已关闭 | CLI 提前关闭 stdin 时，未处理的 EPIPE 导致 Node 宿主退出 |
| [BUG-0002](#bug-0002) | P2 | 已关闭 | 准备阶段的取消丢失，已取消的代码仍可执行 |
| [BUG-0003](#bug-0003) | P2 | 已关闭 | 工作目录经过符号链接时，关闭定位到错误的 daemon |
| [BUG-0004](#bug-0004) | P2 | 已关闭 | 单次超时不包含 Chromium 启动阶段 |
| [BUG-0005](#bug-0005) | P2 | 已关闭 | 工作目录含空格时，截图文件未进入返回结果 |
| [BUG-0006](#bug-0006) | P2 | 已关闭 | 多 session 关闭仍在浏览器资源清理完成前强杀 Agent |
| [BUG-0007](#bug-0007) | P2 | 已关闭 | 重复关闭绕过尚未完成的浏览器清理 |
| [BUG-0008](#bug-0008) | P2 | 已关闭 | 浏览器任务运行时会自动同步依赖和修改锁文件 |
| [BUG-0009](#bug-0009) | P2 | 已关闭 | Chromium 缺失时底层库自动调用安装器 |
| [BUG-0010](#bug-0010) | P2 | 已关闭 | CLI 必需模块缺失被归为用户代码执行失败 |
| [BUG-0012](#bug-0012) | P2 | 已关闭 | 恢复同一任务 session 后无法修订原方案 |
| [BUG-0013](#bug-0013) | P2 | 已关闭 | 单执行约束变更后旧协作回归仍要求并行，完整测试失败 |
| [BUG-0014](#bug-0014) | P2 | 已关闭 | 工作区概览为最新状态反复读取每项任务的百轮历史 |
| [BUG-0016](#bug-0016) | P2 | 已关闭 | 人工响应可在另一任务执行中恢复任务，绕过单执行限制 |
| [BUG-0017](#bug-0017) | P2 | 已关闭 | 超过 500 条事件后人工待办丢失或显示陈旧状态 |
| [BUG-0018](#bug-0018) | P2 | 已关闭 | 应用恢复丢失尚未处理的人工请求和方案等待状态 |
| [BUG-0019](#bug-0019) | P2 | 已关闭 | 后续执行覆盖同名文件后历史截图显示新画面 |

## BUG-0001

### CLI 提前关闭 stdin 时，未处理的 EPIPE 导致 Node 宿主退出

- 发现：2026-10-29，独立代码审查与合成复核。
- 原因与修复：stdin 与 ChildProcess 是不同事件源。现写入前监听 stdin 错误，提前关闭按 `failed` 结算并保留诊断，不再产生未捕获 EPIPE。
- 修复引用：`9d150a5`。
- 验证：新增独立 Node 子进程回归，旧行为以退出码 1 和未处理 EPIPE 失败；修复后宿主正常退出并返回明确结果。完整测试 333/333、类型检查与构建通过。

## BUG-0002

### 准备阶段的取消丢失，已取消的代码仍可执行

- 发现：2026-10-29，独立代码审查与合成复核。
- 原因与修复：异步准备后、启动子进程前重新检查统一取消信号；目录与 launcher 阶段共享同一取消和截止控制。
- 修复引用：`9d150a5`。
- 验证：立即取消的合成截图用例在修复前实际写出文件，修复后返回 `cancelled` 且文件不存在。新增“执行 A 时取消 B，A 不受影响”的身份门禁回归；完整测试通过。

## BUG-0003

### 工作目录经过符号链接时，关闭定位到错误的 daemon

- 发现：2026-10-29，真实 macOS 本地执行复核。
- 原因与修复：执行规范化工作目录，关闭却使用原始路径，导致 runtime 哈希不同。现保存并复用规范化工作目录定位 daemon。
- 修复引用：`9d150a5`。
- 验证：符号链接工作目录的真实 Browser Use 回归在旧行为下确认 close 后 daemon 仍存活，兜底清理后恢复；修复后 close 本身使 PID 退出。未连接真实 Chrome、账号或外部网页。

## BUG-0004

### 单次超时不包含 Chromium 启动阶段

- 发现：2026-10-29，独立代码审查与合成复核。
- 原因与修复：目录准备、launcher 和 CLI 执行共用请求截止时间与取消信号，期限到达时停止当前阶段。
- 修复引用：`9d150a5`。
- 验证：1500ms 慢 launcher 配合 1000ms 请求期限，修复前约 1500ms 后仍 completed，修复后约 1000ms 返回 `timed_out`，CLI 未执行。完整测试通过。

## BUG-0005

### 工作目录含空格时，截图文件未进入返回结果

- 发现：2026-10-29，独立代码审查与合成复核。
- 原因与修复：截图路径提取从排除空白的正则改为按 CLI 行格式读取完整路径，保留 realpath、文件类型和工作区边界检查。
- 修复引用：`9d150a5`。
- 验证：含空格目录的合成截图回归修复前返回空数组，修复后返回 `shot.png`；工作区外路径拒绝测试继续通过。

2026-10-30 复核：本轮审查重新运行上述五个问题对应的受控回归和符号链接目录真实本地集成，全量 338/338、类型检查、构建通过。未发现原触发条件复发；以下关闭问题具有不同根因，不作为 BUG-0003 的重复记录。

## BUG-0006

### 驻留宿主在浏览器资源清理完成前强杀 Agent

- 发现：2026-10-30，`7a4e34d..9a91b1d` 的 code-review-and-quality 独立审查，主 Agent 合成复核。
- 优先级：P2。状态：已关闭；2026-10-30 曾因多 session 边界重开。
- 影响：退出包含多个 browser session 的驻留 Agent；daemon 与逐 session launcher 的清理总耗时超过 15 秒时，仍可能遗留独立进程。首次发现的单 launcher 1500ms 条件已修复。
- 复现：通过实际 `residentProcess` 驱动 `openPiSession`、`createBrowserWorker` 和本地执行器；使用受控 Pi、合成 CLI，以及收到 SIGTERM 后 2500ms 退出的合成 launcher。单独 worker 允许等待 launcher 3000ms，但 `resident.close()` 在约 1516ms 强杀宿主并返回，此时 launcher 仍存活。预期确认浏览器资源清理完成后再确认 Agent 关闭。
- 位置：`src/pi-session.ts`，`close` 第 197–201 行；关联 `src/resident-process.ts` 第 73–81 行、`src/worker-local.ts` 第 55–65 行。
- 原因与修复：worker 关闭链允许 daemon 10 秒及每个 launcher 3 秒，但 launcher 原先按 session 串行清理，总上界为 `10s + N×3s`。现并行回收全部已记录 launcher，使总上界固定为 13 秒，处于驻留宿主 15 秒强杀期限内；保留各 launcher 的 SIGTERM/SIGKILL 兜底。
- 修复引用：工作区，未提交。
- 验证：2026-10-30，修复者复核。新增驻留通道慢清理回归，修复前约 1507ms 强杀且清理未完成，修复后约 2512ms 等待清理完成且未强杀。完整测试 341/341、类型检查、构建与差异检查通过；真实本地 Browser Use 集成通过。未覆盖 Windows 和发布包。
- 独立复核：2026-10-30，两个审查 Agent 分别通过实际 resident/session/worker 链复现多 session；主 Agent 确认两个 launcher 串行关闭会触发 15 秒强杀。
- 修复复核：2026-10-30，修复者新增两个 session、各 1200ms 慢 launcher 回归，修复前串行关闭约 2439ms 并失败，修复后并行关闭约 1200–1330ms，通过。完整测试 344/344、类型检查、构建与差异检查通过，真实本地 Browser Use 集成通过。未覆盖 Windows 和发布包。
- 修复后独立复核：2026-10-30，主 Agent 重跑原两个 session 长复现，约 12860ms 正常关闭，`killed: false`、关闭后无存活 launcher。两个技能审阅均通过；临时副本撤销并行回收时新增回归以 2439ms 失败，恢复后通过。全量 344/344、两项真实 Chromium 合成集成、类型检查、构建与差异检查通过，保持关闭。

## BUG-0007

### 重复关闭绕过尚未完成的浏览器清理

- 发现：2026-10-30，ponytail-review 独立审查，主 Agent 合成复核。
- 优先级：P2。状态：已关闭。
- 影响：手动退出 Agent 与应用退出并发，或同一驻留进程先后收到两次 `agent_close`；即使浏览器正常清理耗时低于宿主强杀期限，也会提前退出。
- 复现：实际 `openPiSession`、worker 和本地执行器使用收到 SIGTERM 后 800ms 退出的合成 launcher，将该实际 session 注入 `residentWorker`，连续发送两次 `agent_close`。第 1ms 已调用 exit 且 launcher 仍存活，首次清理约第 828ms 才完成。预期重复关闭都等待同一次清理，且只在完成后退出。
- 位置：`src/pi-session.ts`，`close` 第 197–201 行；关联 `src/resident-worker.ts` 的 `close` 与 `agent_close` 分支，以及 `src/workbench.ts` 的 `exitAgent` / `shutdown`。
- 原因与修复：`closed` 同时表示关闭已开始和关闭已完成，重复调用直接返回。现由 `openPiSession.close` 保存并复用同一个关闭 Promise；`closed` 只负责拒绝新运行，所有关闭调用都等待首次浏览器资源回收。
- 修复引用：工作区，未提交。
- 验证：2026-10-30，修复者复核。新增重复关闭回归，修复前第二次调用返回时清理尚未完成，修复后两次调用均等待同一次清理且 executor 仅关闭一次。完整测试 341/341、类型检查、构建与差异检查通过。未另测真实应用退出并发或 Windows。
- 独立复核：2026-10-30，主 Agent 重跑原 resident/session/worker 合成复现：两次关闭均在约 827ms 清理完成后触发退出，未提前返回，launcher 均已退出。审查 Agent 在临时副本恢复重复关闭立即返回的旧行为，新回归按预期失败；副本已恢复。

## BUG-0008

### 浏览器任务运行时会自动同步依赖和修改锁文件

- 发现：2026-10-30，code-review-and-quality 独立审查，主 Agent 离线合成复核。
- 优先级：P2。状态：已关闭。
- 影响：新生产 `browser_exec` 在 Python 环境缺失或依赖与锁不一致时，会交由普通 `uv run` 自动同步，而非只诊断环境不可用。违反 `docs/worker-runtime-spec.md` browser-worker 第 8 条的显式安装边界。
- 复现：构造仅含固定字符串模块的本地 wheel 和无 `.venv`、无 `uv.lock` 的临时项目，执行与生产相同结构的 `uv run --project ... python ...`，额外加 `--offline --no-python-downloads` 与独立 cache。运行前两者均不存在；运行输出 `Installed 1 package`，运行后 `.venv` 和 `uv.lock` 均出现，模块成功导入。预期任务执行只使用已安装环境，缺依赖返回可操作诊断，不自动安装或改锁。
- 位置：`src/pi-session.ts` 第 112–117 行，生产 CLI 和 launcher 命令。
- 原因与修复：普通 `uv run` 默认创建和更新项目环境；即使禁用同步，缺失环境时仍会创建空 `.venv`。生产执行现直接使用项目 `.venv` 中已显式安装的 Browser Use CLI 和 Python，不再经过 `uv run`；缺失可执行文件返回 `unavailable`，安装仍只通过 README 的显式步骤进行。
- 修复引用：工作区，未提交。
- 验证：2026-10-30，修复者复核。新增缺失环境生产入口回归，修复前返回 `unavailable` 但创建 `.venv` 和 `uv.lock`，修复后仍返回 `unavailable` 且两者均不存在。完整测试 341/341、类型检查、构建与差异检查通过；真实本地 Browser Use 集成确认固定环境可直接执行。组合命令已不再直接调用 `uv`。未单独构造锁漂移或 Windows 场景。
- 独立复核：2026-10-30，主 Agent 重跑完整 341/341 与真实合成浏览器集成，原 uv 自动同步触发不再出现，保持关闭。另发现的底层 Chromium 安装分支见 BUG-0009，CLI 部分缺包分类见 BUG-0010；两者不是本次移除 uv 引入的回归，不与本条混淆。

## BUG-0009

### Chromium 缺失时底层库自动调用安装器

- 发现：2026-10-30，ponytail-review 独立审查，主 Agent 拦截复核；属于本轮沿启动链发现的既有依赖行为。
- 优先级：P2。状态：已关闭。
- 影响：固定 Python/Browser Use 已安装，但机器上没有可用 Chromium/Chrome 时，执行任务仍会尝试下载安装浏览器，违反 worker 规格的显式安装边界。
- 复现：对实际锁定的 Browser Use 库使用独立临时 Profile，模拟找不到浏览器，在子进程创建入口记录命令并立即阻止执行。实际捕获 `uvx playwright install chromium`，而不是直接报告缺失浏览器。无安装器、浏览器子进程或下载实际启动。
- 位置：`workers/browser/launcher.py`，`main` 的 `Browser(...)` / `browser.start()`；`src/pi-session.ts` 第 119 行；锁定库 `LocalBrowserWatchdog._launch_browser` 的安装回退分支。
- 原因与修复：`Browser.start()` 内部另有 Chromium 安装回退。现使用锁定 Browser Use 0.13.14 的已安装浏览器查找逻辑做预检，并将验证后的 `executable_path` 显式传给 `Browser`；缺失时直接报错并给出 `browser-use install` 显式安装步骤，不再进入安装回退。
- 修复引用：工作区，未提交。
- 验证：2026-10-30，修复者以真实固定 Python、生产 launcher 和禁止构造的伪 Browser 覆盖缺失分支；修复前进入 Browser 构造，修复后返回 `unavailable` 且未构造 Browser，因此不会调用安装器。完整测试 344/344、类型检查、构建与差异检查通过；真实 Chromium 合成页面集成确认显式路径可启动。未实际运行安装器，未覆盖 Windows 和发布包。
- 独立复核：2026-10-30，两个审查 Agent 分别运行生产 launcher 缺浏览器回归，通过；另确认预检得到的路径被原样传为 `executable_path`，锁定库因此绕过安装回退。主 Agent 全量与真实 Chromium 集成通过，保持关闭；未执行安装器。

## BUG-0010

### CLI 必需模块缺失被归为用户代码执行失败

- 发现：2026-10-30，两个审查 Agent 独立复现，主 Agent 合成复核；属于既有依赖前检与结果分类边界，不是 BUG-0008 的自动同步复发。
- 优先级：P2。状态：已关闭。
- 影响：固定 CLI/Python 文件存在，但 CLI 专属运行依赖不完整时，Pi 和运行事件把环境故障归为代码错误。
- 复现：使用实际锁定的 Browser Use CLI 与实际 launcher，在临时项目中用合成 Browser 类避免启动 Chromium，并使 CLI 必需的 `browser_harness` 不可导入。经实际 `openPiSession → browser_exec` 返回 `failed / exitCode=1 / message=null`，stderr 指出缺模块，用户代码未执行，结束事件也为 `failed`。预期为带诊断的 `unavailable`。
- 位置：`src/pi-session.ts` 第 113–119 行的固定环境启动；`src/worker-local.ts` 第 101 行的非零退出分类。
- 原因与修复：原流程未在用户代码运行前检查 CLI 必需模块。现 launcher 在构造 Browser 前用固定解释器导入 `browser_harness`；缺失时启动阶段失败，由现有 worker 边界归为 `unavailable`，不执行 CLI 或用户代码，也不依赖 stderr 文本猜分类。
- 修复引用：工作区，未提交。
- 验证：2026-10-30，修复者用真实固定 Python、生产 launcher 和导入拦截器模拟缺包；修复前进入 Browser 构造，修复后结果为带 `browser_harness` 诊断的 `unavailable`，伪 Browser 和用户代码均未执行。完整测试 344/344、类型检查、构建与差异检查通过；真实 Browser Use 集成通过。未覆盖 Windows 和发布包。
- 独立复核：2026-10-30，两个审查 Agent 的缺模块回归通过；主 Agent 重跑原 Pi 入口损坏环境复现，工具结果与结束事件均为 `unavailable`，message 指出缺少 `browser_harness`，用户代码未执行。全量 344/344 通过，保持关闭。

## BUG-0011

### 供应商目录 UI 回归偶发丢失悬停提示状态

- 发现：2026-10-30，人工验收演示交付时的完整回归。
- 优先级：P3。状态：待确认。
- 影响：`test/provider-refresh-ui.test.js` 的 Electron 悬停提示回归结果不稳定；真实用户界面是否受影响尚未确认。
- 观察与复现：在 `bb2ba0d` 加入浏览器人工验收脚本后执行 `npm test`，345 项中 344 通过，供应商目录用例失败。fixture 等待提示打开后，下一次读取的 `hover.hoverTooltip` 为 false，预期 true。完整测试同时运行隔离浏览器集成；当时另有一份本地交互演示在等待用户推进。单独运行 `node --test test/provider-refresh-ui.test.js` 则通过，尚无稳定复现步骤。
- 位置：`test/fixtures/provider-refresh-ui.mjs` 第 94–98 行、`test/provider-refresh-ui.test.js` 第 26 行。
- 原因与修复：待定位。本次未改动 `web/` 或既有 UI fixture，不能据此确认是产品缺陷或演示引入的回归。
- 修复引用：无。
- 验证：主 Agent 保留失败断言与运行条件；隔离复核 1/1 通过。新增浏览器演示回归在该次全量中通过。待办：对比并行及独立运行时提示的关闭事件，区分测试事件时序与真实交互问题；不降低断言或跳过测试。


- 2026-10-31 Task 5–8 复核：正常本机全量回归 354/355，provider-refresh-ui fixture 第 98 行再次出现 false !== true，与本条既有悬停提示断言一致；保留待确认状态，本轮没有修改 web 或该 fixture。

## BUG-0012

### 恢复同一任务 session 后无法修订原方案

- 发现：2026-10-31，ponytail-review 代码审查及实际 SDK session 合成复核。
- 优先级：P2。状态：已关闭。
- 影响：当前未提交的动态方案工具；手动退出、空闲回收或应用重启后继续同一任务。
- 复现：受控 Pi 调用 submit_plan(initial)，宿主返回接受；关闭 session，再用原 sessionFile 打开并调用 submit_plan(minor)。预期沿用 PlanId 并进入 revision 2；实际工具报“请先提交 initial 方案，再提交修订”，请求未到达宿主。再次 initial 会生成新身份，不能延续原方案。
- 位置：`src/task-interaction.ts`，`createTaskInteractionTools` 的 planId/revision 闭包；`src/pi-session.ts` 每次打开重新创建工具。
- 原因与修复：状态仅存在内存，恢复 SDK 对话不会恢复方案状态。现从同一 SDK session 最近的 `submit_plan` 工具结果恢复 PlanId 和 revision，再创建任务交互工具；无合法结果时保持未规划状态。
- 修复引用：工作区，未提交。
- 验证：2026-10-31，修复者以实际 `openPiSession`、`fauxProvider` 和原 sessionFile 复核。新增 BUG-0012 回归在修复前第二次 minor 不到达宿主，修复后沿用 PlanId 并进入 revision 2。完整测试 350/350、类型检查、构建与 `git diff --check` 通过；未做独立复核。宿主人工响应仍属 Task 5 范围。

- 独立复核：2026-10-31，原审查 Agent 复核修复者工作区。实际 session 重开回归通过，minor 沿用 PlanId 进入 revision 2；相关聚焦回归共 21/21 通过。 类型检查、构建、差异检查通过。完整回归 348/350，唯一失败场景为既有 IME 回归及其父用例，隔离重跑 155/155 通过，另记 BUG-0015；不影响本条原触发条件的关闭证据。

## BUG-0013

### 单执行约束变更后旧协作回归仍要求并行，完整测试失败

- 发现：2026-10-31，ponytail-review 完整回归。
- 优先级：P2。状态：已关闭。
- 影响：当前未提交的单执行任务变更，项目 `npm test` 验证入口。
- 复现：运行 `node --test test/task-context.test.ts`，5 项中 3 项失败；第 8、41、53 行用例仍要求创建同行、跨 Agent 执行或并行。新门禁返回“已有另一项任务正在执行”，不再产生用例期望的同行 turn。预期测试与已批准的单执行、无产品同行协作范围一致。
- 位置：`src/workbench.ts` 的 createAgent/sendMessage 门禁；`test/task-context.test.ts`。
- 原因与修复：调整了 workbench 聚焦测试，但遗漏旧协作回归。现将成功同行用例改为拒绝 create/request 与不产生额外 turn 的契约，保留项目隔离、调用上限和关闭检查；宿主旧 create/request 回调也明确拒绝，避免绕过限制。
- 修复引用：工作区，未提交。
- 验证：2026-10-31，修复者运行 `node --test test/task-context.test.ts`，5/5 通过；完整测试 350/350、类型检查、构建与 `git diff --check` 通过。未恢复并行或跳过测试，未做独立复核。

- 独立复核：2026-10-31，原审查 Agent 复核修复者工作区。task-context 5/5 通过，宿主 create/request 明确拒绝，不产生额外任务或 turn。 类型检查、构建、差异检查通过。完整回归 348/350，唯一失败场景为既有 IME 回归及其父用例，隔离重跑 155/155 通过，另记 BUG-0015；不影响本条原触发条件的关闭证据。

## BUG-0014

### 工作区概览为最新状态反复读取每项任务的百轮历史

- 发现：2026-10-31，ponytail-review 代码审查及隔离 SQLite 数据复核。
- 优先级：P2。状态：已关闭。
- 影响：当前未提交的 Workbench.inspect；前端每 1400ms 读取概览，在任务历史积累后重复阻塞 Electron 主进程。
- 复现：20 项任务各 100 轮、每次回复 10000 字符，调用 inspect。最新状态只需每任务 1 条 turn，实际 runs(...)[0] 先读取、JSON 解析并校验全部最多 100 条。实测一次 inspect 解析约 23.2 MB JSON，耗时约 39ms；同一历史每次轮询重复处理，任务数量和回复长度增加后成本线性增长。
- 位置：`src/workbench.ts` 的 inspect/tasks 映射；`src/agent-store.ts` 的 runs；`web/app.js` 的 1400ms refresh。
- 原因与修复：复用历史列表接口读取单条最新记录。现新增 `latestRun`，SQLite `ORDER BY rowid DESC LIMIT 1` 只读取并解析最新一条；完整百轮历史仍仅在详情需要时读取。
- 修复引用：工作区，未提交。
- 验证：2026-10-31，修复者用 Store 回归验证最新结果与无历史 null，并以工作区 500 条消息/最新 turn 回归确认概览行为。完整测试 350/350、类型检查、构建与 `git diff --check` 通过。未重新进行真实 Electron 长历史性能测量，未做独立复核。

- 独立复核：2026-10-31，原审查 Agent 复核修复者工作区。相同 20 任务×100 轮×10000 字符数据集，概览解析量由约 23.2 MB 降至 2.8 MB，单次约 14.8ms；latestRun 查询确认 LIMIT 1。 类型检查、构建、差异检查通过。完整回归 348/350，唯一失败场景为既有 IME 回归及其父用例，隔离重跑 155/155 通过，另记 BUG-0015；不影响本条原触发条件的关闭证据。


## BUG-0015

### IME 模型搜索回归中普通 Enter 偶发未保存

- 发现：2026-10-31，BUG-0012–0014 修复独立复核时完整回归。
- 优先级：P3。状态：待确认。
- 影响：`test/dropdown-runtime.test.js` 的 BUG-0031 回归；真实交互是否受影响尚未确认。本轮没有修改 web 或该 fixture。
- 观察：正常本机环境 `npm test` 为 348/350。1500×960、isComposing=false/keyCode=229 组合事件后普通 Enter 保存用例期望 calls=1/model=two/expanded=false，实际为 calls=0/model=one/expanded=true；该子用例及父用例均计失败。单独重跑整个 dropdown-runtime 文件 155/155 通过，没有稳定复现步骤。
- 位置：`test/fixtures/dropdown-runtime.mjs` 第 164–174 行；`test/dropdown-runtime.test.js` 第 42 行。
- 原因与修复：待定位。不能据此认定此次方案、单执行或概览修复引入产品回归；与 BUG-0011 的悬停场景不同，分别登记。
- 修复引用：无。
- 验证：原审查 Agent 保留原断言，完整失败、隔离通过。待办：核对并行负载下组合事件后的菜单过滤与普通 Enter 时序，并验证真实交互；不得通过删除或跳过断言掩盖问题。


## BUG-0016

### 人工响应可在另一任务执行中恢复任务，绕过单执行限制

- 发现：2026-10-31，Task 5–8 ponytail-review。
- 优先级：P2。状态：已关闭。
- 影响：当前未提交 Task 5–6 的 respondToPlan/respondToRequest；全应用单实际执行限制。
- 复现：A 请求人工输入并等待，启动 B 且保持执行，再回答 A。旧行为会让 A 的 onPeerAction 立即返回，使 A 与 B 同时运行；方案确认同样可绕过门禁。
- 位置：`src/workbench.ts` 的 respondToPlan/respondToRequest 与 `test/group-workspace.test.ts`。
- 原因与修复：响应入口原先在没有检查实际执行名额时直接写响应事件并 resolve。现两个入口都在记录或消费响应前检查 #hasExecuting；冲突返回 409，原请求/方案继续保持待处理，B 停止后才允许响应。
- 修复引用：工作区，未提交。
- 验证：新增 A 等待/B 执行回归，同时覆盖人工回答与方案确认；忙碌时均返回 409 且待办仍在，释放 B 后可继续。聚焦工作区与 worker 回归 28/28、完整测试 360/360 通过。修复者复核，未另做独立复核。
- 独立复核：2026-10-31，原审查 Agent 复核工作区。检查两个响应入口均在记录和消费前执行全局执行槽检查；人工回答和方案确认冲突回归通过。 正常本机完整测试 360/360、类型检查、构建及差异检查通过，维持关闭。BUG-0011 本次未复现，不据此关闭；人工产品验收仍未进行。


## BUG-0017

### 超过 500 条事件后人工待办丢失或显示陈旧状态

- 发现：2026-10-31，Task 5–8 ponytail-review。
- 优先级：P2。状态：已关闭。
- 影响：当前未提交 Task 5 的工作区 pendingPlan/pendingRequest，普通单用户长期任务历史即可触发。
- 复现：先写入 500 条历史事件，再产生新的人工请求，旧实现的 inspect 只重放 events(id, 0) 的首 500 条，可能漏掉新待办或保留已处理的旧待办。
- 位置：`src/agent-store.ts` 的 pending、`src/workbench.ts` 的 inspect/#pending 与 `test/group-workspace.test.ts`。
- 原因与修复：有界事件增量接口被误用为完整状态源。现新增独立持久化 pending 查询，只折叠 plan/interaction 事件的最新状态；概览和重复登记检查不再依赖首 500 条普通事件。
- 修复引用：工作区，未提交。
- 验证：回归跨越 500 条边界，同时放置旧 requested、其后的 answered、再后的当前 requested/plan，概览只返回当前待办。聚焦回归 28/28、完整测试 360/360 通过。修复者复核，未另做独立复核。
- 独立复核：2026-10-31，原审查 Agent 复核工作区。确认概览使用独立持久化状态查询；跨 500 条边界且含旧 answered 状态的回归通过。 正常本机完整测试 360/360、类型检查、构建及差异检查通过，维持关闭。BUG-0011 本次未复现，不据此关闭；人工产品验收仍未进行。


## BUG-0018

### 应用恢复丢失尚未处理的人工请求和方案等待状态

- 发现：2026-10-31，Task 5–8 ponytail-review。
- 优先级：P2。状态：已关闭。
- 影响：当前未提交 Task 5 的应用恢复；违反 group-workspace 规格“应用恢复后未完成请求或未确认方案保持待处理”。
- 复现：持久化 running turn 与 requested/proposed 事件，使用新 Workbench recover。旧实现把 turn 标为 interrupted 后隐藏待办，且 #waiting 已丢失，响应入口无法找到请求或方案。
- 位置：`src/agent-store.ts` 的 pending、`src/workbench.ts` 的 inspect/respondToPlan/respondToRequest/recover 与 `test/group-workspace.test.ts`。
- 原因与修复：待办可见性和响应能力原先依赖内存 #waiting 与 running turn。现从持久化事件恢复当前待办，interrupted turn 仍可展示；用户显式响应后在同一 Agent 上创建新的恢复 turn，并把原请求/方案及回答带入保存的 session。恢复不会自动回答或自动执行。持久化恢复 turn 若同步无法建立，先不结算响应，待办继续保留。
- 修复引用：工作区，未提交。
- 验证：新 Workbench/recover 回归同时覆盖请求和方案；另新增“恢复 turn 启动失败不消费请求”的 RED→GREEN 回归。聚焦回归 28/28、完整测试 360/360 通过。未以真实应用崩溃、真实模型或真实账号代替确定性复核；修复者复核，未另做独立复核。
- 独立复核：2026-10-31，原审查 Agent 复核工作区。新 Workbench/recover 的请求、方案显式恢复及同步启动失败不消费待办回归通过；未验证真实应用进程崩溃后的人工操作。 正常本机完整测试 360/360、类型检查、构建及差异检查通过，维持关闭。BUG-0011 本次未复现，不据此关闭；人工产品验收仍未进行。


## BUG-0019

### 后续执行覆盖同名文件后历史截图显示新画面

- 发现：2026-10-31，Task 5–8 ponytail-review。
- 优先级：P2。状态：已关闭。
- 影响：当前未提交 Task 7–8 的事件截图读取和历史证据；同任务后续执行复用常见截图文件名。
- 复现：连续两次执行都写同一个 shot.png，旧实现的两个事件都引用该可变文件名，因此 E2 覆盖后 E1 也显示 E2 的内容。
- 位置：`src/worker-local.ts` 的 screenshots、Browser finished 事件链及 worker/真实 Browser Use 验收回归。
- 原因与修复：执行结果原先直接登记工作区可变文件名。现 worker 在返回 BrowserExecutionResult 前，把每张截图复制到 `evidence/<ExecutionId>/...`，finished 事件只登记执行唯一副本；后续同名文件覆盖不再改变历史证据。
- 修复引用：工作区，未提交。
- 验证：新增两次执行写同名 shot.png、内容分别为 first/second 的回归，确认两个 evidence 路径不同且第一次内容保持不变；真实 Browser Use Pi 集成与人工验收自动演示同步验证新引用。聚焦回归 28/28、完整测试 360/360 通过。修复者复核，未另做独立复核。
- 独立复核：2026-10-31，原审查 Agent 复核工作区。确认结果返回及 finished 事件前复制到 ExecutionId 唯一路径；同名覆盖回归、真实 Browser Use Pi 集成及验收自动演示通过。 正常本机完整测试 360/360、类型检查、构建及差异检查通过，维持关闭。BUG-0011 本次未复现，不据此关闭；人工产品验收仍未进行。
