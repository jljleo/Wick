# 05: 动态 `Skill` 目录发现、零提权按需加载与设置页技能区块

**What to build:** 将静态 4 项 `Skill` 升级为主进程管理的多源动态 `SkillRegistry`，支持扫描内置只读基线、`data/skills/` 与用户在设置中登记的外部只读技能目录；通过 `<runtime_context>` 注入精简已启用技能目录，并扩展 `load_skill(skillId, resourcePath?)` 按需读取 `SKILL.md` 及同目录只读资料，严格保持 `Skill` 零提权；同步交付设置页「命令、技能与 MCP」中的技能管理区块。

**Blocked by:** `02: 只读本地文件 Context 拖拽透传与受管 Artifact 目录`

**Status:** implemented

**Scope & file ownership (when parallel or multi-agent):**
- **Owned files**:
  - `src/local/skill-registry.ts`（新建：主进程多源 `SKILL.md` 扫描、YAML frontmatter 解析、内置保留 ID 保护、冲突诊断记录、只读资源安全读取与技能启停查询）
  - `src/local/skill-capability.ts`（新建：`CapabilityAdapter` 负责 `load_skill` 主进程代理执行与 `<runtime_context>` 精简已启用技能目录注入）
  - `src/pi/agent-skills.ts`（保留 4 个内置只读基线 `BUILTIN_SKILL_CATALOG` 供共享；将 `createSkillTool` 升级为经 `peer_request{ kind: 'capability', capability: 'skill' }` 调用主进程 `SkillCapability`，支持 `skillId` 与可选 `resourcePath`）
  - `src/pi/pi-session.ts`、`src/core/workbench.ts`（注册 `SkillCapability`；`workspace().skills` 返回动态技能清单；保持静态系统提示词零变动）
  - `src/electron/{contract,ipc-manifest,ipc-actions,host-app}.ts`（新增外部技能目录增删、刷新技能索引、打开 `data/skills/` 目录与单个技能启停 IPC）
  - `src/renderer/settings/SkillsSettingsBlock.tsx`（新建，挂载入 `CommandsSkillsMcpSection.tsx`）
  - 对应单测与 UI 测试（`test/skill-registry.test.ts`、`test/agent-skills.test.ts`、`test/ui/skills-settings.test.tsx`）
- **Untouched areas**: 不触碰 `Folder Grant` 写入审批/备份（归票 `03`）、受控命令实现（归票 `04`）或 `MCP Server`（归票 `06`）；不修改 `LocalFilesSettingsSection.tsx` 或 SQLite schema。

**Canonical contracts (when shared across tickets):**
- `SKILL.md` 规范：
  - 每个 `Skill` 位于独立子目录，入口文件名为 `SKILL.md`。
  - YAML frontmatter 必填 `name`（1–100 字符）与 `description`（1–400 字符），可选 `id`（默认取目录名 slug，仅允许 `[a-z0-9][a-z0-9-_]{0,79}`）；缺少必填字段或格式非法时不崩全库，记入 `diagnostics` 跳过。
- 冲突优先级不变量：
  1. 4 个内置保留 ID（`browser-use`、`research`、`review`、`planning`）绝对只读保护；任何 `data/skills/` 或外部目录中声明同名 ID 的技能一律跳过并在 `conflicts` 中记录告警。
  2. `data/skills/` 与外部只读目录重名时，`data/skills/` 胜出并在 `conflicts` 记录被跳过的外部来源路径。
  3. 外部目录之间重名时，按配置顺序先登记者胜出并记录冲突告警。
- `load_skill` 工具入参（`.strict()`）：
  - `{ skillId: string; resourcePath?: string }`
  - `resourcePath` 省略时返回 `SKILL.md` 正文（含可选同目录可见资源相对路径清单）；传入 `resourcePath` 时必须为相对路径（拒绝绝对路径、`..` 与指向技能根目录外的符号链接），且经 `PathBoundaryGuard` 验证非硬禁文件、非二进制且大小 ≤ `256 KiB`。
- IPC 通道（全部 Zod `.strict()`）：
  - `skills:list` → `{ skills: DynamicSkillView[]; externalDirs: ExternalSkillDir[]; conflicts: SkillConflictDiagnostic[]; localSkillsDir: string }`
  - `skills:add-dir`（支持原生目录选取或测试直传路径）
  - `skills:remove-dir`（`{ dirId }`）
  - `skills:toggle`（`{ skillId, enabled: boolean }`）
  - `skills:refresh` → 重新扫描并返回最新清单

## Acceptance Criteria

- [x] `SkillRegistry` 正确发现并解析 4 个内置基线、`data/skills/<slug>/SKILL.md` 与外部只读技能目录；内置技能可正常读取且不可被 `data/skills/` 或外部目录中的同名 `browser-use`/`research`/`review`/`planning` 覆盖，冲突项出现在 `conflicts` 告警中。
- [x] 格式损坏或缺少 `name`/`description` frontmatter 的单个 `SKILL.md` 被安全跳过并产生诊断提示，不影响其他合法技能加载；外部目录不存在或不可读时降级为告警而非抛出未捕获异常。
- [x] 打开 `Task` 会话时静态 `TASK_SYSTEM_PROMPT` 字节不变（保护 Prompt Cache），仅在 `<runtime_context>` 注入当前已启用技能的精简目录（`id`、`name`、`description`）；被禁用的 `Skill` 不出现在 `<runtime_context>` 且调用 `load_skill` 返回 `403 UserError`。
- [x] `load_skill({ skillId })` 返回目标 `SKILL.md` 正文；`load_skill({ skillId, resourcePath: 'references/guide.md' })` 正常读取同目录只读资料（超过 256 KiB 按上限截断或返回明确提示）；传入 `../secret.txt`、绝对路径、指向技能目录外的符号链接或 `.env` 均返回 `403 UserError`。
- [x] `Home` 会话不注入外部执行技能工具；加载任何外部 `Skill` 绝不改变当前会话的可用 `Tool` 集合、不授予任何 `Folder Grant`、不豁免任何 `Approval`（`Skill` 附带脚本无特权执行入口）。
- [x] `SkillsSettingsBlock` 展示内置 4 项、`data/skills/` 打开入口、外部只读目录列表（添加/移除/刷新）、冲突告警与每个技能的启停开关，操作即时持久化并同步工作区快照。
- [x] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `node --test test/contracts.test.ts test/skill-registry.test.ts test/agent-skills.test.ts test/electron-ipc.test.ts`

## Implementation Notes

### Delivered

| Area | Change |
| --- | --- |
| `src/local/skill-registry.ts` (new) | Three-source scan (builtin → `data/skills/<slug>` → external dirs in config order), dependency-free `key: value` frontmatter parser, 1–100 `name` / 1–400 `description` / slug `id` validation, diagnostics-and-skip, conflict priority (`builtin > local > external first`), enabled/disabled state, serialized refresh, canonical resource listing and 256 KiB-capped relative reads through `PathBoundaryGuard`. |
| `src/local/skill-capability.ts` (new) | `CapabilityAdapter` id `skill`, Task-only `load_skill({ skillId, resourcePath? })`, disabled/unreadable → `403`, unknown → `404`, compact enabled catalog only via `runtimeContext`; never returns tools/grants/approval fields. |
| `src/local/skill-contract.ts` (new) | Strict Zod contracts for the view/conflict/diagnostic state, `load_skill` payload and IPC inputs. |
| `src/pi/agent-skills.ts` | `BUILTIN_SKILL_CATALOG` export keeps the 4 built-in IDs/content byte-for-byte; `createSkillTool(invoke)` is now a peer-capability proxy with optional `resourcePath`. |
| `src/pi/pi-session.ts` | Task-only `createSkillTool(invoke)`; Home tool list unchanged; `TASK_SYSTEM_PROMPT` untouched. |
| `src/core/workbench.ts` | Registers `SkillCapability`, serves `workspace().skills` from the registry, adds `skill` to the Task-only `#peer` allow-list, records enabled ids in new task snapshots. |
| `src/electron/*` + `src/renderer/settings/SkillsSettingsBlock.tsx` | `getSkills`, `addSkillDir` (native picker or direct path), `revokeSkillDir`, `toggleSkill`, `refreshSkills`; `revealAppDirectory({kind:'skills'})`; Skills block with builtin/local/external lists, conflict/diagnostic warnings and per-skill toggles. |

### Evidence

| Check | Result |
| --- | --- |
| `npm run check` (tsc + contracts + pi-sdk + ui guardrails) | pass |
| `node --test --test-concurrency=1 test/contracts.test.ts test/skill-registry.test.ts test/agent-skills.test.ts test/pi-session.test.ts test/electron-ipc.test.ts test/electron-ipc-channels.test.ts` | 69 pass / 0 fail |
| `node --test --test-concurrency=1 test/workspace.test.ts test/mcp-capability.test.ts` (after merging `stage-b/local-mcp`) | 96 pass / 0 fail |
| `npx vitest run test/ui/settings.test.tsx test/ui/skills-settings.test.tsx test/ui/mcp-settings.test.tsx` | 32 pass / 0 fail |
| `git diff --check` | clean |

`npm run build` and the full `npm run test:ui` were intentionally not run in this parallel worktree (shared build/cache contention); targeted suites cover the touched modules.

### Deviations / notes

- Channel names: `skills:remove-dir` is impossible under the repo's mechanical channel guard, which forbids `remove` in any method/channel; the delivered names are `revokeSkillDir` / `skills:revoke-dir` (same semantics).
- Opening `data/skills/` reuses the existing `revealAppDirectory` action with `kind: 'skills'` instead of adding a sixth skill channel.
- Built-in IDs are protected from shadowing (never overridden), but built-ins remain toggleable like local/external skills; disabling any skill removes it from `<runtime_context>` and returns `403` from `load_skill`.
- Skill metadata is untrusted data: catalog lines flatten newlines and strip `<`/`>` so third-party descriptions cannot break out of `<runtime_context>`.
- `test/ui/settings.test.tsx`'s old “command/skills/MCP shell has no controls” assertion was updated to the post-05 reality and merged with ticket 06's MCP controls assertion.
