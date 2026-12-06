import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../storage/domain.ts';
import { screenSettingsSchema, type ScreenSettings } from './screen-contract.ts';

const defaultSettings: ScreenSettings = { version: 1, ephemeral: false };

export class ScreenPreferences {
  readonly #directory: string;
  readonly #file: string;

  constructor(dataDirectory: string) {
    this.#directory = dataDirectory;
    this.#file = join(dataDirectory, 'screen-settings.json');
  }

  async get(): Promise<ScreenSettings> {
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...defaultSettings };
      throw new UserError('看屏设置读取失败，原文件已保留。', 500);
    }
    try {
      return screenSettingsSchema.parse(JSON.parse(raw));
    } catch {
      throw new UserError('看屏设置文件无效，原文件已保留。', 500);
    }
  }

  async set(input: ScreenSettings): Promise<ScreenSettings> {
    const settings = screenSettingsSchema.parse(input);
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    try {
      await rename(temporary, this.#file);
    } catch (renameError) {
      await unlink(temporary).catch(() => {});
      throw renameError;
    }
    return settings;
  }
}
