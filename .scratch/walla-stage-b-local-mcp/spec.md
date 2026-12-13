---
status: ready-for-agent
stage: Stage B
title: WALLA 阶段 B — 本地文件沙箱、受控命令、动态 Skill 与共享懒加载 MCP Server
adr:
  - docs/adr/0002-local-capability-sandbox-and-approval.md
---

# WALLA 阶段 B — 本地文件沙箱、受控命令、动态 Skill 与共享懒加载 MCP Server

## Problem Statement

目前 WALLA 已经具备双窗协同、语音交互、自动看屏、混合桌面操控与个人认知记忆，但仍然无法在安全边界内直接处理用户的本地数字工作流：

1. **本地文件无法直接参与协作**：用户在灵动岛或工作台只能投喂图片，拖入普通本地文档、代码或资料目录会被拒绝；WALLA 既不能读取用户显式附带的本地文件，也不能在受控目录下整理、编辑或输出有形文件 `Artifact`，更无法对意外覆写提供回退保障。
2. **本地批处理与命令行工作流缺位**：需要批量整理文档、统计日志、运行脚本或检索本地目录时，用户被迫退回终端或借道脆弱的桌面像素点击，缺乏兼具 OS 级隔离、透明审批且不会被短超时打断的受控命令能力。
3. **方法沉淀与外部生态受限于静态内置**：`Skill` 目前硬编码为 4 个固定内置项且数量与工具上限写死，用户无法引入自定义 `SKILL.md` 方法包；同时 WALLA 尚不能连接本地或远程 `MCP Server` 以复用外部工具生态，若仓促直连又面临常驻子进程耗尽资源、凭据泄露以及远端工具定义静默篡改（Rug Pull）的风险。

## Solution

在保持执行会话进程零原生本地权限（`noTools: 'builtin'`）的前提下，由主进程 `CapabilityHub` 独占代理阶段 B 的全部本地与外部扩展 `Capability`，向用户交付四位一体、受控且可审计的本地生产力闭环：

1. **清晰的 `Home` / `Task` 能力分工**：`Home` 保持轻快与零阻塞，仅可只读消费用户显式附带的本地文件/目录 **`Context`** 并将其随派发或续接透传给后台 `Task`；所有本地写入、**`Folder Grant`**、系统废纸篓删除、受控命令、动态 `Skill` 加载与 **`MCP Server`** 调用统一归后台 `Task` 执行。
2. **受控本地文件与可回退保护**：每个 `Task` 拥有独立可写的受管 **`Artifact`** 目录；拖入或附带的本地文件/目录默认仅作只读 **`Context`**；对用户目录的写入严格限定在显式 **`Folder Grant`**（支持设置页长期管理与运行期按需审批「仅本次任务 / 长期授权」），且在首次修改既有文件前自动留存不可被模型篡改的改前快照支持一键恢复；任何删除均经逐次 **`Approval`** 送入操作系统废纸篓。
3. **内核围栏加持的三档受控命令**：默认开启并可一键总关停；在 macOS 上以动态 Seatbelt 内核沙箱将写权限锁死在受管 `Artifact`、生效 `Folder Grant` 与临时目录、硬阻断凭据读取并默认断网；按只读免批白名单、逐次 `Approval` 受限变更与硬禁止三档分级，且不设默认短超时，随 `Run` 生命周期统一中止整棵进程组。
4. **零提权动态 `Skill` 与零冷启动共享 `MCP Server`**：支持扫描标准 `SKILL.md` 目录（内置只读基线 + 本地技能目录 + 用户外部只读技能目录），按需读取正文与同目录只读资料但不赋予任何额外权限；基于官方 MCP SDK 构建主进程全局懒加载共享连接池，支持 `stdio` 与 `Streamable HTTP`（含 SSE 回退），通过缓存已信任工具清单实现开任务零冷启动，首次调用时实时复核配置与工具清单 SHA-256 指纹以防 Rug Pull，非只读调用强制逐次 `Approval`。

## User Stories

### `Home` 与 `Task` 能力边界及只读文件 `Context`

1. As a WALLA user, I want to drag non-image local files or folders into the companion island drop zone or workbench composer, so that WALLA can immediately use them as read-only Context without granting write access.
2. As a WALLA user, I want attached local files and folders to appear as removable read-only Context chips in the composer, so that I can verify and prune exactly what WALLA will read before sending.
3. As a WALLA user, I want Home to read and summarize local files I explicitly attached to my message, so that quick file questions do not require creating a background Task.
4. As a WALLA user, I want Home to forward my attached local file Context when it spawns or continues a background Task, so that I do not have to drag the same files a second time.
5. As a WALLA user, I want Home to never trigger blocking Approvals for file writes, Trash deletions, controlled commands, or MCP Server actions, so that my primary Home conversation stays fast and unobstructed.
6. As a WALLA user, I want attached file Context to be bounded per message with clear feedback when limits are exceeded, so that accidental mass drags do not overwhelm a Run.

### 受管 `Artifact` 目录、`Folder Grant` 与本地文件操作

7. As a WALLA user, I want every Task to have its own writable managed Artifact directory by default, so that WALLA can generate reports, scripts, and processed files without touching my personal folders.
8. As a WALLA user, I want to manage persistent Folder Grants in the Local Files & Permissions settings page using the native folder picker, so that I can pre-approve specific folders I routinely ask WALLA to organize or edit and revoke them at any time.
9. As a WALLA user, I want WALLA to reject overly broad root directories such as system root, user home root, system directories, or WALLA's own data directory when adding a Folder Grant, so that a single mistake cannot expose my entire machine.
10. As a WALLA user, I want a Task that needs to write outside its Artifact directory and existing Folder Grants to pause and request a Folder Grant Approval, so that I can grant access on demand instead of hitting a dead end.
11. As a WALLA user, I want a Folder Grant Approval card to default to task-only scope while letting me switch to a persistent grant before approving, so that one-off edits expire automatically while recurring folders can be remembered.
12. As a WALLA user, I want a task-scoped Folder Grant to automatically expire when the Task ends or when WALLA restarts, so that temporary write access never silently lingers.
13. As a WALLA user, I want WALLA to read, list, and search within my attached Context, Task Artifact directory, and active Folder Grants with pagination and binary-file safeguards, so that large files or binary documents never corrupt the conversation context.
14. As a WALLA user, I want WALLA to edit, write, or move files inside an already-approved Folder Grant without prompting me on every single file overwrite, so that batch folder organization is usable without confirmation fatigue.
15. As a WALLA user, I want WALLA to automatically snapshot the original version of any existing file in a Folder Grant before the Task modifies it for the first time (within a safe size limit), so that I can roll back all changes the Task made to that file in one click.
16. As a WALLA user, I want WALLA to require explicit per-action Approval when asked to overwrite a file larger than the automatic backup threshold, so that I am warned whenever one-click rollback is unavailable.
17. As a WALLA user, I want every file deletion request to require explicit per-action Approval and move items to the OS Trash rather than permanently unlinking them, so that accidental deletions remain recoverable in Finder.
18. As a WALLA user, I want hard-blocked credential and secret locations (SSH keys, cloud credentials, Keychain, WALLA auth and MCP credential stores, and `.env` files) to remain inaccessible even inside an approved Folder Grant or via symlinks, so that sensitive secrets can never leak.
19. As a WALLA user, I want the Task Artifact view to display screenshots, newly generated Artifact files, and modified Folder Grant files together with Reveal in Finder, Quick Look, and one-click restore for backed-up edits, so that I can inspect and verify every tangible output in one place.
20. As a WALLA user, I want deleting a Task to clean up only WALLA's managed Artifact and backup directories for that Task and never delete or revert files inside my Folder Grants, so that cleaning up old Tasks never destroys my real files.

### 受控命令与 OS 级沙箱

21. As a WALLA user, I want controlled command execution to be enabled by default with a single master switch in settings, so that local workflows work out of the box while remaining instantly disableable.
22. As a WALLA user, I want safe read-only inspection commands (such as listing, counting, text search, and read-only Git status or diff) targeting my readable boundaries to run without Approval prompts, so that WALLA can inspect local projects smoothly.
23. As a WALLA user, I want any mutating command, shell pipeline, network-enabled command, or interpreter invocation (`python3`, `node`, `bash`, `zsh`) to pause for explicit per-action Approval showing the exact command, working directory, writable folders, and network access state, so that nothing unexpected executes silently.
24. As a WALLA user, I want approved commands on macOS to still execute inside a Seatbelt OS sandbox that restricts writes to the Task Artifact directory, active Folder Grants, and temporary directory, denies credential reads, and blocks network unless approved, so that even an approved script cannot escape its boundary.
25. As a WALLA user, I want privilege escalation, system security mutations, direct destructive removal of user folders, and commands targeting hard-blocked credential paths to be hard-blocked with no Approval button, so that dangerous actions cannot be rubber-stamped.
26. As a WALLA user, I want controlled commands to have no artificial short timeout and instead follow the Run lifecycle and stop/pause/cancel controls by terminating the entire process group, so that long batch jobs finish reliably while急停 remains immediate and leak-free.
27. As a WALLA user, I want oversized command output to be tail-truncated for the model while the complete log is saved as a Task Artifact, so that verbose builds do not blow up token budgets and full diagnostics remain inspectable.
28. As a WALLA user, I want controlled commands to strip host secrets from child process environment variables, so that provider API keys or host tokens never leak into scripts.
29. As a WALLA user, I want non-macOS environments or environments where the OS sandbox binary is unavailable to fail closed rather than silently running unsandboxed, highlighting the absence of OS sandboxing directly on the Tier 2 Approval card, so that security degradation is always transparent.

### 动态 `Skill` 管理与按需加载

30. As a WALLA user, I want WALLA to discover custom Skills from its local skills directory and from external read-only skill folders I add in settings, so that I can reuse my own `SKILL.md` workflow playbooks across Tasks.
31. As a WALLA user, I want the 4 built-in baseline Skills to remain protected against accidental shadowing by external Skills with the same identifier, with clear conflict diagnostics shown in settings, so that core WALLA behaviors never break silently.
32. As a WALLA user, I want to toggle individual Skills on or off and refresh external skill directories from settings, so that I control which playbooks WALLA considers.
33. As a WALLA user, I want WALLA to see only a compact catalog of enabled Skills during a Run and load full instructions or bundled read-only reference files on demand, so that prompt caching stays fast and token usage stays lean.
34. As a WALLA user, I want Skills to never grant additional tools, folder write permissions, or Approval exemptions—including when a Skill bundles helper scripts—so that adding a third-party Skill can never escalate host privileges.

### 共享懒加载 `MCP Server` 与防篡改信任

35. As a WALLA user, I want to configure local `stdio` and remote or loopback `Streamable HTTP` MCP Servers via a structured form or by pasting standard `mcpServers` JSON snippets in settings, so that onboarding existing MCP integrations is effortless.
36. As a WALLA user, I want sensitive MCP Server environment variables and HTTP headers (such as Bearer tokens or API keys) to be encrypted at rest via host secure storage and never displayed in plaintext to the renderer, model, or diagnostic logs, so that third-party credentials stay protected.
37. As a WALLA user, I want non-loopback plaintext HTTP URLs to be rejected for remote MCP Servers, so that credentials and tool payloads are never sent unencrypted over the network.
38. As a WALLA user, I want to test a configured MCP Server and inspect its discovered tools and read/write annotations before clicking Trust & Enable, so that I know exactly what capabilities I am authorizing.
39. As a WALLA user, I want enabled MCP Servers to expose their cached trusted tools to Tasks without spawning any subprocess or opening any network connection until a tool is actually invoked, so that enabling multiple MCP Servers costs zero idle memory or startup latency.
40. As a WALLA user, I want to enable or disable an MCP Server or individual tools under it, with a clear cap on total active exposed MCP tools, so that noisy servers do not degrade model accuracy.
41. As a WALLA user, I want WALLA to re-verify a live MCP Server's configuration and tool schema fingerprint upon lazy connection and immediately block execution while marking the server as requiring re-trust if anything drifted, so that Rug Pull tool poisoning is stopped before execution.
42. As a WALLA user, I want MCP Server tools explicitly marked read-only (and non-destructive) to execute without Approval, while any mutating or unannotated MCP tool pauses for per-action Approval showing server name, tool name, and arguments summary, so that read queries stay fluid while external writes stay supervised.
43. As a WALLA user, I want a single shared main-process connection pool to reuse active MCP Server connections across Tasks and automatically disconnect idle servers after an inactivity window or immediately on disable, config change, or app shutdown, so that subprocesses never multiply or leak.

### 统一设置页、审批体验与架构健康

44. As a WALLA user, I want the Local Files & Permissions settings page and the Commands, Skills & MCP settings page to replace the current "Coming Soon" placeholders with flat, grouped, dual-theme controls consistent with existing settings sections, so that every Stage B capability is discoverable and operable in both dark and light themes.
45. As a WALLA user, I want pending Approvals for local files, Folder Grants, controlled commands, and MCP Server calls to work consistently across both the companion island approval card and the workbench intervention panel, and to auto-cancel safely on app crash or restart, so that approval behavior is predictable everywhere.
46. As a WALLA maintainer, I want legacy hardcoded 4-skill and 24-tool caps, single-adapter Context formatting, void capability result rejection, and host permission-probe sprawl decoupled before Stage B capabilities land, so that new Capabilities plug cleanly into `CapabilityHub` without special-case branching.

## Implementation Decisions

### 1. 前置解耦与架构接缝（阶段 B0）

- **动态工具与技能快照解耦**：解除任务参与者持久化快照对 4 项固定 `Skill` 枚举与固定工具数量上限的写死约束，允许任意动态发现的 `Skill` 标识与动态装配的 `Tool`（含 `mcp__<server>__<tool>`）被合法存储与投影，同时保持对历史退役快照的向后兼容读取。
- **`CapabilityHub` 多源能力泛化**：
  - 将 `formatContextPrompt` 从“命中首个适配器即返回”升级为“聚合全部匹配适配器的上下文段落”，使浏览器目标与显式附带的本地文件 `Context` 可在同一 `Run` 中并存拼接。
  - 放宽能力调用返回契约，允许无载荷数据的成功结果以 `ok: true` 合法通过校验。
  - 确保 `resolveArtifactPath` 与 `prepareRunAttachments` / `commitRunAttachments` / `rollbackRunAttachments` 可同时承载图片附件与本地文件 `Context` / `Artifact`。
- **宿主机权限与系统门禁收口**：将分散在主进程装配层的系统权限探针、系统设置跳转及新增的原生目录/文件选取、系统废纸篓与安全存储适配收口到独立的宿主权限与 OS 门禁模块，保持主进程装配入口薄且无额外状态膨胀；扩充现有 `HostOs` 薄端口仅增加 `trashItem`、原生选取对话框与安全存储三个原语。
- **阶段 D 归并边界**：浏览器标签排他租约与阶段 B 的单槽后台调度无关，归并至阶段 D 统一实施；本地文件写入路径锁则内建于本地文件能力模块，提前具备跨并发 `Task` 保护能力。

### 2. 存储契约与凭据隔离（零 SQLite 迁移）

- **数据库版本冻结**：保持现有 SQLite 数据库停留在 `SCHEMA_VERSION = 9`，不执行任何表结构迁移；本地文件操作、受控命令执行与 `MCP Server` 调用的结构化审计轨迹以向后兼容的可选事件字段追加到现有任务事件流中，确保用户模型配置、认证状态与历史用量记录零损。
- **本地能力配置存储**：新增独立原子写入（`0o600` 权限、同目录临时文件替换、损坏保留原文件并报错）的本地能力配置文件，保存持久 `Folder Grant` 列表、受控命令总开关（默认 `true`）、外部只读 `Skill` 目录列表与禁用 `Skill` 列表。
- **`MCP Server` 注册与凭据存储**：新增独立原子写入（`0o600`）的 `MCP Server` 配置文件，保存服务传输定义、启停状态、单工具禁用集、已信任工具清单缓存（名称、描述、参数 Schema 与读写注解）以及「配置 + 工具清单」联合 SHA-256 指纹；所有敏感 `env` 与 HTTP `headers` 在主进程经 `safeStorage` 加密落盘（无系统密钥链环境回退为隔离 `0o600` 凭据块），面向 Renderer 的 IPC 快照仅返回键名与已设置掩码状态，绝不回传明文。
- **受管目录与不可写备份区**：每个 `Task` 拥有独立受管 `Artifact` 目录；`Folder Grant` 覆写前快照统一存入与 `Artifact` 物理隔离、且在路径校验器与 Seatbelt 策略中均对模型及子进程完全禁止读写的独立备份区。任务删除时经同盘隔离区原子清理受管 `Artifact` 与备份区，绝不触碰用户 `Folder Grant` 内的任何真实文件。

### 3. 本地文件沙箱能力模块（`LocalFileCapability`）

- **唯一路径权威验证器**：所有文件工具、拖入暂存与受控命令路径校验共享同一个主进程规范化校验器：对目标及其最近存在祖先执行 `realpath` 解析，彻底拦截符号链接逃逸、`..` 穿越与硬禁目录。
- **根目录禁授与硬禁路径黑名单**：
  - 添加 `Folder Grant` 时拒绝授权过宽目录（文件系统根、`/Users`、用户家目录根、系统目录、`/Applications` 及 WALLA 自身数据目录）。
  - 无论是否命中 `Folder Grant`，读写与命令均二次强检硬禁路径清单（SSH/AWS/GnuPG/Kube 凭据目录、系统 Keychain、系统敏感目录、WALLA 自身认证/桥接/MCP 配置与备份目录，以及除 `.env.example`/`.env.sample` 外的 `.env` / `.env.*`）。
- **角色与工具分界**：
  - 提供 `fs_list`、`fs_read`、`fs_search`、`fs_write`、`fs_edit`、`fs_move`、`fs_trash` 七个原子工具，全部经 `CapabilityHub` 代理。
  - `Home` 会话仅装配只读读取能力且权限边界严格锁死在当前消息显式附带的 `Context` 路径列表；`Home` 派发或续接 `Task` 时，将附带文件 `Context` 标识与已校验路径随派发事件透传给目标 `Task`。
  - `Task` 会话拥有完整七个工具；读范围涵盖附带 `Context`、当前 `Task` `Artifact` 目录与生效 `Folder Grant`；写范围严格限于当前 `Task` `Artifact` 目录与生效 `Folder Grant`；分页读取单次上限 256 KiB / 500 行，非文本二进制返回类型与字节大小元信息。
- **按需目录授权与覆写备份**：
  - `fs_write`/`fs_edit`/`fs_move` 落入未授权路径时，自动触发 `Folder Grant` 类型 `Approval`；用户批准「仅本次任务」时写入主进程内存授权表（任务结束或应用重启即清空），批准「长期授权」时原子持久化到全局 `Folder Grant` 列表。
  - 对 `Folder Grant` 内既有文件首次修改前，按 `(taskId, canonicalPath)` 保留唯一一份改前原始副本（上限 50 MiB）；超过 50 MiB 无法自动备份时，转为逐次 `Approval` 明示不可自动回退。提供独立 IPC 支持一键将备份副本原子还原至原路径（还原前同样校验 `realpath` 归属与非硬禁边界）。
  - `fs_trash` 始终触发逐次 `Approval` 并通过 `HostOs.trashItem` 移入废纸篓，永不调用硬删除。
  - 内部维护基于规范化路径的并发写锁，为阶段 D 跨任务并发写入互斥提供现成原语。
- **非图片文件 `Context` 暂存**：灵动岛投喂区与工作台输入区支持拖入或选取非图片文件与目录（单条消息上限 20 项），由主进程校验存在性与非硬禁属性后生成只读 `Context` 句柄，随消息提交并持久化脱敏元数据，严禁仅信任 Renderer 传入的路径字符串。

### 4. 受控命令能力模块（`CommandCapability`）

- **执行模型与三档分级**：
  - 仅面向 `Task` 暴露，受设置页全局总开关控制（默认开启）。
  - **Tier 1（只读免批白名单）**：固定安全只读命令与只读 `git` 子命令集合，强制数组参数直接执行（禁用 shell 拼接与危险参数如 `find -exec`/`-delete`），全部路径参数须经路径验证器确认位于当前 `Task` 可读边界内，无写无网，免审批执行。
  - **Tier 2（受限变更逐次审批）**：任意其他命令、脚本解释器、shell 管道、或显式请求写入/网络访问的调用，统一通过 `InterventionCoordinator` 发起逐次 `Approval`（展示完整命令、工作目录、可写目录清单、网络开关及是否受 OS 沙箱保护），获批后执行。
  - **Tier 3（硬禁止）**：提权命令、系统安全配置工具、针对用户目录/`Folder Grant` 的破坏性 `rm`/`rmdir`（提示改用 `fs_trash`）以及引用硬禁路径的命令直接以 `403` 拒绝，绝不弹出审批。
- **OS 级内核沙箱与降级纪律**：
  - macOS 上动态生成临时 Seatbelt 策略并经 `sandbox-exec` 拉起子进程：只放行对当前 `Task` `Artifact` 目录、生效 `Folder Grant` 与系统临时目录的写权限；硬拒绝读取所有凭据路径与 WALLA 敏感配置/备份区；默认禁止网络，仅当单次 `Approval` 显式允许联网时放开。
  - 当 OS 沙箱不可用或运行在非 macOS 平台时严格 **fail-closed**：绝不静默以无沙箱状态放行，Tier 1 仍严格限定白名单且经应用层校验，Tier 2 审批卡必须显式携带无 OS 沙箱风险告警由用户二次确认。
- **生命周期、环境与输出边界**：
  - 不设默认短超时；子进程以独立进程组启动，绑定当前 `Run` 的 `AbortSignal`，在超时、用户暂停、取消或宿主关闭时发送进程组 `SIGTERM` 并在宽限后 `SIGKILL`。
  - 环境变量仅透传最小白名单（`PATH`、`HOME`、`LANG`、`LC_*`、`TMPDIR`），彻底剥离宿主敏感变量。
  - 合并 stdout/stderr 按尾部环形缓冲截断至 64 KiB 返回模型；若发生截断，完整日志自动保存至当前 `Task` 的受管 `Artifact` 目录并在返回值中附上日志引用。

### 5. 动态 `Skill` 注册与加载模块（`SkillRegistry`）

- **多源发现与冲突治理**：将静态技能目录升级为主进程管理的动态 `SkillRegistry`，统一扫描三层来源：4 个只读内置基线（保留 ID，禁止覆盖）、WALLA 本地技能目录、以及用户在设置中登记的外部只读技能目录。每个目录内解析标准 `SKILL.md`（校验 frontmatter `name` 与 `description`）；若出现与内置 ID 同名或跨目录重名，记录结构化冲突诊断并在设置页展示（内置绝对优先，其次本地技能目录优先于外部目录）。
- **零提权与按需加载**：静态系统提示词保持不变以保护缓存；每轮通过 `<runtime_context>` 注入精简的已启用 `Skill` 目录清单（`id`、`name`、`description`）。扩展 `load_skill` 工具接受可选相对路径 `resourcePath`，由主进程经 `realpath` 严格限定在目标 `Skill` 根目录内读取只读参考资料（上限 256 KiB、拦截符号链接逃逸与二进制大文件）。`Skill` 绝不修改会话工具列表或放宽审批，其附带脚本仅能经 `CommandCapability` 走完整审批与沙箱运行。

### 6. 共享懒加载 `MCP Server` 连接池模块（`McpCapability`）

- **依赖与传输支持**：引入已批准的 `@modelcontextprotocol/sdk`；支持 `stdio`（本地子进程，剥离宿主敏感 env，仅注入最小系统变量与用户配置 env）与 `Streamable HTTP`（必要时兼容旧 SSE 回退，仅允许 `https://` 或 `127.0.0.1` / `localhost`，仅支持静态 HTTP Headers / Bearer Token）。
- **配置、信任与防 Rug Pull 指纹**：
  - 设置页支持表单编辑与粘贴标准 `mcpServers` JSON 一键导入；测试连接拉取远端 `listTools()` 并在 UI 呈现每个工具的名称、描述与读写/破坏性标注。
  - 用户点击「信任并启用」后，计算「规范化配置 + 工具定义与注解快照」的 SHA-256 指纹并持久化缓存。配置任何字段变更后自动失效旧指纹并转入待重新信任态。
- **零冷启动工具装配与共享连接池**：
  - `Task` 打开会话时仅依据本地已信任缓存向执行会话注册代理工具 `mcp__<server>__<tool>`（支持单服务与单工具启停，活跃暴露总上限 40 个工具，超限时在设置页给出精简提示），期间零连接、零子进程启动。
  - 首次真实调用某工具时，主进程全局共享池按服务 ID 串行去重建立连接并立刻重算实时 `listTools()` 指纹：若与已信任指纹不一致，立即断开、阻断本次调用并将该服务标为「待重新信任」；指纹一致时，仅对 `readOnlyHint === true && destructiveHint !== true` 的工具免审批放行，其余全部进入逐次 `Approval`。
  - 连接池默认空闲 10 分钟自动断开回收；单服务被禁用、配置变更或宿主关闭时立即释放所有活跃连接与子进程。

### 7. 审批扩展、IPC 契约与界面交互

- **统一 `Approval` 扩展**：在保留既有审批事件与响应契约向后兼容的前提下，为审批事件补充可选结构化详情行（路径、命令、工作目录、网络态、MCP 工具参数摘要、无沙箱告警）及 `Folder Grant` 专用作用域选择字段。常规高危操作（桌面操控、废纸篓删除、受控命令、MCP 写调用）在灵动岛单卡与工作台面板均严守「批准本次 / 拒绝」二选一；仅 `Folder Grant` 审批卡内嵌默认「仅本次任务」可切「长期授权」的作用域切换。所有审批随应用崩溃或重启自动失效取消，绝不跨重启恢复执行。
- **声明式 IPC 与设置页**：所有新增宿主能力管理动作均通过单一声明式 IPC 清单注册并以 Zod `.strict()` 校验；替换现有两页占位视图为「本地文件与授权」（受管 `Artifact` 目录、长期 `Folder Grant` 管理与安全边界说明）与「命令、技能与 MCP」（受控命令总开关与沙箱状态、动态 `Skill` 目录与启停、`MCP Server` 导入/测试/信任/单工具管理），遵循无嵌套卡片的扁平分组基线与深浅双主题对比度标准。
- **统一 `Artifact` 交付与恢复**：任务产物面板统一归拢截图、受管 `Artifact` 新建文件与已修改 `Folder Grant` 文件，提供访达定位、预览与已备份修改文件的一键「恢复改前版本」。

## Testing Decisions

### 好测试的标准

- 只针对模块外部可观测行为、安全边界与领域不变量编写测试，绝不耦合内部私有状态或实现细节。
- 对安全边界坚持**真实对抗验证**：真实 `realpath` 符号链接逃逸、真实硬禁路径拦截、真实 macOS Seatbelt 围栏越界阻断、真实 MCP 客户端与真实本地子进程/回环 HTTP 服务端的指纹漂移（Rug Pull）拦截，不使用自说自话的假安全检查。
- 对跨进程 IPC、事件与持久化契约坚持机械全覆盖校验（Zod `.strict()`、损坏 JSON 保留原文件报错、重启恢复不复活过期审批或临时授权）。

### 核心测试接缝与覆盖模块

1. **宿主全链路接缝（`HostApp` + 扩展后的薄 `HostOs` 端口）**：覆盖全部新增 IPC 路由、参数 `.strict()` 拒绝、设置原子读写与损坏回退、`safeStorage` 密文隔离与脱敏回显、目录选取、一键恢复备份、以及 MCP 测试连接/信任/重新信任全流程。
2. **核心编排接缝（`Workbench` + 假 `AgentRuntime` + 真实 SQLite v9 与临时磁盘）**：覆盖 `Home` 只读 `Context` 读取与 `dispatch_tasks`/`continue_task` 透传、`Home` 永不触发写/命令/MCP、`Folder Grant` 运行期审批（仅本次任务 vs 长期授权及任务结束/重启失效）、50 MiB 覆写前快照与超限审批、`fs_trash` 逐次审批、任务删除仅清受管目录、受控命令三档与 Run 取消/超时进程组清理、动态 `Skill` `<runtime_context>` 目录注入与 `load_skill` 越界拒绝、以及 `MCP Server` 零冷启动与审批门禁。
3. **OS 沙箱与 MCP 真实协议接缝**：
   - 受控命令在 macOS 宿主机针对独立临时目录执行真实 `sandbox-exec`，断言越界写拒绝、硬禁凭据读拒绝、断网拒绝与授权后放行；并通过极薄的沙箱可用性注入点确定性验证无 `sandbox-exec` 时的 fail-closed 与审批告警。
   - `McpCapability` 使用真实 `@modelcontextprotocol/sdk` 客户端直连测试夹具中的真实 `stdio` 脚本与真实 `127.0.0.1` `Streamable HTTP` 服务，验证打开 `Task` 零连接、跨 `Task` 复用单一连接、工具清单动态变化触发 Rug Pull 阻断、敏感 env/header 脱敏，以及经注入时钟验证 10 分钟空闲断开回收。
4. **渲染层、机械护栏与并发接缝**：
   - 通过 `FakeGoalLeadBridge` + Vitest/RTL 验证两个新设置页、非图片文件拖拽 `Context` Chip、`Folder Grant` 作用域审批卡与统一 `Artifact` 恢复交互，并在真机 Electron 双主题烟测中截图核验布局与对比度。
   - 扩展现有契约测试强制全部新 schema `.strict()`，扩展 UI/隔离护栏拦截违规导入，并补齐 TEAR 并发测试验证 `Folder Grant` 路径锁、`Approval` 并发取消与 MCP 连接池并发首连/空闲回收竞态。

### 代码库先例（Prior Art）

- 宿主与 IPC 集成先例：现有 `electron-ipc` 与 `cognition-host-ipc` 套件（基于 `createHostApp` + 假 `HostOs`）。
- 核心能力编排先例：现有 `workspace`、`desktop-capability`、`screen-capability`、`web-fetch` 与 `cognition-integration` 套件（真实 SQLite + 真实 `CapabilityHub` + 假 `AgentRuntime`）。
- 契约与并发不变量先例：现有 `contracts`（Zod `.strict()` 递归审计）、`ui-guardrails` 与 TEAR 并发状态机套件（`intervention-coordinator` / `desktop-mutex` / `cognition-dreamer`）。
- UI 与真机双主题先例：现有 `test/ui`（`FakeGoalLeadBridge`）与 `smoke:ui` Playwright Electron 双主题截屏框架。

## Out of Scope

- **通用多任务并发调度与 `(browserId, tabId)` 排他浏览器租约**：仍留在阶段 D（`S02-14` 并入阶段 D 的 `S04-9`）；阶段 B 仅在本地文件能力内部预先落好路径写锁。
- **SQLite schema 迁移（`v9 → v10`）**：阶段 B 不改动数据库表结构。
- **MCP OAuth 2.1 动态客户端注册（DCR）与浏览器 OAuth 回调流**：阶段 B 远程 `MCP Server` 仅支持静态 HTTP Headers / Bearer Token，完整 OAuth 留待后续版本按需补齐。
- **单文件多版本历史栈 / 完整版本控制系统**：覆写前备份严格按每 `Task` 每文件首次修改前保留 1 份快照，不构建多版本 diff 浏览器。
- **跨平台容器或虚拟机级命令隔离（Docker / Windows AppContainer / Linux bubblewrap）**：阶段 B 以 macOS Seatbelt 为主沙箱，非 macOS 平台采用 fail-closed 与审批显式降级提示，不做容器化封装。
- **`Skill` 自动提权或自动安装第三方依赖**：`Skill` 始终只读指导，不提供技能市场一键下载或自动 `pip`/`npm` 环境编排。
- **阶段 C 主动性与阶段 D 物理品牌重命名**：`ProactivityModule`、`IslandSurfaceProjector` 深化及 `CodeLead`/`goallead` 物理重命名均不在阶段 B 范围内。

## Further Notes

- **依赖引入**：阶段 B 将引入已在项目红线中预先批准的 `@modelcontextprotocol/sdk`，无其他新增第三方运行时依赖，且绝不放宽主进程 CSP（保持生产态 `connect-src 'none'`，全部 `Streamable HTTP` 网络连接仅在主进程发起）。
- **垂直切片落地路径**：后续经 `/to-tickets` 拆分为 6 张可独立验证的垂直切片工单（B0 前置解耦 → B1 本地文件与 `Folder Grant` → B2 受控命令与 Seatbelt → B3 动态 `Skill` → B4 共享懒加载 `MCP Server` → B5 设置页、拖拽与双主题/E2E 验收）。
- **文档联动**：本规格已对齐 [GLOSSARY.md](../../GLOSSARY.md)（已增补 `MCP Server`）、[ADR-0002](../../docs/adr/0002-local-capability-sandbox-and-approval.md)（已闭环安全权衡注记）与 [tasks/todo.md](../../tasks/todo.md)。
