# 缺陷台账

更新于 2026-10-30。当前方向为个人 Browser Use 控制台，维护流程见 [缺陷维护规范](bug-management.md)。

## 未关闭条目

当前无。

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
