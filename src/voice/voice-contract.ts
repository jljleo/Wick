import { z } from 'zod';
import { UserError } from '../storage/domain.ts';

export const VOICE_HOTKEYS = [
  'RightOption',
  'LeftOption',
  'Fn',
  'Alt+Shift+V',
  'CommandOrControl+Shift+V',
  'disabled',
] as const;
export type VoiceHotkey = (typeof VOICE_HOTKEYS)[number];

export const VOICE_MODEL_IDS = [
  'vad-silero',
  'stt-sensevoice-int8',
  'tts-kokoro-zh-en-int8',
] as const;
export type VoiceModelId = (typeof VOICE_MODEL_IDS)[number];

export type VoiceTarget =
  | { kind: 'home' }
  | { kind: 'task'; taskId: string }
  | { kind: 'new_task' };
export type VoiceTriggerMode = 'push_to_talk' | 'hands_free';
export type VoicePhase = 'idle' | 'starting' | 'listening' | 'transcribing' | 'speaking' | 'error';
export type VoiceEnginePreference = 'auto' | 'local' | 'native';
export type VoiceMirrorPreference = 'auto' | 'global' | 'cn';
export type VoiceLanguageHint = 'auto' | 'zh' | 'en';
export type VoicePermissionState = 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';
export type VoiceErrorAction = 'open_mic_settings' | 'open_speech_settings' | 'open_voice_settings';

export type VoiceSettings = {
  version: 1;
  voiceHotkey: VoiceHotkey;
  sttEngine: VoiceEnginePreference;
  ttsEnabled: boolean;
  ttsEngine: VoiceEnginePreference;
  ttsSpeed: number;
  autoSendAfterTranscription: boolean;
  downloadMirror: VoiceMirrorPreference;
  languageHint: VoiceLanguageHint;
};

export type VoiceModelRuntimeState = {
  id: VoiceModelId;
  installed: boolean;
  status: 'not_installed' | 'downloading' | 'verifying' | 'installed' | 'error';
  progress: number;
  bytesDownloaded: number;
  bytesTotal: number;
  sizeBytes: number;
  activeMirror: string | null;
  error: string | null;
};

export type VoiceStateSnapshot = {
  phase: VoicePhase;
  triggerMode: VoiceTriggerMode | null;
  target: VoiceTarget | null;
  activeSttTier: 'local' | 'native' | null;
  activeTtsTier: 'local' | 'native' | null;
  audioLevel: number;
  elapsedMs: number;
  partialTranscript: string;
  lastTranscript: string;
  error: { code: string; message: string; action?: VoiceErrorAction } | null;
  permissions: {
    microphone: VoicePermissionState;
    speechRecognition: VoicePermissionState;
  };
  models: Record<VoiceModelId, VoiceModelRuntimeState>;
  settings: VoiceSettings;
  helperSpeechAvailable: boolean;
  workerStatus: 'idle' | 'ready' | 'degraded' | 'unsupported';
};

export type VoiceTranscriptDelivery = {
  text: string;
  target: VoiceTarget;
  autoSend: boolean;
};

export interface VoiceAudioPort {
  isAvailable(): boolean;
  getPermissions(): Promise<{ microphone: VoicePermissionState; speechRecognition: VoicePermissionState }>;
  requestMicrophonePermission(): Promise<VoicePermissionState>;
  openPermissionSettings(kind: 'microphone' | 'speechRecognition'): Promise<void>;
  startCapture(input: { mode: 'pcm_stream' | 'native_stt'; locale: VoiceLanguageHint }): Promise<void>;
  stopCapture(): Promise<void>;
  cancelCapture(): Promise<void>;
  speakNative(input: { text: string; rate: number }): Promise<void>;
  playPcm(input: { sampleRate: number; pcm16: Uint8Array }): Promise<void>;
  stopPlayback(): Promise<void>;
}

export interface VoiceInferencePort {
  getStatus(): 'idle' | 'ready' | 'degraded' | 'unsupported';
  initStt(input: { vadModelPath: string; sttModelDir: string; languageHint: VoiceLanguageHint }): Promise<void>;
  pushPcm(pcm16: Uint8Array): Promise<{ vadState: 'silence' | 'speech' | 'speech_end' }>;
  finishStt(): Promise<{ text: string }>;
  cancelStt(): Promise<void>;
  synthesizeTts(input: { ttsModelDir: string; text: string; speed: number }): Promise<{ sampleRate: number; pcm16: Uint8Array }>;
  releaseModels(): Promise<void>;
  shutdown(): Promise<void>;
}

export const voiceHotkeySchema = z.enum(VOICE_HOTKEYS);
export const voiceModelIdSchema = z.enum(VOICE_MODEL_IDS);
export const voiceTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('home') }).strict(),
  z.object({ kind: z.literal('task'), taskId: z.string().trim().min(1).max(200) }).strict(),
  z.object({ kind: z.literal('new_task') }).strict(),
]);
export const voiceTriggerModeSchema = z.enum(['push_to_talk', 'hands_free']);
export const voicePhaseSchema = z.enum(['idle', 'starting', 'listening', 'transcribing', 'speaking', 'error']);
export const voiceEnginePreferenceSchema = z.enum(['auto', 'local', 'native']);
export const voiceMirrorPreferenceSchema = z.enum(['auto', 'global', 'cn']);
export const voiceLanguageHintSchema = z.enum(['auto', 'zh', 'en']);
export const voicePermissionStateSchema = z.enum([
  'not-determined',
  'granted',
  'denied',
  'restricted',
  'unknown',
]);
export const voiceErrorActionSchema = z.enum(['open_mic_settings', 'open_speech_settings', 'open_voice_settings']);

export const voiceSettingsSchema = z.object({
  version: z.literal(1),
  voiceHotkey: voiceHotkeySchema,
  sttEngine: voiceEnginePreferenceSchema,
  ttsEnabled: z.boolean(),
  ttsEngine: voiceEnginePreferenceSchema,
  ttsSpeed: z.number().min(0.8).max(1.4),
  autoSendAfterTranscription: z.boolean(),
  downloadMirror: voiceMirrorPreferenceSchema,
  languageHint: voiceLanguageHintSchema,
}).strict();

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  version: 1,
  voiceHotkey: 'RightOption',
  sttEngine: 'auto',
  ttsEnabled: true,
  ttsEngine: 'auto',
  ttsSpeed: 1,
  autoSendAfterTranscription: true,
  downloadMirror: 'auto',
  languageHint: 'auto',
};

export const startVoiceCaptureInputSchema = z.object({
  target: voiceTargetSchema,
  triggerMode: voiceTriggerModeSchema.optional(),
}).strict();
export type StartVoiceCaptureInput = z.infer<typeof startVoiceCaptureInputSchema>;

export const voiceModelIdInputSchema = z.object({ modelId: voiceModelIdSchema }).strict();
export const openVoicePermissionSettingsInputSchema = z.object({
  kind: z.enum(['microphone', 'speechRecognition']),
}).strict();

export const voiceModelRuntimeStateSchema = z.object({
  id: voiceModelIdSchema,
  installed: z.boolean(),
  status: z.enum(['not_installed', 'downloading', 'verifying', 'installed', 'error']),
  progress: z.number().min(0).max(1),
  bytesDownloaded: z.number().int().nonnegative(),
  bytesTotal: z.number().int().nonnegative(),
  sizeBytes: z.number().int().nonnegative(),
  activeMirror: z.string().nullable(),
  error: z.string().nullable(),
}).strict();

export function parseVoiceInput<T>(schema: z.ZodType<T>, input: unknown, message = '语音参数无效。'): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new UserError(message, 400);
  return result.data;
}
