import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import { piModelSelectionSchema } from '../pi/pi-contract.ts';

const cognitionFieldShape = {
  enabled: z.boolean(),
  dreamerEnabled: z.boolean(),
  idleThresholdMinutes: z.number().int().min(3).max(60),
  maxDreamsPerDay: z.number().int().min(1).max(6),
  allowOnBattery: z.boolean(),
  dreamerModel: piModelSelectionSchema.nullable(),
} as const;

export const cognitionSettingsSchema = z.object({
  version: z.literal(1),
  enabled: cognitionFieldShape.enabled.default(true),
  dreamerEnabled: cognitionFieldShape.dreamerEnabled.default(true),
  idleThresholdMinutes: cognitionFieldShape.idleThresholdMinutes.default(10),
  maxDreamsPerDay: cognitionFieldShape.maxDreamsPerDay.default(2),
  allowOnBattery: cognitionFieldShape.allowOnBattery.default(false),
  /** null keeps the current global main model; a selection pins the Dreamer only. */
  dreamerModel: cognitionFieldShape.dreamerModel.default(null),
}).strict();
export type CognitionSettings = z.infer<typeof cognitionSettingsSchema>;

/**
 * Built from the defaults-free shape on purpose: `.partial()` over `.default()` fields would fill
 * omitted keys with defaults and silently reset every other setting on a one-field patch.
 */
export const cognitionSettingsPatchSchema = z.object(cognitionFieldShape).partial().strict();
export type CognitionSettingsPatch = z.infer<typeof cognitionSettingsPatchSchema>;

export const DEFAULT_COGNITION_SETTINGS: CognitionSettings = cognitionSettingsSchema.parse({ version: 1 });

function invalidSettings(patch: unknown): CognitionSettingsPatch {
  const result = cognitionSettingsPatchSchema.safeParse(patch);
  if (result.success) return result.data;
  const detail = result.error.issues
    .map(issue => `${issue.path.length ? issue.path.join('.') : '设置'} ${issue.message}`)
    .join('；');
  throw new UserError(`认知设置无效：${detail}`, 400);
}

/** `data/cognition-settings.json`: `0o600` atomic replace, corrupt files are never overwritten. */
export class CognitionPreferences {
  readonly #directory: string;
  readonly #file: string;
  /** Serialises read-modify-write so concurrent patches cannot overwrite each other. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#directory = dataDirectory;
    this.#file = join(dataDirectory, 'cognition-settings.json');
  }

  async load(): Promise<CognitionSettings> {
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_COGNITION_SETTINGS };
      throw new UserError('认知设置读取失败，原文件已保留。', 500);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new UserError('认知设置文件无效，原文件已保留。', 500);
    }
    const result = cognitionSettingsSchema.safeParse(parsed);
    if (!result.success) throw new UserError('认知设置文件无效，原文件已保留。', 500);
    return result.data;
  }

  set(patch: CognitionSettingsPatch): Promise<CognitionSettings> {
    const next = this.#writes
      .catch(() => {})
      .then(async () => {
        const parsedPatch = invalidSettings(patch);
        const current = await this.load();
        const merged = Object.fromEntries(
          Object.entries({ ...current, ...parsedPatch }).filter(([, value]) => value !== undefined),
        );
        const settings = cognitionSettingsSchema.parse(merged);
        await this.#write(settings);
        return settings;
      });
    this.#writes = next.then(() => {}, () => {});
    return next;
  }

  async #write(settings: CognitionSettings) {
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
