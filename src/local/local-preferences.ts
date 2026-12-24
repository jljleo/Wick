import { join } from 'node:path';
import { UserError } from '../storage/domain.ts';
import { readSettingsJson, writeSettingsJson } from '../storage/settings-file.ts';
import {
  DEFAULT_LOCAL_CAPABILITIES_SETTINGS,
  localCapabilitiesSettingsPatchSchema,
  localCapabilitiesSettingsSchema,
  type LocalCapabilitiesSettings,
  type LocalCapabilitiesSettingsPatch,
} from './local-contract.ts';

export class LocalCapabilitiesPreferences {
  readonly #file: string;
  /** Serialises read-modify-write so concurrent patches cannot overwrite each other. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#file = join(dataDirectory, 'local-capabilities.json');
  }

  async load(): Promise<LocalCapabilitiesSettings> {
    const parsed = await readSettingsJson(this.#file, '本地能力设置');
    if (parsed === undefined) return structuredClone(DEFAULT_LOCAL_CAPABILITIES_SETTINGS);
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
        await writeSettingsJson(this.#file, settings);
        return settings;
      });
    this.#writes = next.then(() => {}, () => {});
    return next;
  }
}
