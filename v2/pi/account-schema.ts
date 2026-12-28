import { z } from 'zod';
import { level, modelId, type AuthMethod } from '../core/model.ts';
import { credential, validateCredential } from './admission.ts';
import { readJson } from './files.ts';

const rates = z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() });
const price = rates.extend({
  imageOutput: z.number().optional(),
  tiers: z.array(rates.extend({ inputTokensAbove: z.number() })).optional(),
});

export const cachedModel = z.object({
  id: modelId, name: z.string().min(1).max(300), api: z.string(), baseUrl: z.string(),
  reasoning: z.boolean(), thinkingLevelMap: z.partialRecord(level, z.string().nullable()).optional(),
  cost: price.optional(), maxTokens: z.number().positive(), contextWindow: z.number().positive(),
}).strict();

export const accountSchema = z.object({
  version: z.uuid(), credential, disabledModelIds: z.array(modelId).optional(),
  catalog: z.array(cachedModel).optional(), reconnect: z.literal(true).optional(),
}).strict();

export type Account = z.infer<typeof accountSchema>;

export async function readAccount(file: string, id: string, allowed: readonly AuthMethod[]) {
  const stored = await readJson(file, accountSchema.nullable());
  if (!stored) return undefined;
  try {
    if (!allowed.includes(stored.credential.type)) throw new Error('unsupported');
    validateCredential(id, stored.credential);
  } catch { throw new Error('corrupt'); }
  return stored;
}

export function isPersonalCatalog(id: string, method: AuthMethod) {
  return id === 'openrouter' || id === 'radius' || (id === 'openai' && method === 'oauth');
}

export function matchesModelTemplate(
  template: { readonly api: string; readonly baseUrl: string },
  item: { readonly api: string; readonly baseUrl: string },
) {
  return template.api === item.api && template.baseUrl === item.baseUrl;
}
