import { z } from 'zod';

export const usageTotalsSchema = z.object({
  input: z.number().finite().nonnegative(), output: z.number().finite().nonnegative(),
  cacheRead: z.number().finite().nonnegative(), cacheWrite: z.number().finite().nonnegative(),
  totalTokens: z.number().finite().nonnegative(),
}).strict();
export type UsageTotals = z.infer<typeof usageTotalsSchema>;
export const usageEntrySchema = usageTotalsSchema.extend({
  entryId: z.string().min(1).max(160), timestamp: z.iso.datetime(), provider: z.string().min(1).max(160),
  model: z.string().min(1).max(200),
}).strict();
export type UsageEntry = z.infer<typeof usageEntrySchema>;
