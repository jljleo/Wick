# 02: 按需看屏宿主能力、偏好设置与事件契约

**What to build:** 建立 `src/screen/` 按需看屏宿主模块（独立 `data/screen-settings.json`、可注入 `ScreenOsPort`、内存暂存与按任务落盘管理的 `ScreenCapability` `CapabilityAdapter`），并在 `eventSchema` 向后兼容扩展 `screenAttachments` 事件字段，为 Workbench/IPC 与设置页提供纯净宿主 seam。

**Blocked by:** None (can start immediately)

**Status:** done

**Scope & file ownership:**
- Owned: `src/screen/screen-contract.ts`, `src/screen/screen-preferences.ts`, `src/screen/screen-capability.ts`, `src/storage/domain.ts`（仅向后兼容扩展 `eventSchema`）, `test/screen-capability.test.ts`, `test/agent-store.test.ts`（补充新事件读写用例）
- Untouched: `src/core/workbench.ts`, `src/electron/`, `src/pi/`, `src/renderer/`, SQLite v8 schema (`src/storage/store.ts`)

**Canonical contracts:**
- `src/screen/screen-contract.ts`:
  - `screenSettingsSchema = z.object({ version: z.literal(1), ephemeral: z.boolean() }).strict()`（默认 `{ version: 1, ephemeral: false }`，持久化于 `data/screen-settings.json`，权限 `0o600` 原子写入）。
  - `screenPermissionStatusSchema = z.enum(['granted', 'denied', 'restricted', 'not-determined', 'unknown'])`。
  - `screenWindowSourceSchema = z.object({ id: z.string().min(1).max(300), name: z.string().min(1).max(200), thumbnailDataUrl: z.string().min(1) }).strict()`。
  - `captureScreenInputSchema = z.discriminatedUnion('mode', [z.object({ mode: z.literal('cursor-display') }).strict(), z.object({ mode: z.literal('window'), sourceId: z.string().min(1).max(300) }).strict()])`。
  - `stagedImageSourceSchema = z.enum(['screen', 'window', 'paste', 'drop'])`。
  - `stagedImageViewSchema = z.object({ id: z.uuid(), source: stagedImageSourceSchema, label: z.string().min(1).max(200), mimeType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']), previewDataUrl: z.string().min(1), byteLength: z.number().int().positive() }).strict()`。
  - `stageImageAttachmentInputSchema`（宿主内部校验粘贴 base64 或预解析本地路径文件；单图只校验图片格式/非空/防内存爆炸安全上限如 `32 MiB`，**不设张数上限**）。
  - `ScreenOsPort`：
    - `getPermissionStatus(): ScreenPermissionStatus | Promise<ScreenPermissionStatus>`
    - `openPermissionSettings(): Promise<void>`
    - `listWindows(): Promise<ScreenWindowSource[]>`
    - `captureCursorDisplay(): Promise<{ label: string; png: Buffer }>`
    - `captureWindow(sourceId: string): Promise<{ label: string; png: Buffer }>`
- `src/storage/domain.ts`:
  - `screenAttachmentEventItemSchema = z.object({ id: z.uuid(), source: z.enum(['screen', 'window', 'paste', 'drop']), label: z.string().min(1).max(200), mimeType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']), path: z.string().min(1).max(1000).refine(safeRelativePath).nullable(), ephemeral: z.boolean() }).strict()`。
  - `eventSchema` 新增可选字段 `screenAttachments: z.array(screenAttachmentEventItemSchema).min(1).optional()`（历史事件不含该字段时仍 100% 通过校验）。
- `src/screen/screen-capability.ts`:
  - `ScreenCapability` 实现 `CapabilityAdapter`（`id = 'screen'`）：
    - 维护内存暂存池（`stageCapture(input)`、`stageRawImage(input)`、`discard(id)`、`listStaged()`、`consumeForRun(run, ids, { ephemeral })`、`restoreOnAbort` / `commit`）；
    - 注意：在 **确认消费前绝不落盘**；未消费的暂存图调用 `discard(id)` 立即从内存清除；
    - 当 `consumeForRun` 收到 `ephemeral: false` 时，为每张图写入所属任务目录 `screen-<uuid>.<ext>`（`0o600`），返回 `{ images: PromptImage[], event: AgentEvent }`；当 `ephemeral: true` 时不写任何文件，返回 `{ images: PromptImage[], event: AgentEvent }`（事件中每条记录 `path: null, ephemeral: true`）；
    - `resolveArtifactPath({ session, event, path })`：仅当 `event.screenAttachments` 包含匹配 `path`（非 `null`）且文件在 `session.directory` 内（无符号链接逃逸、`realpath` 归属正确、匹配图片魔数且 `<= 20 MiB`）时返回绝对路径，否则返回 `null` 或抛 `403 UserError`；
    - `isOutcomeUncertain` 返回 `false`（纯感知上下文不触发未核实外部副作用标记）；`cleanupSession` 可按需释放与该任务关联的瞬态缓存。

**Acceptance criteria:**
- [x] `ScreenPreferences` 在损坏或缺失 `data/screen-settings.json` 时行为安全明确（缺失返回默认 `{ version: 1, ephemeral: false }`，首次写入权限 `0o600`，损坏抛明确 `UserError` 而不静默覆盖）。
- [x] `ScreenCapability` 支持连续暂存多张（`>= 5`）屏幕/窗口/粘贴/拖入图片、`discard(id)` 即时从内存移除、不存在的 `id` 抛 `404/400 UserError`。
- [x] `ephemeral: false` 时正确在 `session.directory` 落盘图片并通过 `resolveArtifactPath` 校验；路径穿越（`..`）、伪造文件头或跨事件/跨任务读取被 `403` 拒绝。
- [x] `ephemeral: true` 时磁盘产生零图片文件，生成的 `screenAttachments` 事件每项 `path === null` 且 `ephemeral === true`。
- [x] `eventSchema` 对历史无 `screenAttachments` 行向后兼容，对非法路径或额外未知字段严格 `.strict()` 拒绝。
- [x] Verification commands pass: `npm run check && node --test test/screen-capability.test.ts test/agent-store.test.ts`
