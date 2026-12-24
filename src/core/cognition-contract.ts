import { z } from 'zod';
import type { MemoryItem } from '../storage/cognition-store.ts';

export interface ClockPort {
  now(): Date;
}

/** The only write contract: shared verbatim by the conversation tool and the workbench panel. */
export const cognitionActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('remember'),
    scope: z.literal('global'),
    content: z.string().trim().min(1).max(300),
    evidenceRef: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('correct'),
    id: z.uuid(),
    expectedVersion: z.number().int().min(1),
    content: z.string().trim().min(1).max(300),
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
]);
export type CognitionActionCommand = z.infer<typeof cognitionActionSchema>;

export type CognitionInspectionSnapshot = {
  preferences: MemoryItem[];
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
    code: 'version_conflict' | 'not_found' | 'duplicate' | 'disabled' | 'invalid';
    message: string;
    snapshot: CognitionInspectionSnapshot;
  };

export interface CognitionModule {
  buildTurnContext(input: {
    sessionId: string;
    maxCodePoints?: number;
  }): { runtimeContextText: string | null; appliedItemIds: string[] };

  applyUserAction(cmd: CognitionActionCommand): CognitionActionResult;

  inspect(): CognitionInspectionSnapshot;
}

/** Normalises a topic phrase for tombstone comparison (NFKC, lowercase, no punctuation/space). */
export function normalizeTopicText(text: string): string {
  // 194 + the six-character `topic:` prefix stays inside the 200-char fingerprint contract.
  return text.normalize('NFKC').toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 194);
}

/** Stable topic identity used to compare a preference with retraction tombstones. */
export function topicFingerprint(text: string): string {
  return `topic:${normalizeTopicText(text)}`;
}
