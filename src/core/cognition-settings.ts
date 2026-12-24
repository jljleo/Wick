import { join } from 'node:path';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import { readSettingsJson, writeSettingsJson } from '../storage/settings-file.ts';

export const cognitionSettingsSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean().default(true),
}).strict();
export type CognitionSettings = z.infer<typeof cognitionSettingsSchema>;

// 旧字段只在读写磁盘时原样保留，不进入 IPC 或运行配置。
const settingsFileSchema = z.object(cognitionSettingsSchema.shape).catchall(z.unknown());

export const cognitionSettingsPatchSchema = z.object({ enabled: z.boolean() }).strict();
export type CognitionSettingsPatch = z.infer<typeof cognitionSettingsPatchSchema>;

export const DEFAULT_COGNITION_SETTINGS: CognitionSettings = cognitionSettingsSchema.parse({ version: 1 });

function invalidSettings(patch: unknown): CognitionSettingsPatch {
  const result = cognitionSettingsPatchSchema.safeParse(patch);
  if (result.success) return result.data;
  const detail = result.error.issues
    .map(issue => `${issue.path.length ? issue.path.join('.') : '设置'} ${issue.message}`)
    .join('；');
  throw new UserError(`个人偏好设置无效：${detail}`, 400);
}

export class CognitionPreferences {
  readonly #file: string;
  /** Serialises read-modify-write so concurrent patches cannot overwrite each other. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#file = join(dataDirectory, 'cognition-settings.json');
  }

  async load(): Promise<CognitionSettings> {
    const { version, enabled } = await this.#readFile();
    return { version, enabled };
  }

  async #readFile() {
    const parsed = await readSettingsJson(this.#file, '个人偏好设置');
    if (parsed === undefined) return { ...DEFAULT_COGNITION_SETTINGS };
    const result = settingsFileSchema.safeParse(parsed);
    if (!result.success) throw new UserError('个人偏好设置文件无效，原文件已保留。', 500);
    return result.data;
  }

  set(patch: CognitionSettingsPatch): Promise<CognitionSettings> {
    const next = this.#writes
      .catch(() => {})
      .then(async () => {
        const parsedPatch = invalidSettings(patch);
        const current = await this.#readFile();
        const settings = { version: current.version, enabled: parsedPatch.enabled };
        await writeSettingsJson(this.#file, { ...current, ...settings });
        return settings;
      });
    this.#writes = next.then(() => {}, () => {});
    return next;
  }
}
