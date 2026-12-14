import { z } from 'zod';
import type {
  McpProactiveSourceConfig, ProactivitySettings, ProactivityTier,
} from './proactivity-settings.ts';

export const commitmentStatusSchema = z.enum([
  'pending', 'resolved_silently', 'offered', 'unverifiable', 'expired_missed', 'cancelled',
]);
export type CommitmentStatus = z.infer<typeof commitmentStatusSchema>;

export const offerStatusSchema = z.enum(['active', 'accepted', 'dismissed', 'withdrawn', 'expired']);
export type OfferStatus = z.infer<typeof offerStatusSchema>;

export const offerSourceKindSchema = z.enum([
  'task_settled', 'commitment_due', 'system_unlock', 'dreamer_candidates', 'external_facts',
]);
export type OfferSourceKind = z.infer<typeof offerSourceKindSchema>;

export const offerInvalidationSchema = z.object({
  expiresAt: z.iso.datetime(),
  boundTaskId: z.string().min(1).max(80).nullable().optional(),
  boundRunId: z.string().min(1).max(80).nullable().optional(),
  boundAttentionId: z.string().min(1).max(80).nullable().optional(),
  boundCommitmentId: z.string().min(1).max(80).nullable().optional(),
}).strict();
export type OfferInvalidation = z.infer<typeof offerInvalidationSchema>;

export const offerActionSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1).max(40),
  kind: z.enum(['open_workbench', 'dispatch_home', 'dispatch_task']),
  taskId: z.string().min(1).max(80).nullable().optional(),
  prompt: z.string().trim().min(1).max(4000).nullable().optional(),
}).strict();
export type OfferAction = z.infer<typeof offerActionSchema>;

/** Everything `accept` may produce: an intent for the host, never an executed side effect. */
export type OfferDispatchIntent =
  | { kind: 'open_workbench'; taskId: string; offerId: string; actionLabel: string }
  | {
    kind: 'dispatch_home' | 'dispatch_task';
    taskId?: string;
    prompt: string;
    sourceOfferId: string;
    actionLabel: string;
  };

/** What the host actually did with an accepted/refined Offer; never an executed side effect by itself. */
export type OfferHostOutcome =
  | { kind: 'navigation'; taskId: string; offerId: string; actionLabel: string }
  | { kind: 'home_run'; taskId: string; runId: string; offerId: string; actionLabel: string }
  | { kind: 'task_run'; taskId: string; runId: string; offerId: string; actionLabel: string }
  | {
    kind: 'refine';
    offerId: string;
    actionId: string | null;
    actionLabel: string | null;
    text: string;
    taskId: string | null;
  }
  | { kind: 'none' };

export const commitmentRecordSchema = z.object({
  id: z.string().min(1).max(80),
  summary: z.string().trim().min(1).max(240),
  condition: z.string().trim().min(1).max(2000),
  entityRefs: z.array(z.string().min(1).max(200)).max(8),
  taskId: z.string().min(1).max(80).nullable(),
  checkAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  status: commitmentStatusSchema,
  resultSummary: z.string().max(2000).nullable(),
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
}).strict();
export type CommitmentRecord = z.infer<typeof commitmentRecordSchema>;

export const offerRecordSchema = z.object({
  id: z.string().min(1).max(80),
  sourceKind: offerSourceKindSchema,
  dedupKey: z.string().min(1).max(200),
  evidenceFingerprint: z.string().min(1).max(200),
  category: z.string().min(1).max(80),
  taskId: z.string().min(1).max(80).nullable(),
  title: z.string().trim().min(1).max(160),
  reason: z.string().trim().min(1).max(2000),
  actions: z.array(offerActionSchema).min(1).max(2),
  preview: z.string().max(2000),
  invalidation: offerInvalidationSchema,
  status: offerStatusSchema,
  expiresAt: z.iso.datetime(),
  surfacedAt: z.string().max(40).nullable(),
  respondedAt: z.string().max(40).nullable(),
  createdAt: z.string().max(40),
}).strict();
export type OfferRecord = z.infer<typeof offerRecordSchema>;

export const muteScopeKindSchema = z.enum(['category', 'entity']);
export type MuteScopeKind = z.infer<typeof muteScopeKindSchema>;

export const muteRecordSchema = z.object({
  id: z.string().min(1).max(80),
  scopeKind: muteScopeKindSchema,
  scopeKey: z.string().trim().min(1).max(200),
  label: z.string().trim().min(1).max(120),
  expiresAt: z.iso.datetime().nullable(),
  createdAt: z.string().max(40),
  revokedAt: z.string().max(40).nullable(),
}).strict();
export type MuteRecord = z.infer<typeof muteRecordSchema>;

const evidenceSchema = z.object({
  readable: z.boolean(),
  summary: z.string().trim().max(4000).optional(),
  reason: z.string().trim().max(1000).optional(),
  fingerprint: z.string().trim().min(1).max(200).optional(),
}).strict();

export const proactivityTriggerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('TaskSettled'),
    taskId: z.string().min(1).max(80),
    runId: z.string().min(1).max(80),
    title: z.string().trim().min(1).max(160),
    status: z.string().trim().min(1).max(40),
    outcomeSummary: z.string().trim().max(4000),
    pendingReason: z.string().trim().max(2000).nullable(),
    evidenceFingerprint: z.string().trim().min(1).max(200),
    category: z.string().trim().min(1).max(80).optional(),
  }).strict(),
  z.object({ kind: z.literal('SystemUnlocked') }).strict(),
  z.object({
    kind: z.literal('CommitmentDue'),
    commitmentId: z.string().min(1).max(80),
    evidence: evidenceSchema,
  }).strict(),
  z.object({
    kind: z.literal('DreamerCandidates'),
    candidates: z.array(z.object({
      category: z.string().trim().min(1).max(80),
      title: z.string().trim().min(1).max(160),
      reason: z.string().trim().min(1).max(1000),
      evidenceRef: z.string().trim().min(1).max(200).optional(),
      fingerprint: z.string().trim().min(1).max(200),
    }).strict()).min(1).max(3),
  }).strict(),
  z.object({
    kind: z.literal('ExternalFacts'),
    sourceId: z.string().trim().min(1).max(160),
    category: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(160),
    summary: z.string().trim().max(4000),
    fingerprint: z.string().trim().min(1).max(200),
  }).strict(),
]);
export type ProactivityTrigger = z.infer<typeof proactivityTriggerSchema>;
export type TaskSettledTrigger = Extract<ProactivityTrigger, { kind: 'TaskSettled' }>;
export type CommitmentDueTrigger = Extract<ProactivityTrigger, { kind: 'CommitmentDue' }>;
export type DreamerCandidatesTrigger = Extract<ProactivityTrigger, { kind: 'DreamerCandidates' }>;
export type ExternalFactsTrigger = Extract<ProactivityTrigger, { kind: 'ExternalFacts' }>;

const recurringKeyPattern = /^(?:cron|rrule|schedule|scheduled|recurring|recurrence|interval|frequency|every|daily|weekly|monthly)$/i;

/**
 * One-off only: a recurring request (cron/rrule/interval/...) must fail with 400 instead of being
 * silently flattened into a single check.
 */
export const registerCommitmentInputSchema = z.object({
  summary: z.string().trim().min(1).max(240),
  condition: z.string().trim().min(1).max(2000),
  entityRefs: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
  taskId: z.string().min(1).max(80).nullable().optional(),
  checkAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
}).strict();
export type RegisterCommitmentInput = z.infer<typeof registerCommitmentInputSchema>;

export function hasRecurringField(input: unknown): boolean {
  return typeof input === 'object' && input !== null
    && Object.keys(input).some(key => recurringKeyPattern.test(key));
}

export const offerResponseActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('accept'), actionId: z.string().min(1).max(40) }).strict(),
  z.object({ kind: z.literal('refine'), actionId: z.string().min(1).max(40).optional() }).strict(),
  z.object({ kind: z.literal('ignore') }).strict(),
  z.object({ kind: z.literal('dismissOnce') }).strict(),
  z.object({
    kind: z.literal('muteCategory'),
    scopeKind: muteScopeKindSchema,
    scopeKey: z.string().trim().min(1).max(200),
    label: z.string().trim().min(1).max(120),
    durationHours: z.number().int().min(1).max(24 * 365).nullable().optional(),
  }).strict(),
]);
export type OfferResponseAction = z.infer<typeof offerResponseActionSchema>;

/** Strict gate verdict: an unknown key fails closed instead of inventing an action. */
export const commitmentVerdictSchema = z.object({
  outcome: z.enum(['resolved', 'needs_offer', 'unverifiable']),
  summary: z.string().trim().min(1).max(500),
  reason: z.string().trim().max(500).optional(),
}).strict();
export type CommitmentVerdict = z.infer<typeof commitmentVerdictSchema>;

export type ProactivitySettingsSnapshot = {
  enabled: boolean;
  tier: ProactivityTier;
  sources: ProactivitySettings['sources'];
  maxGateCallsPerDay: number;
  gateCallsToday: number;
  /**
   * Saved read-only MCP bindings (cloned) so the workbench panel can list/edit them and show a
   * binding paused by a Rug Pull (`enabled: false`) next to the server's `retrust_required` state.
   */
  mcpSources: McpProactiveSourceConfig[];
};

/** Serializable projection consumed by host IPC, the island projector and the workbench panel. */
export type ProactivityActiveState = {
  generatedAt: string;
  settings: ProactivitySettingsSnapshot;
  activeOffers: OfferRecord[];
  activeCommitments: CommitmentRecord[];
  activeMutes: MuteRecord[];
  settledCommitments: CommitmentRecord[];
};

export type ProactivityOutcome =
  | 'disabled' | 'source_disabled' | 'muted' | 'deduplicated' | 'dismissed_recently'
  | 'cooldown' | 'daily_cap' | 'not_due' | 'expired_missed' | 'unverifiable'
  | 'resolved_silently' | 'offer_created' | 'swept' | 'aborted' | 'failed';

export type EvaluateTriggerResult = {
  outcome: ProactivityOutcome;
  offers: OfferRecord[];
  commitment: CommitmentRecord | null;
  withdrawnOfferIds: string[];
  modelCalls: number;
  reason: string | null;
  state: ProactivityActiveState;
};

export type RespondToOfferResult =
  | { ok: true; action: 'accept'; offer: OfferRecord; intent: OfferDispatchIntent; state: ProactivityActiveState }
  | { ok: true; action: 'refine'; offer: OfferRecord; state: ProactivityActiveState }
  | { ok: true; action: 'ignore'; offer: OfferRecord; state: ProactivityActiveState }
  | { ok: true; action: 'dismissOnce'; offer: OfferRecord; state: ProactivityActiveState }
  | {
    ok: true;
    action: 'muteCategory';
    offer: OfferRecord;
    mute: MuteRecord;
    state: ProactivityActiveState;
  }
  | {
    ok: false;
    code: 'not_found' | 'not_active' | 'invalid_action' | 'disabled';
    message: string;
    state: ProactivityActiveState;
  };

export interface ProactivityModule {
  registerCommitment(input: RegisterCommitmentInput): { commitment: CommitmentRecord };
  evaluateTrigger(trigger: ProactivityTrigger, signal?: AbortSignal): Promise<EvaluateTriggerResult>;
  respondToOffer(id: string, action: OfferResponseAction): RespondToOfferResult;
  listActiveState(): ProactivityActiveState;
}
