# 04: 三档受控命令、macOS Seatbelt 沙箱与设置页命令区块

**What to build:** 为后台 `Task` 提供默认开启、可一键总关停的三档受控命令能力：Tier 1 固定只读白名单免批、Tier 2 解释器/管道/写/联网逐次 `Approval`、Tier 3 提权与越界破坏硬禁止；在 macOS 上通过动态 Seatbelt (`sandbox-exec`) 强制内核级写/读/网围栏，无 OS 沙箱时 fail-closed 并在审批卡高亮告警；不设默认短超时，随 Run 生命周期中止整棵进程组；同时在「命令、技能与 MCP」设置页交付受控命令区块。

**Blocked by:** `03: Folder Grant 写授权、覆写前快照恢复、废纸篓审批与「本地文件与授权」设置页`

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned files**:
  - `src/local/command-contract.ts`（新建：受控命令输入/事件/三档分类 Zod `.strict()` schema）
  - `src/local/seatbelt-profile.ts`（新建：动态 macOS Seatbelt `.sb` profile 生成器、可执行性探针与极薄 `CommandSandboxPort` 注入点）
  - `src/local/command-capability.ts`（新建：`CommandCapability`——三档分类器、最小环境变量白名单、进程组 `detached: true` 管理与 `SIGTERM → SIGKILL`、64 KiB 尾部环形截断与完整日志落 `Artifact`）
  - `src/pi/pi-command.ts`（新建：`run_command` Pi 工具定义，仅注册到 `Task`，`Home` 不可见）
  - `src/pi/pi-session.ts`、`src/core/workbench.ts`、`src/storage/domain.ts`（注册 `CommandCapability` 与可选 `commandAction` 事件字段）
  - `src/electron/{contract,ipc-manifest,ipc-actions,host-app}.ts`（新增 `setCommandsEnabled` / 沙箱状态探针字段纳入 `local:get-state`）
  - `src/renderer/settings/CommandSettingsBlock.tsx`（新建，挂载入 `CommandsSkillsMcpSection.tsx`）
  - 对应单测与 UI 测试（`test/command-capability.test.ts`、`test/seatbelt-sandbox.test.ts`、`test/ui/command-settings.test.tsx`）
- **Untouched areas**: 不触碰动态 `Skill`（归票 `05`）或 `MCP Server`（归票 `06`）；不修改 `LocalFilesSettingsSection.tsx` 或 SQLite schema。

**Canonical contracts (when shared across tickets):**
- `run_command` 工具入参（`.strict()`）：
  - `executable: string`（或当 `shell: true` 时提供 `command: string`，明确区分直调与 shell，绝不在 Tier 1 允许 `shell: true`）
  - `args?: string[]`
  - `cwd?: string`（默认当前 `Task` `Artifact` 目录；指定时须经 `PathBoundaryGuard` 验证位于可读/可写边界内）
  - `allowNetwork?: boolean`（默认 `false`；`true` 强制归入 Tier 2 审批）
  - `writable?: boolean`（默认 `false`；`true` 强制归入 Tier 2 审批）
- 三档分类契约：
  - **Tier 1（免批白名单）**：`shell !== true`、`allowNetwork !== true`、`writable !== true`，可执行名严格属于 `['ls', 'stat', 'file', 'wc', 'head', 'tail', 'cat', 'rg', 'find', 'du', 'shasum', 'md5', 'git']`；`find` 禁止 `-exec`/`-execdir`/`-ok`/`-delete`；`git` 仅限只读子命令 `['status', 'diff', 'log', 'show', 'rev-parse', 'branch']`（`branch` 仅允许只读查询如 `--list`/`-a`/`-v`，禁创建/删除）；所有路径参数经 `PathBoundaryGuard` 验证落在可读边界内且非硬禁路径。
  - **Tier 2（逐次 `Approval`）**：任意其他可执行程序、解释器（`python3`/`node`/`bash`/`zsh`/`sh`）、`shell: true` 管道、或 `writable: true` / `allowNetwork: true`。审批事件 `detailLines` 必须包含完整命令、工作目录、可写目录清单、网络状态；当 OS 沙箱不可用时必填 `sandboxWarning`。
  - **Tier 3（硬禁止 `403`，不触发审批）**：`sudo`/`su`/`doas`/`launchctl`/`security`/`csrutil`/`diskutil`/`shutdown`/`reboot`；针对用户目录或 `Folder Grant` 的 `rm`/`rmdir`（错误信息引导改用 `fs_trash`）；命令或参数触及任何硬禁凭据路径。
- 环境变量白名单：仅透传 `PATH`、`HOME`、`LANG`、`LC_*`、`TMPDIR`（外加 `NO_COLOR=1`），彻底剥离 `OPENAI_*`/`ANTHROPIC_*`/`AWS_*`/`*TOKEN*`/`*SECRET*`/`*KEY*`。
- 输出截断：合并 stdout+stderr 尾部 ≤ `64 KiB`（`65536` 字节）返回给模型；发生截断时完整输出写入 `data/artifacts/<taskId>/command-<id>.log` 并在工具结果返回相对路径。

## Implementation Notes

| Acceptance criterion | Evidence |
| --- | --- |
| `commandsEnabled` 默认开启；关闭时 403、零审批零进程；Home 不注册 `run_command` | `test/command-capability.test.ts`「commandsEnabled=false 在分类、审批与任何子进程之前返回 403」「Workbench：commandsEnabled=false 在 Task 内 403，零审批零进程」「Workbench：Home 会话没有受控命令权限…」；`test/contracts.test.ts`「run_command 是 Task-only 工具…」 |
| Tier 1 白名单免批；`find` 写入/执行参数、非只读 `git`、越界路径、`.env`/凭据全部拦截 | `test/command-capability.test.ts` 四个分类矩阵用例（含 `find -fprint/-fprintf/-fls/-exec`、`git --output/--ext-diff/--textconv/branch -c`、`rg --pre/--files-from`、`cat /dev/*` 与目录路径）；`test/contracts.test.ts` 入参严格用例 |
| Tier 2 必先 `awaitApproval`，卡片含完整命令/cwd/可写目录/网络/无沙箱告警；拒绝零进程 | `test/command-capability.test.ts`「Tier 2 审批卡…拒绝后零进程」「Workbench：Tier 2 审批拒绝后零进程…」 |
| Tier 3 提权/系统安全工具（含 `env`/`xargs`/`bash -c`/`sh -c` 包装器任意位置）、`rm`/`rmdir`、硬禁凭据路径（含 shell 字符串与 python/node `-c`/`-e` 内联 payload 的词法扫描）403 且 0 条 Approval | `test/command-capability.test.ts`「Tier 3 硬禁止…」（wrapper 矩阵、`echo sudo` 保守阻断、`bash -c 'cat ~/.ssh/id_rsa'`、`python3 -c` `$HOME/.aws`、node `data/backups`、`.env`/Keychains、`.env.example` 放行）、「Tier 3 包装器绕过在能力层同样 403…」、「Tier 1 越界路径参数与硬禁凭据直接 403…」 |
| 真实 macOS `sandbox-exec`：产物/授权写放行，越界写、凭据/`.env` 读、回环网络被内核拒绝，`allowNetwork` 放行 | `test/seatbelt-sandbox.test.ts` 四个真实沙箱用例（`sandbox-exec` 实测，非 mock）；策略顺序断言用例 |
| 注入不可用沙箱 fail-closed：Tier 2 仍显式审批并带非空 `sandboxWarning`；sandbox-exec 启动失败绝不退化 | `test/command-capability.test.ts`「Tier 2 审批卡…」；`test/seatbelt-sandbox.test.ts`「报告可用但 sandbox-exec 无法启动时 fail-closed…」 |
| 子进程环境剥离宿主密钥；输出尾部 64 KiB + 完整日志 0o600；Run 取消清理整棵进程组 | `test/command-capability.test.ts`「Tier 1 免批执行；子进程环境剥离…」「输出超过 64 KiB…」「Run 取消立即终止整个进程组…」「Workbench：取消 Run 会终止整棵命令进程组…」 |
| 设置页受控命令区块、总开关即时持久化、Seatbelt 徽标与三档说明 | `test/ui/command-settings.test.tsx`；`test/ui/settings.test.tsx` 更新真实控件断言 |
| IPC `local:set-commands-enabled` 与 `local:get-state` 沙箱状态 | `test/electron-ipc.test.ts`「Stage B command IPC…」；`test/electron-ipc-channels.test.ts`（102 方法/通道） |

Verification: `npm run check`; `npm run build`; `npm run test:ui`（23 files / 348 tests）; `node --test --test-concurrency=1 test/contracts.test.ts test/command-capability.test.ts test/seatbelt-sandbox.test.ts test/electron-ipc.test.ts test/electron-ipc-channels.test.ts test/local-file-capability.test.ts test/local-folder-grant.test.ts`（77 tests）; `node --test --test-concurrency=1 test/workspace.test.ts test/pi-session.test.ts test/mcp-capability.test.ts`（131 tests）; `git diff --check`.

Real sandbox evidence (macOS 27.0.1 arm64, `/usr/bin/sandbox-exec`): artifact/grant/temp writes exit 0; writes to a temp sibling exit≠0 with `Operation not permitted` and no file; `~/.ssh/id_rsa`, `data/backups/`, grant-relative `.aws/credentials`, artifact `.env` reads exit≠0 while `.env.example` exits 0; loopback connect exits 3 (`CLIENT_ERR: EPERM`) by default and 0 (`CONNECTED`) with approved `allowNetwork: true`.

Residual limitations (documented, not silently accepted): Seatbelt is `(allow default)` + write confinement + credential/network deny (a write/credential jail, not a full least-privilege jail), matching the verified profile shape; `.env` and `.*/.ssh|.aws|.gnupg|.kube` denies are basename-based, so scanning a granted tree with `rg --hidden` may surface `Operation not permitted` noise (Tier 1 `rg` has no sandbox, so this only affects Tier 2). Tier 1 runs app-layer validated without Seatbelt by design; its `cat/head/tail` operands are restricted to regular files, and `find`/`rg`/`git` write or external-program flags are demoted to Tier 2.

## Acceptance Criteria

- [ ] `commandsEnabled: false` 时，`run_command` 立即返回 `403 UserError` 且不启动任何子进程、不弹出审批；默认配置下 `commandsEnabled` 为 `true`；`Home` 会话不注册 `run_command`。
- [ ] Tier 1 白名单命令（如 `ls`、`rg`、`wc`、`git status`）在可读边界内免审批直接返回结果；`find -delete`、`find -exec`、`git checkout`、越界路径参数或触及 `.env` 均被正确拦截（降为禁止或拒绝，绝不免批放行）。
- [ ] Tier 2 命令（如 `python3 -c ...`、`node -e ...`、`shell: true` 管道、或 `allowNetwork: true`）必先经 `InterventionCoordinator.awaitApproval`；审批卡展示完整命令、`cwd`、可写目录清单与网络状态；拒绝后返回错误且零进程启动。
- [ ] Tier 3 命令（`sudo`、`launchctl`、`security`、对 `Folder Grant` 执行 `rm`、读取 `~/.ssh/id_rsa`）直接返回 `403 UserError`，且产生 `0` 条 `Approval` 事件。
- [ ] **真实 macOS `sandbox-exec` 对抗测试**（在 macOS 宿主机上对临时目录实测）：
  - 获批的 `python3` / `sh` 脚本写入当前 `Task` `Artifact` 目录成功；
  - 同一脚本尝试向未授权临时目录写文件被 OS 内核拒绝（`EPERM`/`Operation not permitted`）；
  - 同一脚本尝试读取受保护模拟凭据路径或 `data/backups/` 被 OS 内核拒绝；
  - `allowNetwork: false` 时尝试连接本机回环测试端口被 OS 内核拒绝。
- [ ] 通过注入不可用 `CommandSandboxPort` 模拟非 macOS / 缺失 `sandbox-exec` 环境时：Tier 2 绝不静默无沙箱执行，必须携带非空 `sandboxWarning` 交用户确认；宿主子进程环境变量断言不包含预先注入的 `OPENAI_API_KEY` / `TEST_SECRET_TOKEN`。
- [ ] 无默认短超时且 Run 取消/暂停/超时能立即清理整棵子进程树（父 shell + 子 sleep 进程在 `SIGTERM → SIGKILL` 后全部退出，无孤儿进程残留）；输出超过 64 KiB 时模型收到尾部截断结果且 `data/artifacts/<taskId>/` 中生成完整日志文件。
- [ ] `CommandSettingsBlock` 正确渲染受控命令总开关、Seatbelt 沙箱状态徽标（已启用/降级）与三档说明，切换开关即时持久化。
- [ ] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `node --test test/contracts.test.ts test/command-capability.test.ts test/seatbelt-sandbox.test.ts`
