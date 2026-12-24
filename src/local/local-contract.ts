import { z } from 'zod';
import type { StagedImageView } from '../screen/screen-contract.ts';

/** Capability id for the main-process local file sandbox (Stage B tickets 02–03). */
export const LOCAL_FILES_CAPABILITY_ID = 'local_files' as const;
/** One message may attach at most this many local files or directories. */
export const MAX_FILE_CONTEXTS = 20;
/** `fs_read` returns at most this much text per call. */
export const MAX_READ_BYTES = 256 * 1024;
/** `fs_read` returns at most this many lines per call. */
export const MAX_READ_LINES = 500;

export const fileContextScopeSchema = z.enum(['companion', 'workbench', 'task']);
export type FileContextScope = z.infer<typeof fileContextScopeSchema>;

/** A Folder Grant approval exposes the scope choices shared by directory listing and writes. */
export type LocalFileApprovalRequest = {
  actionSummary: string;
  targetApp: string;
  riskReason: string;
  detailLines?: string[];
  grantScopeOptions?: Array<'task' | 'persistent'>;
};
export type LocalFileApprovalDecision = {
  approved: boolean;
  cancelled?: boolean;
  reason?: string;
  grantScope?: 'task' | 'persistent';
};

export const fileContextKindSchema = z.enum(['file', 'directory']);
export type FileContextKind = z.infer<typeof fileContextKindSchema>;

/** Renderer-facing snapshot of one staged Context; canonical paths stay host-side. */
export const stagedFileContextViewSchema = z.object({
  id: z.uuid(),
  label: z.string().min(1).max(200),
  kind: fileContextKindSchema,
  byteSize: z.number().int().nonnegative().optional(),
}).strict();
export type StagedFileContextView = z.infer<typeof stagedFileContextViewSchema>;

export const rejectedFileContextSchema = z.object({
  path: z.string().min(1).max(2000),
  reason: z.string().min(1).max(300),
}).strict();
export type RejectedFileContext = z.infer<typeof rejectedFileContextSchema>;

export const stagedFileContextResultSchema = z.object({
  items: z.array(stagedFileContextViewSchema),
  rejected: z.array(rejectedFileContextSchema),
}).strict();
export type StagedFileContextResult = z.infer<typeof stagedFileContextResultSchema>;

const scopeRefine = (input: { scope: FileContextScope; taskId?: string }, context: z.RefinementCtx) => {
  if (input.scope === 'task' && !input.taskId) {
    context.addIssue({ code: 'custom', path: ['taskId'], message: '任务范围的本地文件必须指定任务。' });
  }
  if (input.scope !== 'task' && input.taskId) {
    context.addIssue({ code: 'custom', path: ['taskId'], message: '只有任务范围的本地文件可以指定任务。' });
  }
};

export const stageFileContextInputSchema = z.object({
  scope: fileContextScopeSchema,
  taskId: z.uuid().optional(),
  paths: z.array(z.string().min(1).max(2000)).min(1).max(MAX_FILE_CONTEXTS),
}).strict().superRefine(scopeRefine);
export type StageFileContextInput = z.infer<typeof stageFileContextInputSchema>;

export const pickLocalFilesInputSchema = z.object({
  scope: fileContextScopeSchema,
  taskId: z.uuid().optional(),
  mode: z.enum(['file', 'directory']),
}).strict().superRefine(scopeRefine);
export type PickLocalFilesInput = z.infer<typeof pickLocalFilesInputSchema>;
export type PickLocalFilesResult = StagedFileContextResult & { images?: StagedImageView[] };

export const discardFileContextInputSchema = z.object({ id: z.uuid() }).strict();
export type DiscardFileContextInput = z.infer<typeof discardFileContextInputSchema>;

/** Re-scope already-validated staged Context ids (island handoff → workbench/task). */
export const adoptFileContextInputSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(MAX_FILE_CONTEXTS),
  discardIds: z.array(z.uuid()).max(MAX_FILE_CONTEXTS).optional(),
  scope: fileContextScopeSchema,
  taskId: z.uuid().optional(),
}).strict().superRefine(scopeRefine);
export type AdoptFileContextInput = z.infer<typeof adoptFileContextInputSchema>;

/** Redacted attachment evidence persisted on the Run that consumed the Context. */
export const fileContextEventItemSchema = z.object({
  id: z.uuid(),
  label: z.string().min(1).max(200),
  kind: fileContextKindSchema,
}).strict();
export const fileContextEventSchema = z.object({
  items: z.array(fileContextEventItemSchema).min(1).max(MAX_FILE_CONTEXTS),
}).strict();
export type FileContextEvent = z.infer<typeof fileContextEventSchema>;

/** One finished local file tool action; artifact paths stay relative to the task root. */
export const localFileActionSchema = z.object({
  action: z.enum(['list', 'read', 'search', 'write', 'edit', 'move', 'trash', 'restore']),
  outcome: z.enum(['completed', 'failed']),
  /** `artifact` paths are task-relative; `grant` paths are canonical and stay user-visible. */
  scope: z.enum(['artifact', 'grant']).optional(),
  path: z.string().min(1).max(1000).refine(value =>
    !value.startsWith('/') && !value.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(value)
      && !value.split(/[\\/]/).includes('..'), '本地文件动作路径必须是受管目录内的相对路径。').optional(),
  absolutePath: z.string().min(1).max(2000).optional(),
  /** First-overwrite snapshot identity, stable per task and canonical path. */
  backupId: z.string().min(8).max(64).optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  summary: z.string().max(1000),
  code: z.string().max(100).optional(),
}).strict();
export type LocalFileAction = z.infer<typeof localFileActionSchema>;

export const externalSkillDirSchema = z.object({
  id: z.uuid(),
  path: z.string().min(1).max(2000),
  addedAt: z.string().min(1).max(100),
}).strict();

export const folderGrantSchema = z.object({
  id: z.uuid(),
  path: z.string().min(1).max(2000),
  addedAt: z.string().min(1).max(100),
}).strict();
export type FolderGrant = z.infer<typeof folderGrantSchema>;

/** Renderer-facing, secret-free local capability snapshot. */
export const localCapabilitiesStateSchema = z.object({
  artifactRoot: z.string().min(1).max(2000),
  folderGrants: z.array(folderGrantSchema).max(200),
  commandsEnabled: z.boolean(),
  externalSkillDirs: z.array(externalSkillDirSchema).max(100),
}).strict();
export type LocalCapabilitiesState = z.infer<typeof localCapabilitiesStateSchema>;

export const addFolderGrantInputSchema = z.object({
  /** Omitted when the settings page asks the host to open the native directory picker. */
  path: z.string().min(1).max(2000).optional(),
}).strict();
export type AddFolderGrantInput = z.infer<typeof addFolderGrantInputSchema>;

export const revokeFolderGrantInputSchema = z.object({ grantId: z.uuid() }).strict();
export type RevokeFolderGrantInput = z.infer<typeof revokeFolderGrantInputSchema>;

/** Overwrite snapshot metadata written next to the original bytes. */
export const fileBackupSchema = z.object({
  backupId: z.string().min(8).max(64),
  canonicalPath: z.string().min(1).max(2000),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: z.string().min(1).max(100),
  restoredAt: z.string().min(1).max(100).optional(),
}).strict();
export type FileBackup = z.infer<typeof fileBackupSchema>;

export const restoreFileBackupInputSchema = z.object({
  taskId: z.uuid(),
  backupId: z.string().min(8).max(64),
}).strict();
export type RestoreFileBackupInput = z.infer<typeof restoreFileBackupInputSchema>;

export const restoreFileBackupResultSchema = z.object({
  path: z.string().min(1).max(2000),
  sizeBytes: z.number().int().nonnegative(),
  restoredAt: z.string().min(1).max(100),
}).strict();
export type RestoreFileBackupResult = z.infer<typeof restoreFileBackupResultSchema>;

export const revealLocalPathInputSchema = z.object({
  taskId: z.uuid().optional(),
  path: z.string().min(1).max(2000),
  /** `reveal` selects in Finder; `open` hands the file to the default app as a Quick Look substitute. */
  mode: z.enum(['reveal', 'open']).optional(),
}).strict();
export type RevealLocalPathInput = z.infer<typeof revealLocalPathInputSchema>;

export const MAX_AUTO_BACKUP_BYTES = 50 * 1024 * 1024;

const folderGrantRefSchema = folderGrantSchema;

export const localCapabilitiesSettingsSchema = z.object({
  version: z.literal(1),
  folderGrants: z.array(folderGrantRefSchema).max(200),
  commandsEnabled: z.boolean(),
  externalSkillDirs: z.array(externalSkillDirSchema).max(100),
  disabledSkillIds: z.array(z.string().trim().min(1).max(100)).max(500),
}).strict();
export type LocalCapabilitiesSettings = z.infer<typeof localCapabilitiesSettingsSchema>;

/** Patch shape without defaults, so one field never silently rewrites the others. */
export const localCapabilitiesSettingsPatchSchema = z.object({
  folderGrants: z.array(folderGrantRefSchema).max(200).optional(),
  commandsEnabled: z.boolean().optional(),
  externalSkillDirs: z.array(externalSkillDirSchema).max(100).optional(),
  disabledSkillIds: z.array(z.string().trim().min(1).max(100)).max(500).optional(),
}).strict();
export type LocalCapabilitiesSettingsPatch = z.infer<typeof localCapabilitiesSettingsPatchSchema>;


export const DEFAULT_LOCAL_CAPABILITIES_SETTINGS: LocalCapabilitiesSettings = {
  version: 1,
  folderGrants: [],
  commandsEnabled: true,
  externalSkillDirs: [],
  disabledSkillIds: [],
};

const pathArgument = z.string().min(1).max(2000);

export const fsListActionSchema = z.object({
  name: z.literal('fs_list'),
  path: pathArgument.optional(),
  depth: z.number().int().min(1).max(3).optional(),
}).strict();

export const fsReadActionSchema = z.object({
  name: z.literal('fs_read'),
  path: pathArgument,
  offsetLine: z.number().int().min(1).optional(),
  limitLines: z.number().int().min(1).max(MAX_READ_LINES).optional(),
}).strict();

export const fsSearchActionSchema = z.object({
  name: z.literal('fs_search'),
  query: z.string().trim().min(1).max(500),
  path: pathArgument.optional(),
  maxResults: z.number().int().min(1).max(200).optional(),
}).strict();

export const fsWriteActionSchema = z.object({
  name: z.literal('fs_write'),
  path: pathArgument,
  content: z.string().max(1_000_000),
  overwrite: z.boolean().optional(),
}).strict();

export const fsEditActionSchema = z.object({
  name: z.literal('fs_edit'),
  path: pathArgument,
  oldText: z.string().min(1).max(20_000),
  newText: z.string().max(200_000),
  replaceAll: z.boolean().optional(),
}).strict();

export const fsMoveActionSchema = z.object({
  name: z.literal('fs_move'),
  from: pathArgument,
  to: pathArgument,
}).strict();

/** Trash is always per-action Approval and goes through the injected OS Trash port. */
export const fsTrashActionSchema = z.object({
  name: z.literal('fs_trash'),
  path: pathArgument,
}).strict();

export const localFileToolActionSchema = z.discriminatedUnion('name', [
  fsListActionSchema,
  fsReadActionSchema,
  fsSearchActionSchema,
  fsWriteActionSchema,
  fsEditActionSchema,
  fsMoveActionSchema,
  fsTrashActionSchema,
]);
export type LocalFileToolAction = z.infer<typeof localFileToolActionSchema>;

export const LOCAL_FILE_READ_TOOL_IDS = ['fs_list', 'fs_read', 'fs_search'] as const;
export const LOCAL_FILE_WRITE_TOOL_IDS = ['fs_write', 'fs_edit', 'fs_move', 'fs_trash'] as const;
export const LOCAL_FILE_TOOL_IDS = [...LOCAL_FILE_READ_TOOL_IDS, ...LOCAL_FILE_WRITE_TOOL_IDS] as const;
export type LocalFileToolId = (typeof LOCAL_FILE_TOOL_IDS)[number];
