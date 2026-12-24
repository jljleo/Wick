import { z } from 'zod';

export const verificationSchema = z.object({
  requirements: z.array(z.string()), reportedItems: z.array(z.string()), verifiedItems: z.array(z.string()),
  unverifiedGaps: z.array(z.string()), pendingNextTurnSupplements: z.array(z.string()), needsUserDecision: z.array(z.string()),
  pendingFollowup: z.literal(true).optional(),
  wickTokens: z.literal(0), externalTokens: z.null(), read: z.boolean(), followupId: z.uuid().nullable(),
}).strict();
export type Verification = z.infer<typeof verificationSchema>;

export type ExternalDispatch = {
  superseded?: true;
  // Runtime projections only. Never stored in SQLite.
  withContext?: true;
  retryUnavailable?: true;
  verification?: Verification;
  dispatchId: string;
  externalSessionId: string;
  homeRunId: string;
  kind: 'initial' | 'supplement' | 'evidence_followup';
  userRawText: string;
  deliveryMode: 'started' | 'appended_current_turn' | 'queued_next_turn';
  receiptState: 'queued' | 'accepted' | 'running' | 'completed' | 'failed' | 'unknown';
  externalTurnId: string | null;
  createdAt: string;
};

export type ExternalSession = {
  externalSessionId: string;
  provider: 'codex';
  externalThreadId: string;
  projectPath: string;
  title: string;
  followState: 'following' | 'stopped';
  lastKnownStatus: 'idle' | 'running' | 'waiting_external' | 'completed' | 'failed' | 'interrupted' | 'unreachable';
  activeTurnId: string | null;
  lastVerifiedTurnId: string | null;
  lastNotifiedTurnId: string | null;
  dispatches: ExternalDispatch[];
};

export function hasPendingDelivery(session: ExternalSession) {
  return Boolean(session.activeTurnId) || session.dispatches.some(d =>
    !d.superseded && d.kind !== 'evidence_followup' && ['queued', 'accepted', 'running', 'unknown'].includes(d.receiptState));
}

export function currentDispatches(session: ExternalSession) {
  const { dispatches, followState, lastKnownStatus, activeTurnId } = session;
  const latest = dispatches.findLast(d => !d.superseded && d.kind !== 'evidence_followup');
  // The last input can be a supplement. Only the owner of that same turn carries its evidence.
  const checking = followState === 'following' && lastKnownStatus === 'completed' && !activeTurnId &&
    latest?.receiptState === 'completed' && latest.externalTurnId
    ? dispatches.find(d => !d.superseded && d.kind !== 'evidence_followup' && d.receiptState === 'completed' &&
        d.externalTurnId === latest.externalTurnId && d.verification?.pendingFollowup)
    : undefined;
  return { latest, checking };
}

export type NativeResult = { target: 'desktop' | 'terminal' } | {
  target: 'manual_command'; message: string; command: string; projectPath: string; externalThreadId: string;
};
