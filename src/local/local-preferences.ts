import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../storage/domain.ts';
import {
  DEFAULT_LOCAL_CAPABILITIES_SETTINGS,
  localCapabilitiesSettingsPatchSchema,
  localCapabilitiesSettingsSchema,
  type LocalCapabilitiesSettings,
  type LocalCapabilitiesSettingsPatch,
} from './local-contract.ts';

function cloneDefaults(): LocalCapabilitiesSettings {
  return structuredClone(DEFAULT_LOCAL_CAPABILITIES_SETTINGS);
}

/**
 * `data/local-capabilities.json`: `0o600` same-directory temp + rename. A corrupt file is preserved
 * untouched and reported, never silently replaced with defaults.
 */
export class LocalCapabilitiesPreferences {
  readonly #directory: string;
  readonly #file: string;
  /** Serialises read-modify-write so concurrent patches cannot overwrite each other. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#directory = dataDirectory;
    this.#file = join(dataDirectory, 'local-capabilities.json');
  }

  async load(): Promise<LocalCapabilitiesSettings> {
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return cloneDefaults();
      throw new UserError('本地能力设置读取失败，原文件已保留。', 500);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new UserError('本地能力设置文件无效，原文件已保留。', 500);
    }
    const result = localCapabilitiesSettingsSchema.safeParse(parsed);
    if (!result.success) throw new UserError('本地能力设置文件无效，原文件已保留。', 500);
    return result.data;
  }

  set(patch: LocalCapabilitiesSettingsPatch): Promise<LocalCapabilitiesSettings> {
    const next = this.#writes
      .catch(() => {})
      .then(async () => {
        const parsedPatch = localCapabilitiesSettingsPatchSchema.safeParse(patch);
        if (!parsedPatch.success) throw new UserError('本地能力设置无效。', 400);
        const current = await this.load();
        const merged = Object.fromEntries(
          Object.entries({ ...current, ...parsedPatch.data }).filter(([, value]) => value !== undefined),
        );
        const settings = localCapabilitiesSettingsSchema.parse(merged);
        await this.#write(settings);
        return settings;
      });
    this.#writes = next.then(() => {}, () => {});
    return next;
  }

  async #write(settings: LocalCapabilitiesSettings) {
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
