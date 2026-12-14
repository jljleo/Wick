# Stage B 双轴审阅与修复记录

固定点：`64484f0`（阶段 B 开工前的 `main`）。审阅目标：`stage-b/local-mcp` 上 Ticket 01–07 的完整改动。第一轮修复提交：`49c70a8`、`583ce43`、`4408d81`；验证缺口修复 `6ed52cc`；第二轮 10 项复审修复 `e21187c`。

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

## 第二轮复审（2026-12-14，10 项已核实问题）

| ID | 问题 | 修复 | 证据 |
| --- | --- | --- | --- |
| 1 | Seatbelt 尾部全局 allow 覆盖 `.env`/凭据拒绝，`.env.example` 可写入未授权目录与凭据目录 | 改为 `require-all` + `require-not` 复合拒绝，不再尾部全局 allow | `test/seatbelt-sandbox.test.ts`：真实 `sandbox-exec` 写入未授权/`~/.aws` 均失败，受管产物与授权目录内仍可写 |
| 2 | `assertRevealable` 对任务相对产物路径恒 403 | 先按 `data/artifacts/<taskId>/` 解析相对路径，再走原边界校验 | `test/local-file-capability.test.ts`：`assertRevealable 把任务相对产物路径解析到任务目录并拒绝 ../ 越界` |
| 3 | 截断命令日志未进入 ArtifactGallery | `extractEventFileArtifacts` 纳入 `commandAction.logPath`，并补 `hasRenderableEventTrace`/`formatEventActionBadge` | `test/event-artifacts.test.ts`；smoke `workbench-artifact-files-*` 显示 `command-demo.log` |
| 4 | `fs_move` 丢弃改前快照 `backupId` | 透传 `backupId` 到事件与返回值，恢复仍写回原路径 | `test/local-folder-grant.test.ts`：`fs_move 透传改前快照 backupId…` |
| 5 | 审批后未复查开关/边界，`fs_trash` 未加锁复核 | 命令审批后重读 `commandsEnabled`、重取边界再分类；`fs_trash` 在写锁内重新解析目标、复查授权与符号链接 | `test/command-capability.test.ts`：审批期间关闭开关/撤销授权；`test/local-folder-grant.test.ts`：审批期间撤销授权 |
| 6 | MCP Store 启用漏校验信任/上限、落盘失败无回滚；Pool 关闭后在途连接可复活且失败串行重试 | Store 增加信任/40 上限校验与 `#serialize` 快照回滚；Pool 增加 generation/epoch 守卫，等待者共享首连错误 | `test/mcp-store.test.ts`：启用校验、`落盘失败回滚…`；`test/mcp-capability.test.ts`：并发首连失败单次启动、`closeAll/close` 作废在途连接 |
| 7 | 已信任工具列表把 `readOnly + destructive` 误标为只读免批 | 徽标条件补 `!tool.destructive` | `test/ui/mcp-settings.test.tsx`：`同时标记只读与破坏性的工具按逐次审批展示` |
| 8 | 纯文件 Run 失败绕过附件回滚；图片准备后文件失败也不回滚图片 | 所有附件准备与进程启动统一进 `try/catch`，失败即 `rollbackRunAttachments` | `test/workspace.test.ts`：纯文件失败回滚、图片+失效文件回滚 |
| 9 | 文件 Context 无异步代际守卫；ArtifactGallery 切任务后迟到反馈写回 | `FileContextState.stagingEpoch` 校验迟到暂存/选择/采纳并交还宿主；Gallery 的 `act` 增加 mounted/activeTaskId 守卫并随任务清空反馈 | `test/ui/file-context.test.tsx`、`test/ui/artifact-gallery.test.tsx` |
| 10 | `fs_*`/`load_skill` 契约奇偶与宿主字段隔离缺口；文档误把受管产物目录列进硬禁 | 补齐奇偶/隔离测试并让 `load_skill` 复用 `loadSkillActionSchema`；修正 `docs/architecture.md` | `test/contracts.test.ts`：`fs_* TypeBox 参数…`、`load_skill…`；文档已区分受管可写与硬禁路径 |

## 后续验证缺口修复（`6ed52cc`）

验证维护发现的用户可见缺口不是“不修”，而是超出验证技能 edit scope；随后单独修复：

| 缺口 | 修复 | 证据 |
| --- | --- | --- |
| 灵动岛 handoff 丢文件 Context | `CompanionHandoff.stagedFileContextIds` + `adoptFileContext` IPC/宿主 re-scope；ACK 后岛内清空 | `test/ui/island-drawer.test.tsx`、`test/ui/workbench.test.tsx`、`test/electron-ipc.test.ts`；smoke `island-handoff-*` |
| 20 项按单次而非 composer | `app-store` 累计校验；picker 溢出即丢弃并提示 | `test/ui/file-context.test.tsx` |
| 纯文件 Run 内联 Artifact 不显示 | `countEventFileArtifacts` 纳入 `ExecutionTimeline` 挂载条件 | `test/ui/task-detail.test.tsx` |
| 新建任务草稿无文件 Context | `FileContextBar` + 首发送 `stagedFileContextIds` + 混合 drop 分流 | `test/ui/file-context.test.tsx`；onboarding 真机 DOM 断言 |
| 命令/MCP 审批无独立 smoke 种子 | 灵动岛两种待审批卡 + 截图 | smoke `island-command-approval-*`、`island-mcp-approval-*` |

## 最终验证（`stage-b/local-mcp`，第二轮复审修复后）

`npm run check`、`npm run build`、`npm run test:ui` **358/358**（23 文件）、`npm run test:tear` TEAR **14/14**（各 300 runs）+ PBT **9/9**、全量 Node/Electron **786/786**（0 skipped）、`npm run smoke:ui` workbench 深/浅各 **35**、onboarding 深/浅各 **3**、settings 双主题 **24**、cognition 双主题 **9**（`consoleErrors`/`pageErrors` 为空，证据 `work/verify-evidence/reviewfinal-20261214-122531-workbench-dark/` 等同批目录）、`git diff --check` 通过。
