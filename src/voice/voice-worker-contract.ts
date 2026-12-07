import { z } from 'zod';

/**
 * Host <-> voice-worker postMessage protocol. Zero runtime Electron imports:
 * the worker receives frames on `process.parentPort` and answers on the same port.
 */

export const VOICE_WORKER_ERROR_CODES = [
  'invalid_request',
  'model_missing',
  'runtime_unavailable',
  'inference_failed',
] as const;
export type VoiceWorkerErrorCode = (typeof VOICE_WORKER_ERROR_CODES)[number];

const requestIdSchema = z.string().min(1).max(200);
const modelDirSchema = z.string().min(1).max(4096);
const base64Schema = z.string().max(8 * 1024 * 1024).regex(/^[A-Za-z0-9+/]*={0,2}$/);

export const voiceWorkerRequestSchema = z.discriminatedUnion('type', [
  z.object({
    id: requestIdSchema,
    type: z.literal('init_stt'),
    vadModelPath: z.string().min(1).max(4096),
    sttModelDir: modelDirSchema,
    languageHint: z.enum(['auto', 'zh', 'en']),
  }).strict(),
  z.object({
    id: requestIdSchema,
    type: z.literal('push_pcm'),
    pcm16Base64: base64Schema,
    sampleRate: z.literal(16000),
  }).strict(),
  z.object({ id: requestIdSchema, type: z.literal('finish_stt') }).strict(),
  z.object({ id: requestIdSchema, type: z.literal('cancel_stt') }).strict(),
  z.object({
    id: requestIdSchema,
    type: z.literal('synthesize_tts'),
    ttsModelDir: modelDirSchema,
    text: z.string().min(1).max(4000),
    speed: z.number().finite(),
  }).strict(),
  z.object({ id: requestIdSchema, type: z.literal('release_models') }).strict(),
  z.object({ id: requestIdSchema, type: z.literal('shutdown') }).strict(),
]);
export type VoiceWorkerRequest = z.infer<typeof voiceWorkerRequestSchema>;

type DistributiveOmit<T> = T extends unknown ? Omit<T, 'id'> : never;
export type VoiceWorkerRequestPayload = DistributiveOmit<VoiceWorkerRequest>;

export const voiceWorkerResponseSchema = z.discriminatedUnion('ok', [
  z.object({
    id: z.string(),
    ok: z.literal(true),
    data: z.record(z.string(), z.unknown()),
  }).strict(),
  z.object({
    id: z.string(),
    ok: z.literal(false),
    code: z.enum(VOICE_WORKER_ERROR_CODES),
    message: z.string(),
  }).strict(),
]);
export type VoiceWorkerResponse = z.infer<typeof voiceWorkerResponseSchema>;

export function okResponse(id: string, data: Record<string, unknown> = {}): VoiceWorkerResponse {
  return { id, ok: true, data };
}

export function failureResponse(
  id: string,
  code: VoiceWorkerErrorCode,
  message: string,
): VoiceWorkerResponse {
  return { id, ok: false, code, message };
}
