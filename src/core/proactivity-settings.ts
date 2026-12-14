import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';

export const proactivityTierSchema = z.enum(['A', 'B']);
export type ProactivityTier = z.infer<typeof proactivityTierSchema>;

const mcpSourceShape = {
  id: z.string().trim().min(1).max(80),
  serverId: z.string().trim().min(1).max(120),
  toolName: z.string().trim().min(1).max(160),
  arguments: z.record(z.string().max(120), z.unknown()),
  category: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  pollIntervalMinutes: z.number().int().min(15).max(1440).default(30),
} as const;

/** One read-only MCP tool binding; the adapter (ticket 04) enforces readOnlyHint/trust separately. */
export const mcpProactiveSourceConfigSchema = z.object(mcpSourceShape).strict();
export type McpProactiveSourceConfig = z.infer<typeof mcpProactiveSourceConfigSchema>;

const sourceToggleShape = {
  internalTasks: z.boolean(),
  commitments: z.boolean(),
  dreamerCandidates: z.boolean(),
  externalMcp: z.boolean(),
} as const;

export const proactivitySourceTogglesSchema = z.object(sourceToggleShape).strict();
export type ProactivitySourceToggles = z.infer<typeof proactivitySourceTogglesSchema>;

const DEFAULT_SOURCES: ProactivitySourceToggles = {
  internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: false,
};

export const proactivitySettingsSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean().default(true),
  tier: proactivityTierSchema.default('A'),
  sources: proactivitySourceTogglesSchema.default(DEFAULT_SOURCES),
  maxGateCallsPerDay: z.number().int().min(0).max(100).default(12),
  mcpSources: z.array(mcpProactiveSourceConfigSchema).max(10).default([]),
}).strict();
export type ProactivitySettings = z.infer<typeof proactivitySettingsSchema>;

/**
 * Defaults-free patch shape (same reason as cognition settings): filling omitted keys from
 * `.default()` would silently reset every other toggle on a one-field update.
 */
export const proactivitySettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  tier: proactivityTierSchema.optional(),
  sources: z.object(sourceToggleShape).partial().strict().optional(),
  maxGateCallsPerDay: z.number().int().min(0).max(100).optional(),
  mcpSources: z.array(mcpProactiveSourceConfigSchema).max(10).optional(),
}).strict();
export type ProactivitySettingsPatch = z.infer<typeof proactivitySettingsPatchSchema>;

export const DEFAULT_PROACTIVITY_SETTINGS: ProactivitySettings = proactivitySettingsSchema.parse({ version: 1 });

/** Tier A is the calm profile: external/Dreamer sources only become effective in tier B. */
export function effectiveSourceToggles(settings: ProactivitySettings): ProactivitySourceToggles {
  const extended = settings.tier === 'B';
  return {
    internalTasks: settings.sources.internalTasks,
    commitments: settings.sources.commitments,
    dreamerCandidates: extended && settings.sources.dreamerCandidates,
    externalMcp: extended && settings.sources.externalMcp,
  };
}

function invalidSettings(patch: unknown): ProactivitySettingsPatch {
  const result = proactivitySettingsPatchSchema.safeParse(patch);
  if (result.success) return result.data;
  const detail = result.error.issues
    .map(issue => `${issue.path.length ? issue.path.join('.') : '设置'} ${issue.message}`)
    .join('；');
  throw new UserError(`主动提醒设置无效：${detail}`, 400);
}

/** `data/proactivity-settings.json`: `0o600` atomic replace, corrupt files are never overwritten. */
export class ProactivityPreferences {
  readonly #directory: string;
  readonly #file: string;
  /** Serialises read-modify-write so concurrent patches cannot overwrite each other. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#directory = dataDirectory;
    this.#file = join(dataDirectory, 'proactivity-settings.json');
  }

  async load(): Promise<ProactivitySettings> {
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_PROACTIVITY_SETTINGS };
      throw new UserError('主动提醒设置读取失败，原文件已保留。', 500);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new UserError('主动提醒设置文件无效，原文件已保留。', 500);
    }
    const result = proactivitySettingsSchema.safeParse(parsed);
    if (!result.success) throw new UserError('主动提醒设置文件无效，原文件已保留。', 500);
    return result.data;
  }

  set(patch: ProactivitySettingsPatch): Promise<ProactivitySettings> {
    const next = this.#writes
      .catch(() => {})
      .then(async () => {
        const parsedPatch = invalidSettings(patch);
        const current = await this.load();
        const merged = Object.fromEntries(
          Object.entries({
            ...current,
            ...parsedPatch,
            sources: parsedPatch.sources
              ? Object.fromEntries(Object.entries({ ...current.sources, ...parsedPatch.sources })
                .filter(([, value]) => value !== undefined))
              : current.sources,
          }).filter(([, value]) => value !== undefined),
        );
        const settings = proactivitySettingsSchema.parse(merged);
        await this.#write(settings);
        return settings;
      });
    this.#writes = next.then(() => {}, () => {});
    return next;
  }

  async #write(settings: ProactivitySettings) {
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    try {
      await rename(temporary, this.#file);
    } catch (renameError) {
      await unlink(temporary).catch(() => {});
      throw renameError;
    }
  }
}
