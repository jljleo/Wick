# 03: `Folder Grant` 写授权、覆写前快照恢复、废纸篓审批与「本地文件与授权」设置页

**What to build:** 打通用户本地目录受控读写闭环：支持在「本地文件与授权」设置页管理长期 `Folder Grant` 及在 `Task` 运行期按需申请「仅本次任务 / 长期授权」`Approval`；已授权目录内首次修改既有文件前自动保存不可写改前快照支持一键恢复；任何删除强制经逐次 `Approval` 移入系统废纸篓；同步升级 `ArtifactGallery` 为统一 `Artifact` 交付与恢复视图。

**Blocked by:** `02: 只读本地文件 Context 拖拽透传与受管 Artifact 目录`

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned files**:
  - `src/local/local-file-capability.ts`（扩展 `Folder Grant` 运行期内存表 + 持久池查询、运行期 `Folder Grant` `Approval`、路径级并发写锁 `PathWriteLock`、`data/backups/<taskId>/` ≤ 50 MiB 首次覆写前快照与一键还原、`fs_trash` 逐次审批走 `HostOs.trashItem`）
  - `src/local/local-contract.ts`（新增 `FolderGrant`、覆写备份清单与恢复 IPC 入参/出参 schema）
  - `src/core/workbench.ts`（`deleteTask` 同步隔离区清理 `data/backups/<taskId>/` 且绝不删除或回滚 `Folder Grant` 真实文件；任务结束/重启清理仅本次任务的内存 `Folder Grant`）
  - `src/electron/{contract,ipc-manifest,ipc-actions,host-app}.ts`（新增 `getLocalCapabilitiesState`、`addFolderGrant`、`revokeFolderGrant`、`revealLocalPath`、`restoreFileBackup` 等 IPC）
  - `src/renderer/settings/LocalFilesSettingsSection.tsx`（新建，替换 `SettingsView.tsx` 中 `local-files` 的 `UpcomingCapabilitySection` 占位）
  - `src/renderer/workbench/ArtifactGallery.tsx` & `src/renderer/lib/event-artifacts.ts`（升级为统一 `Artifact` 面板：截图 + 新建 `Artifact` 文件 + 已修改 `Folder Grant` 文件，带「在访达中显示」「快速预览」及「恢复改前版本」按钮）
  - 对应单测与 UI 测试（`test/local-folder-grant.test.ts`、`test/ui/local-files-settings.test.tsx`、`test/ui/artifact-gallery.test.tsx`）
- **Untouched areas**: 不触碰受控命令（归票 `04`）、动态 `Skill`（归票 `05`）或 `MCP Server`（归票 `06`）；不修改 SQLite schema。

**Canonical contracts (when shared across tickets):**
- `LocalFileCapability` 暴露给 `04`（`CommandCapability`）复用的只读边界查询接口：
  - `resolveTaskBoundaries(taskId: string, sessionId: string): Promise<{ artifactDir: string; writableGrants: string[]; readableContexts: string[] }>`（全部为规范化 `realpath`）
  - `withPathWriteLock<T>(canonicalPath: string, fn: () => Promise<T>): Promise<T>`
- 覆写前备份不变量：
  - 存储根目录：`data/backups/<taskId>/`（在 `PathBoundaryGuard` 中列为绝对硬禁路径，模型与受控命令不可读不可写）。
  - 备份阈值：`MAX_AUTO_BACKUP_BYTES = 50 * 1024 * 1024`（50 MiB）。
  - 粒度：同一 `(taskId, canonicalPath)` 仅在首次修改前保存 1 份原始副本，并记录元数据（`backupId`, `canonicalPath`, `sizeBytes`, `createdAt`, `restoredAt?`）；同任务后续编辑不再覆盖首份原始快照。
- IPC 通道（全部 Zod `.strict()`）：
  - `local:get-state` → 返回受管 `Artifact` 根目录、持久 `Folder Grant` 列表、命令总开关、外部 `Skill` 目录等脱敏快照
  - `local:add-folder-grant`（支持原生目录选取或测试直传路径）→ 经 `assertGrantableRoot` + `assertNotHardBlocked` 校验后持久化
  - `local:revoke-folder-grant`（`{ grantId }`）
  - `local:restore-backup`（`{ taskId, backupId }`）→ 校验 `taskId` 归属与目标路径仍在有效边界内后原子覆盖还原并记录恢复事件
  - `local:reveal-path`（`{ taskId?, path }`）→ 仅允许打开受管目录、已登记 `Artifact` 或有效 `Folder Grant`

## Implementation Notes

| Acceptance criterion | Evidence |
| --- | --- |
| 过宽根目录 400；授权子目录内 `.env` / `~/.ssh` 符号链接 403 | `test/local-folder-grant.test.ts`「长期 Folder Grant 拒绝过宽根目录…」「运行期申请过宽目录…」「授权子目录后 .env 与指向 ~/.ssh 的符号链接仍被 403 硬阻断」；`test/electron-ipc.test.ts` Stage B local IPC 路由断言 |
| 未授权写入弹 Folder Grant 审批，默认任务范围；任务结束/重启失效；拒绝不杀任务 | `test/local-folder-grant.test.ts`「运行期 Folder Grant 审批默认仅本次任务…」「批准长期授权后…跨实例生效」；`test/workspace.test.ts`「Task 写未授权目录触发 Folder Grant 审批…」「recover 清空任务级 Folder Grant…」 |
| ≤50 MiB 连续修改 3 次只留 1 份首版备份；一键恢复精确还原；`data/backups/` 对模型 403 | `test/local-folder-grant.test.ts`「首次覆写只备份一份原始副本…」；`test/workspace.test.ts`「Folder Grant 覆写只保留首份备份…」 |
| >50 MiB 覆写降级为逐次审批，拒绝保持字节不变 | `test/local-folder-grant.test.ts`「超过 50 MiB 的覆写降级为逐次审批…」 |
| `fs_trash` 始终逐次审批且只经注入的 `trashItem`；删除任务只清受管目录 | `test/local-folder-grant.test.ts`「fs_trash 始终逐次审批…」「受管产物内的 fs_trash…」；`test/workspace.test.ts`「删除任务只清受管备份」断言 + `recover 按 artifact-/backup- 标签还原」 |
| 设置页替换占位；产物面板统一截图/新文件/授权修改并可恢复 | `test/ui/local-files-settings.test.tsx`；`test/ui/artifact-gallery.test.tsx`；`test/ui/settings.test.tsx` 更新占位断言 |
| 契约与 IPC 校验 | `test/contracts.test.ts`（`localFileAction` trash/restore/scope 严格校验）；`test/electron-ipc-channels.test.ts`（88 方法/通道）；`test/electron-ipc.test.ts`（`.strict()` 拒绝与 400/404/403 透传） |

Verification: `npm run check`; `node --test --test-concurrency=1 test/contracts.test.ts test/local-folder-grant.test.ts test/local-file-capability.test.ts test/electron-ipc.test.ts`; targeted `npx vitest run` for the settings/gallery/task-detail suites; `git diff --check`.

## Acceptance Criteria

- [ ] 通过 `local:add-folder-grant` 或运行期 `Approval` 尝试授权 `/`、`/Users`、`~`、`/System`、`/Library`、`/Applications` 或 WALLA `data/` 均被 `400 UserError` 拒绝；授权具体子目录（如临时目录 `~/Projects/demo`）成功后，其内部的 `.env` 或指向 `~/.ssh` 的符号链接仍被 `403 UserError` 二次拦截。
- [ ] `Task` 执行 `fs_write`/`fs_edit`/`fs_move` 目标落入未授权目录时，不静默失败而是通过 `InterventionCoordinator.awaitApproval` 弹出 `Folder Grant` 审批（带 `grantScopeOptions: ['task', 'persistent']`）：
  - 用户批准「仅本次任务」：本次及该任务后续写入免批放行，任务结束或应用重启后授权失效（不再出现在持久化配置中）；
  - 用户批准「长期授权」：写入 `data/local-capabilities.json` 并跨重启生效，直到在设置页撤销；
  - 用户拒绝：工具返回明确拒绝错误且不杀死整个 `Task`。
- [ ] 对已授权 `Folder Grant` 内既有文件（≤ 50 MiB）连续修改 3 次时：不弹窗审批，且 `data/backups/<taskId>/` 中仅保存第 1 次修改前的原始副本；调用 `local:restore-backup` 后文件内容精确恢复到第 1 次修改前状态；模型尝试 `fs_read`/`fs_write` 访问 `data/backups/` 直接返回 `403`。
- [ ] 对已授权 `Folder Grant` 内超过 50 MiB 的既有文件执行覆写时，自动降级为逐次 `Approval`（`detailLines` 明示「文件超过 50 MiB，无法自动备份，覆写不可一键恢复」），拒绝后原文件保持字节不变。
- [ ] `fs_trash` 无论目标在 `Folder Grant` 还是其他目录，一律触发逐次 `Approval` 并通过 `HostOs.trashItem` 移入废纸篓，从不直接调用 `rm`/`unlink`；删除 `Task` 仅清理 `data/artifacts/<taskId>/` 与 `data/backups/<taskId>/`，用户在 `Folder Grant` 内生成或修改的真实文件保持原样。
- [ ] `LocalFilesSettingsSection` 完整替换 `local-files` 占位页（扁平无嵌套卡片、支持添加/访达打开/撤销 `Folder Grant` 与查看默认 `Artifact` 目录）；`ArtifactGallery` 同时展示截图、受管新文件与已修改授权文件，已备份修改项显示可点击的「恢复改前版本」并有清晰反馈。
- [ ] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui`
  - `node --test test/contracts.test.ts test/local-folder-grant.test.ts test/local-file-capability.test.ts test/electron-ipc.test.ts`
