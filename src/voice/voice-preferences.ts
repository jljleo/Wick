import { join } from 'node:path';
import { readSettingsJson, writeSettingsJson } from '../storage/settings-file.ts';
import {
  DEFAULT_VOICE_SETTINGS,
  parseVoiceInput,
  voiceSettingsSchema,
  type VoiceSettings,
} from './voice-contract.ts';

export class VoicePreferences {
  readonly #file: string;
  #queue: Promise<void> = Promise.resolve();

  constructor(dataDirectory: string) {
    this.#file = join(dataDirectory, 'voice-settings.json');
  }

  async get(): Promise<VoiceSettings> {
    try {
      const parsedJson = await readSettingsJson(this.#file, '语音设置');
      const result = voiceSettingsSchema.safeParse(parsedJson);
      return result.success ? result.data : { ...DEFAULT_VOICE_SETTINGS };
    } catch {
      return { ...DEFAULT_VOICE_SETTINGS };
    }
  }

  async set(input: VoiceSettings): Promise<VoiceSettings> {
    const settings = parseVoiceInput(voiceSettingsSchema, input, '语音设置无效。');
    const write = this.#queue.then(async () => {
      await writeSettingsJson(this.#file, settings);
      return settings;
    });
    this.#queue = write.then(() => {}, () => {});
    return write;
  }
}
