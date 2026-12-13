import { z } from 'zod';

/** Capability id for the main-process dynamic Skill registry (Stage B ticket 05). */
export const SKILL_CAPABILITY_ID = 'skill' as const;
/** `load_skill` returns at most this much text for one optional resource file. */
export const MAX_SKILL_RESOURCE_BYTES = 256 * 1024;
/** `name` / `description` bounds pinned by the SKILL.md contract. */
export const MAX_SKILL_NAME_CHARS = 100;
export const MAX_SKILL_DESCRIPTION_CHARS = 400;
/** Directory slug (also the default id) accepts lowercase ASCII plus `-`/`_`. */
export const SKILL_ID_PATTERN = /^[a-z0-9][a-z0-9-_]{0,79}$/;
/** Runtime-context catalog stays compact so it cannot evict other context lines. */
export const MAX_SKILL_CATALOG_CHARS = 2800;

export const skillSourceSchema = z.enum(['builtin', 'local', 'external']);
export type SkillSource = z.infer<typeof skillSourceSchema>;

export const dynamicSkillViewSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(MAX_SKILL_NAME_CHARS),
  description: z.string().min(1).max(MAX_SKILL_DESCRIPTION_CHARS),
  source: skillSourceSchema,
  enabled: z.boolean(),
}).strict();
export type DynamicSkillView = z.infer<typeof dynamicSkillViewSchema>;

export const skillConflictSchema = z.object({
  skillId: z.string().min(1).max(100),
  keptSource: skillSourceSchema,
  keptPath: z.string().min(1).max(2000),
  skippedPath: z.string().min(1).max(2000),
}).strict();
export type SkillConflict = z.infer<typeof skillConflictSchema>;

export const skillDiagnosticSchema = z.object({
  path: z.string().min(1).max(2000),
  message: z.string().min(1).max(300),
}).strict();
export type SkillDiagnostic = z.infer<typeof skillDiagnosticSchema>;

export const externalSkillDirSchema = z.object({
  id: z.uuid(),
  path: z.string().min(1).max(2000),
  addedAt: z.string().min(1).max(100),
}).strict();
export type ExternalSkillDir = z.infer<typeof externalSkillDirSchema>;

export const skillsStateSchema = z.object({
  skills: z.array(dynamicSkillViewSchema).max(1000),
  externalDirs: z.array(externalSkillDirSchema).max(100),
  conflicts: z.array(skillConflictSchema).max(1000),
  diagnostics: z.array(skillDiagnosticSchema).max(1000),
  localSkillsDir: z.string().min(1).max(2000),
}).strict();
export type SkillsState = z.infer<typeof skillsStateSchema>;

/** `load_skill` tool payload; host-owned fields are never accepted from the model. */
export const loadSkillActionSchema = z.object({
  skillId: z.string().trim().min(1).max(100),
  resourcePath: z.string().trim().min(1).max(500).optional(),
}).strict();
export type LoadSkillAction = z.infer<typeof loadSkillActionSchema>;

export const addSkillDirInputSchema = z.object({
  path: z.string().trim().min(1).max(2000).optional(),
}).strict();
export type AddSkillDirInput = z.infer<typeof addSkillDirInputSchema>;

export const revokeSkillDirInputSchema = z.object({ dirId: z.uuid() }).strict();
export type RevokeSkillDirInput = z.infer<typeof revokeSkillDirInputSchema>;

export const toggleSkillInputSchema = z.object({
  skillId: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
}).strict();
export type ToggleSkillInput = z.infer<typeof toggleSkillInputSchema>;
