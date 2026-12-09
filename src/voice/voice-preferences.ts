import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_VOICE_SETTINGS,
  parseVoiceInput,
  voiceSettingsSchema,
  type VoiceSettings,
} from './voice-contract.ts';

export class VoicePreferences {
  readonly #directory: string;
  readonly #file: string;
  #queue: Promise<void> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#directory = dataDirectory;
    this.#file = join(dataDirectory, 'voice-settings.json');
  }

  async get(): Promise<VoiceSettings> {
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_VOICE_SETTINGS };
      return { ...DEFAULT_VOICE_SETTINGS };
    }
    try {
      const parsedJson: unknown = JSON.parse(raw);
      const result = voiceSettingsSchema.safeParse(parsedJson);
      return result.success ? result.data : { ...DEFAULT_VOICE_SETTINGS };
    } catch {
      return { ...DEFAULT_VOICE_SETTINGS };
    }
  }

  async set(input: VoiceSettings): Promise<VoiceSettings> {
    const settings = parseVoiceInput(voiceSettingsSchema, input, '语音设置无效。');
    const write = this.#queue.then(() => this.#write(settings));
    this.#queue = write.then(() => {}, () => {});
    return write;
  }

  async #write(settings: VoiceSettings): Promise<VoiceSettings> {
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
