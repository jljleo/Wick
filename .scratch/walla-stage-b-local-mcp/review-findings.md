# Stage B 双轴审阅与修复记录

固定点：`64484f0`（阶段 B 开工前的 `main`）。审阅目标：`stage-b/local-mcp` 上 Ticket 01–07 的完整改动。修复提交：`49c70a8`、`583ce43`、`4408d81`；最终集成 `d561d83`。

## Standards 轴（Important 全部修复）

| ID | 问题 | 修复 | 证据 |
| --- | --- | --- | --- |
| S-1 | Tier 1 `git` 可被仓库配置（`diff.*.textconv`、`diff.external`、`core.fsmonitor`、pager）或 `-c/--config` 触发未审批的程序执行 | 强制安全 argv/env（`--no-pager`、`-c core.fsmonitor=false`、`--no-ext-diff --no-textconv`、`GIT_CONFIG_GLOBAL/SYSTEM=/dev/null`、`GIT_OPTIONAL_LOCKS=0`），危险全局参数降级 Tier 2 | `test/command-capability.test.ts`：`Tier 1 git 真实仓库：diff/log/status 不执行 textconv、external diff 与 fsmonitor`、`Tier 1 git 分隔值全局参数（-C/--namespace/--git-dir/--work-tree）必须审批且批准前不改文件` |
| S-2 | Seatbelt 凭据拒绝列表与 `PathBoundaryGuard` 漂移，漏掉 `data/bridge.json` 与 `data/.delete-quarantine` | Seatbelt 策略补齐两条；保持最后命中规则顺序 | `test/seatbelt-sandbox.test.ts`：`Seatbelt 真实沙箱：data/bridge.json 与删除隔离区对获批 sh 脚本不可读，普通产物仍可读` |
| S-3 | MCP 编辑时清空密钥输入框仍保留旧密钥，用户误以为已删除 | 编辑态显式「清空已保存的密钥」，提交 `env/headers: {}`；清空后重新输入可提交替换值 | `test/ui/mcp-settings.test.tsx`：`编辑时可显式清空已保存的密钥，未勾选且留空则保持原密钥` |
| S-4 | `resolveTaskBoundaries` 把任意 Home/工作台暂存 Context 纳入命令可读边界 | `#taskContexts` 仅在 Task `prepareRunAttachments` 时绑定，随任务授权清理；命令边界只用绑定项 | `test/local-file-capability.test.ts`：`未发送的暂存 Context 不会泄入任意任务的命令边界，绑定后才可读`；`test/command-capability.test.ts`：`受控命令只读取已绑定到本任务的 Context：未发送的暂存文件不可见` |

## Spec 轴（Important 全部修复）

| ID | 问题 | 修复 | 证据 |
| --- | --- | --- | --- |
| P-1 | 生效 Folder Grant 不在 `fs_read/fs_list/fs_search` 读范围，改完无法核对 | Task 读路径并入 `#effectiveGrantRoots`，Home 仍仅 Context；硬禁 `.env` 继续 403 | `test/local-folder-grant.test.ts`：`生效 Folder Grant 可被 Task 读取/列目录/搜索，硬禁 .env 仍 403，Home 不可读` |
| P-2 | Tier 1 `..`/`.` 操作数未走路径校验，可越出授权目录枚举 | `.`/`..` 视为目录操作数；越界 403，边界内 `.` 保持免批 | `test/command-capability.test.ts`：`Tier 1 目录操作数：. 在边界内免批，.. 越出可读边界一律 403` |
| P-3 | 与 S-4 同一 Context 边界问题 | 同上 | 同上 |
| P-4 | 与 S-2 同一 Seatbelt 凭据漂移 | 同上 | 同上 |

## 复审追加（Important）

| ID | 问题 | 修复 | 证据 |
| --- | --- | --- | --- |
| R-1 | 分隔值 git 全局参数（`--namespace status reset --hard`、`-C status checkout`）可伪装只读子命令 | `-C/--git-dir/--work-tree/--namespace` 一律降级 Tier 2；真实仓库回归证明批准前/拒绝后不改文件 | `test/command-capability.test.ts`：`Tier 1 git 分隔值全局参数…` |
| R-2 | 递归 `fs_search`/`fs_list` 读取授权目录内 `.env` 内容 | 每个子项经 `assertNotHardBlocked`，命中即跳过；`.env.example` 保留 | `test/local-file-capability.test.ts`：`附带 Context 目录内的 .env 不会被 fs_search/fs_list 递归泄露，.env.example 仍可读`；`test/local-folder-grant.test.ts` 对应授权目录用例 |
| R-3 | 路径形式可执行文件（`./git`、绝对路径）按 basename 命中 Tier 1，未审批执行模型写入的脚本 | Tier 1 仅接受裸命令名；任何路径形式降级 Tier 2 + Seatbelt | `test/command-capability.test.ts`：`Tier 1 拒绝路径形式可执行程序：产物内伪装的 ./ls 必须审批，裸 ls 仍免批`；`test/seatbelt-sandbox.test.ts`：`Seatbelt 真实沙箱：路径形式的 ./ls 必须审批后才在沙箱内执行` |

## 未修复的 Nit / 已知边界

- `ArtifactGallery` 对任务结束后已失效的「仅本次任务」授权恢复会返回 403；当前以操作反馈呈现，未增加历史授权回溯 UI。
- `CommandCapability` 审计展示模型原始命令，Tier 1 实际执行的是加固 argv；已在类型注释说明。
- 复审提到的 `#walk` 每项同步 `realpathSync` 性能与 `.env` 被拒绝时的 `rg --hidden` 噪声属于可观测成本，未改变安全语义。

## 最终验证（`stage-b/local-mcp` @ `d561d83`）

`npm run check`、`npm run build`、`npm run test:ui` **350/350**（23 文件）、`npm run test:tear` TEAR **14/14**（各 300 runs）+ PBT **9/9**、全量 Node/Electron **770/770**（0 skipped）、`npm run smoke:ui -- --preset settings --theme both --size 960x640` 深/浅双主题 24 张截图（`consoleErrors`/`pageErrors` 为空，证据 `work/verify-evidence/final3-20261214-054524/`）、`git diff --check` 通过。
