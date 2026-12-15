import { z } from 'zod';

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
