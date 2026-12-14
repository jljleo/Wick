import { z } from 'zod';
import type { PiModelSelection } from '../pi/pi-contract.ts';
import type { AttentionItem, MemoryItem } from '../storage/cognition-store.ts';

export interface ClockPort {
  now(): Date;
}

export interface SystemPowerSnapshot {
  idleSeconds: number;
  idleState: 'active' | 'idle' | 'locked' | 'unknown';
  onBattery: boolean;
  suspended: boolean;
}

/**
 * Refined host power reasons: `suspend` aborts in-flight inference, `unlock` asks the proactivity
 * scheduler for a zero-model sweep, `user_active` interrupts an idle Dreamer. Both `unlock` and
 * `user_active` keep the Stage A "user is back" meaning for the cognition scheduler.
 */
export type PowerInterruptReason = 'suspend' | 'unlock' | 'user_active';

export interface SystemPowerPort {
  snapshot(): SystemPowerSnapshot;
  onInterrupt(listener: (reason: PowerInterruptReason) => void): () => void;
}

export type CognitionUsage = { inputTokens: number; outputTokens: number; totalTokens: number };

/** Widened usage attribution: background cognition and proactivity gates bill separately. */
export const MODEL_USAGE_TAGS = ['cognition:dreamer', 'proactivity:gate'] as const;
export type ModelUsageTag = (typeof MODEL_USAGE_TAGS)[number];

export interface ModelInferencePort {
  completeJson(input: {
    systemPrompt: string;
    userPrompt: string;
    modelOverride?: PiModelSelection | null;
    signal: AbortSignal;
    usageTag: ModelUsageTag;
  }): Promise<{ rawText: string; usage?: CognitionUsage }>;
}

const scopeSchema = z.enum(['global', 'project', 'scene', 'temporary']);

/** The only write contract: shared verbatim by the conversation tool and the workbench panel. */
export const cognitionActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('remember'),
    scope: scopeSchema,
    scopeKey: z.string().trim().max(120).optional(),
    condition: z.string().trim().max(200).optional(),
    content: z.string().trim().min(1).max(300),
    expiresAt: z.iso.datetime().nullable().optional(),
    evidenceRef: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('correct'),
    id: z.uuid(),
    expectedVersion: z.number().int().min(1),
    scope: scopeSchema.optional(),
    scopeKey: z.string().trim().max(120).optional(),
    condition: z.string().trim().max(200).optional(),
    content: z.string().trim().min(1).max(300),
    expiresAt: z.iso.datetime().nullable().optional(),
    evidenceRef: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('retract'),
    id: z.uuid().optional(),
    topicSummary: z.string().trim().min(1).max(200),
    expectedVersion: z.number().int().min(1).optional(),
    sessionId: z.uuid().optional(),
    evidenceCutoffId: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('track_attention'),
    summary: z.string().trim().min(1).max(240),
    dueAt: z.iso.datetime().nullable().optional(),
    linkedTaskIds: z.array(z.uuid()).max(8).optional(),
    evidenceRef: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('resolve_attention'),
    id: z.uuid(),
    expectedVersion: z.number().int().min(1),
    status: z.enum(['resolved', 'cancelled']),
  }).strict(),
]);
export type CognitionActionCommand = z.infer<typeof cognitionActionSchema>;

export const dreamRunReportStatusSchema = z.enum([
  'skipped_disabled', 'skipped_no_delta', 'skipped_daily_cap', 'skipped_power',
  'committed', 'aborted', 'discarded_conflict', 'failed',
]);
export type DreamRunReportStatus = z.infer<typeof dreamRunReportStatusSchema>;

export type DreamRunReport = {
  status: DreamRunReportStatus;
  ranAt: string;
  processedTurns: number;
  addedInferred: number;
  narrowedCount: number;
  expiredCount: number;
  discardedByTombstone: number;
  error?: string;
};

export const dreamRunReportSchema = z.object({
  status: dreamRunReportStatusSchema,
  ranAt: z.iso.datetime(),
  processedTurns: z.number().int().nonnegative(),
  addedInferred: z.number().int().nonnegative(),
  narrowedCount: z.number().int().nonnegative(),
  expiredCount: z.number().int().nonnegative(),
  discardedByTombstone: z.number().int().nonnegative(),
  error: z.string().max(1000).optional(),
}).strict();

/**
 * Optional zero-extra-call Dreamer candidates. They ride inside the existing single consolidation
 * JSON pass and are handed to the proactivity gates after a successful commit; they are never
 * persisted in `lastDreamReport`.
 */
export const dreamerProactiveCandidateSchema = z.object({
  category: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(160),
  reason: z.string().trim().min(1).max(1000),
  evidenceRef: z.string().trim().min(1).max(200).optional(),
}).strict();
export type DreamerCandidateOutput = z.infer<typeof dreamerProactiveCandidateSchema>;
/** Scheduler-facing candidate: a deterministic fingerprint is derived locally, never by the model. */
export type DreamerProactiveCandidate = DreamerCandidateOutput & { fingerprint: string };

export type CognitionInspectionSnapshot = {
  preferences: MemoryItem[];
  attentions: AttentionItem[];
  lastDreamReport: DreamRunReport | null;
};

export type CognitionActionResult =
  | {
    ok: true;
    itemId?: string;
    version?: number;
    snapshot: CognitionInspectionSnapshot;
  }
  | {
    ok: false;
    code: 'version_conflict' | 'not_found' | 'duplicate' | 'retracted_topic' | 'disabled' | 'invalid';
    message: string;
    snapshot: CognitionInspectionSnapshot;
  };

export interface CognitionModule {
  buildTurnContext(input: {
    sessionId: string;
    scopeHint?: { projectKey?: string };
    maxCodePoints?: number;
  }): { runtimeContextText: string | null; appliedItemIds: string[] };

  applyUserAction(cmd: CognitionActionCommand): CognitionActionResult;

  inspect(): CognitionInspectionSnapshot;

  consolidate(signal: AbortSignal, options?: { manual?: boolean }): Promise<DreamRunResult>;
}

/** The persisted report plus an optional non-persisted hand-off for the proactivity gates. */
export type DreamRunResult = DreamRunReport & { proactiveCandidates?: DreamerProactiveCandidate[] };

const dreamAddSchema = z.object({
  action: z.literal('add'),
  scope: scopeSchema.default('global'),
  scopeKey: z.string().trim().max(120).optional(),
  condition: z.string().trim().max(200).optional(),
  content: z.string().trim().min(1).max(300),
  evidenceRefs: z.array(z.string().min(1).max(200)).max(8).default([]),
  topicFingerprint: z.string().min(1).max(200).optional(),
}).strict();

const dreamNarrowSchema = z.object({
  action: z.literal('narrow'),
  id: z.string().min(1).max(80),
  expectedVersion: z.number().int().min(1),
  scope: scopeSchema.optional(),
  scopeKey: z.string().trim().max(120).optional(),
  condition: z.string().trim().max(200).optional(),
  content: z.string().trim().min(1).max(300),
  evidenceRefs: z.array(z.string().min(1).max(200)).max(8).default([]),
  topicFingerprint: z.string().min(1).max(200).optional(),
}).strict();

/** Strict Dreamer output; unknown keys are rejected so a drifting model fails closed. */
export const dreamerOutputSchema = z.object({
  memories: z.array(z.discriminatedUnion('action', [dreamAddSchema, dreamNarrowSchema])).max(8).default([]),
  summary: z.string().trim().max(300).default(''),
  /** Piggybacked suggestions; optional so existing Dreamer output keeps parsing. */
  proactiveCandidates: z.array(dreamerProactiveCandidateSchema).max(3).optional(),
}).strict();
export type DreamerOutput = z.infer<typeof dreamerOutputSchema>;

/** Normalises a topic phrase for tombstone comparison (NFKC, lowercase, no punctuation/space). */
export function normalizeTopicText(text: string): string {
  // 194 + the six-character `topic:` prefix stays inside the 200-char fingerprint contract.
  return text.normalize('NFKC').toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 194);
}

/** Stable topic identity used to compare a Dreamer candidate with retraction tombstones. */
export function topicFingerprint(text: string): string {
  return `topic:${normalizeTopicText(text)}`;
}
