import { join } from 'node:path';
import { UserError } from '../storage/domain.ts';
import { readSettingsJson, writeSettingsJson } from '../storage/settings-file.ts';
import { screenSettingsSchema, screenSettingsV1Schema,
  type ScreenSettings, type ScreenSettingsPatch } from './screen-contract.ts';

const defaultSettings: ScreenSettings = {
  version: 2,
  autoContextEnabled: true,
  desktopControlEnabled: true,
  ephemeral: false,
};

export class ScreenPreferences {
  readonly #file: string;
  /** Serialises read-modify-write so concurrent patches cannot overwrite each other. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#file = join(dataDirectory, 'screen-settings.json');
  }

  async load(): Promise<ScreenSettings> {
    const parsed = await readSettingsJson(this.#file, '看屏设置');
    if (parsed === undefined) return { ...defaultSettings };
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
    await writeSettingsJson(this.#file, migrated).catch(() => {});
    return migrated;
  }

  set(patch: ScreenSettingsPatch): Promise<ScreenSettings> {
    const next = this.#writes
      .catch(() => {})
      .then(async () => {
        const current = await this.load();
        const settings = screenSettingsSchema.parse({ ...current, ...patch });
        await writeSettingsJson(this.#file, settings);
        return settings;
      });
    this.#writes = next;
    return next;
  }
}
