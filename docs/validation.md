# GoalLead 验证范围

更新于 2026-10-29。本文只记录个人 Browser Use 方向的实际检查，不把基础设施验证表述为完整产品已经完成。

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

## 当前边界与未覆盖

- 群聊 IM、任务卡片和截图查看尚未接入，未进行新产品界面验收。
- 未调用真实模型、真实供应商、真实账号或外部任务网站。
- 本地完整 Python 拥有当前 OS 用户权限，不是沙箱；文件和网络访问未被系统级隔离。
- 未验证 Windows 进程行为、并行 worker、应用重启恢复或远程 worker。
- Docker 已推迟到后续版本，当前没有适配、镜像或容器验收。
- Browser Use 安装阶段需要官方依赖和 Chromium 下载；这与任务执行只访问合成页面的范围分别记录。
