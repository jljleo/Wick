import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../storage/domain.ts';
import { screenSettingsSchema, screenSettingsV1Schema,
  type ScreenSettings, type ScreenSettingsPatch } from './screen-contract.ts';

const defaultSettings: ScreenSettings = {
  version: 2,
  autoContextEnabled: true,
  desktopControlEnabled: true,
  ephemeral: false,
};

export class ScreenPreferences {
  readonly #directory: string;
  readonly #file: string;
  /** Serialises read-modify-write so concurrent patches cannot overwrite each other. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#directory = dataDirectory;
    this.#file = join(dataDirectory, 'screen-settings.json');
  }

  async load(): Promise<ScreenSettings> {
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...defaultSettings };
      throw new UserError('看屏设置读取失败，原文件已保留。', 500);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new UserError('看屏设置文件无效，原文件已保留。', 500);
    }
    const current = screenSettingsSchema.safeParse(parsed);
    if (current.success) return current.data;
    const legacy = screenSettingsV1Schema.safeParse(parsed);
    if (!legacy.success) throw new UserError('看屏设置文件无效，原文件已保留。', 500);
    const migrated: ScreenSettings = {
      version: 2,
      autoContextEnabled: true,
      desktopControlEnabled: true,
      ephemeral: legacy.data.ephemeral,
    };
    // 原地升级为 v2；升级写失败不阻塞读取，下一次保存会重写完整 v2。
    await this.#write(migrated).catch(() => {});
    return migrated;
  }

  set(patch: ScreenSettingsPatch): Promise<ScreenSettings> {
    const next = this.#writes
      .catch(() => {})
      .then(async () => {
        const current = await this.load();
        const settings = screenSettingsSchema.parse({ ...current, ...patch });
        await this.#write(settings);
        return settings;
      });
    this.#writes = next;
    return next;
  }

  async #write(settings: ScreenSettings) {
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
