import { z } from 'zod';
import { voiceShortcut } from './voice-shortcut.ts';
import { activeDictation, dictationState } from './dictation.ts';
import { failure } from './model.ts';
import { speechState, surface, ticket } from './voice.ts';

const switches = z.object({ voice: z.boolean(), captions: z.boolean(), inputCaptions: z.boolean() }).strict();
export const preference = switches.keyof();
export const preferences = switches.extend({ voiceKey: voiceShortcut });
export const homeError = z.enum([...failure.options, 'recovery', 'interrupted', 'context', 'permission', 'history']);
export const homeStatus = z.enum(['running', 'completed', 'stopped', 'failed', 'interrupted']);
const artifactName = z.string().min(1).max(255).refine(name =>
  name === name.trim() && name !== '.' && name !== '..' && !/[\/:\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name));
export const message = z.object({
  seq: z.int().positive(), id: z.uuid(), runId: z.uuid(), role: z.enum(['user', 'assistant']),
  text: z.string().min(1), time: z.int().positive(), status: homeStatus, error: homeError.nullable(),
  artifacts: z.array(artifactName).max(32).optional(),
}).strict().refine(m => !m.artifacts || (m.role === 'assistant' && m.status === 'completed'));
export const historyPage = z.object({ items: z.array(message), more: z.boolean() }).strict();
export const submit = z.object({
  operationId: z.uuid(), text: z.string().min(1).max(1_000_000).refine(value => !!value.trim() && !value.includes('\0')),
}).strict();
export type HomeError = z.infer<typeof homeError>;
export type Preference = z.infer<typeof preference>;
export type Preferences = z.infer<typeof preferences>;
export type HomeMessage = z.infer<typeof message>;
export type HistoryPage = z.infer<typeof historyPage>;
export type Submission = z.infer<typeof submit>;

export const homeState = z.object({
  running: z.uuid().nullable(), blocked: homeError.nullable(), preferences, recovering: z.boolean(), speech: speechState,
  dictation: dictationState.nullable().optional(),
}).strict().refine(({ preferences, dictation }) => preferences.inputCaptions || !dictation || !('preview' in dictation));
const escapeOwner = z.object({ kind: z.enum(['dictation', 'playback', 'execution']), id: z.uuid() }).strict();
export const homeRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('read'), before: z.int().positive().optional() }).strict(),
  z.object({ type: z.literal('copy'), id: z.uuid() }).strict(),
  z.object({ type: z.literal('surface'), mode: surface }).strict(),
  z.object({ type: z.literal('read-aloud'), answerId: z.uuid() }).strict(),
  z.object({ type: z.literal('cancel-dictation'), id: z.uuid() }).strict(),
  z.object({ type: z.literal('silence'), id: z.uuid() }).strict(),
  ticket.extend({ type: z.literal('presented') }),
  submit.extend({ type: z.literal('send') }),
  z.object({ type: z.literal('resend'), operationId: z.uuid(), id: z.uuid() }).strict(),
  z.object({ type: z.literal('stop'), runId: z.uuid() }).strict(),
  z.object({ type: z.literal('escape'), observed: escapeOwner.nullable() }).strict(),
]);
export const homeResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('view'), state: homeState, page: historyPage }).strict(),
  z.object({ kind: z.literal('saved'), id: z.uuid() }).strict(),
  z.object({ kind: z.literal('ok') }).strict(),
  z.object({ kind: z.literal('idle') }).strict(),
  z.object({ kind: z.literal('error'), error: homeError }).strict(),
]);
export type HomeState = z.infer<typeof homeState>;
export type HomeRequest = z.infer<typeof homeRequest>;
export type HomeResult = z.infer<typeof homeResult>;
export const failureNotice = z.object({ type: z.enum(['pulse', 'reveal']), runId: z.uuid() }).strict();
export type FailureNotice = z.infer<typeof failureNotice>;
export interface HomeBridge {
  run(request: HomeRequest): Promise<HomeResult>;
  subscribe(changed: () => void, failure: (event: FailureNotice) => void): () => void;
}

export type EscapeTarget = z.infer<typeof escapeOwner>;

export function escapeTarget(state?: Pick<HomeState, 'dictation' | 'speech' | 'running'>): EscapeTarget | undefined {
  const recording = activeDictation(state?.dictation);
  if (recording) return { kind: 'dictation', id: recording.id };
  const playback = state?.speech.playback;
  if (playback) return { kind: 'playback', id: playback.id };
  if (state?.running) return { kind: 'execution', id: state.running };
}

const explicitStop = /^(?:请)?(?:停(?:下|一下)?|停止(?:(?:本次|这次|当前)?(?:回答|执行|生成))?|取消(?:本次|这次|当前)(?:回答|执行|生成))[。！!]*$/u;

export function commandForText(input: Submission, current: string | null): HomeRequest {
  return current && explicitStop.test(input.text.trim())
    ? { type: 'stop', runId: current }
    : { type: 'send', ...input };
}
