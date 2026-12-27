import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { ModelsError, type CredentialStore, type Model, type Api } from '@earendil-works/pi-ai';
import { level, modelId, type AuthMethod } from '../core/model.ts';
import { credential, validateCredential } from './admission.ts';
import { readJson, saveJson } from './files.ts';
import { renewal, type Renewal } from './renewal.ts';

const cachedModel = z.object({
  id: modelId, name: z.string().min(1).max(300), api: z.string(), baseUrl: z.string(),
  reasoning: z.boolean(), thinkingLevelMap: z.partialRecord(level, z.string().nullable()).optional(),
  maxTokens: z.number().positive(), contextWindow: z.number().positive(),
}).strict();
export function cacheModels(models: readonly Model<Api>[]) {
  return models.filter(model => model.input.includes('image')).map(
    ({ id, name, api, baseUrl, reasoning, thinkingLevelMap, maxTokens, contextWindow }) =>
      cachedModel.parse({ id, name, api, baseUrl, reasoning, thinkingLevelMap, maxTokens, contextWindow }),
  );
}

const accountSchema = z.object({
  version: z.uuid(), credential, disabledModelIds: z.array(modelId).optional(), catalog: z.array(cachedModel).optional(), reconnect: z.literal(true).optional(),
}).strict();
export type Account = z.infer<typeof accountSchema>;

export class Accounts {
  writeFailed = false;
  private folder: string;
  private data = new Map<string, Account>();
  private writes = new Map<string, Promise<unknown>>();

  constructor(folder: string) { this.folder = folder; }

  private path(id: string) { return join(this.folder, 'connections', id + '.json'); }

  async load(id: string, allowed: AuthMethod[]) {
    const stored = await readJson(this.path(id), accountSchema.nullable());
    if (!stored) return;
    try {
      if (!allowed.includes(stored.credential.type)) throw new Error('unsupported');
      validateCredential(id, stored.credential);
    } catch { throw new Error('corrupt'); }
    this.data.set(id, stored);
  }

  get(id: string) { return this.data.get(id); }

  async verify(id: string) {
    const disk = await readJson(this.path(id), accountSchema.nullable());
    if (JSON.stringify(disk ?? undefined) !== JSON.stringify(this.get(id))) throw new Error('storage');
  }

  async update(id: string, change: (old: Account | undefined) => Promise<Account | undefined | null>) {
    const previous = this.writes.get(id);
    const write = (async () => {
      await previous?.catch(() => {});
      const old = this.get(id);
      const updated = await change(old);
      if (updated === undefined) return old;
      const next = updated && accountSchema.parse(updated);
      try {
        await this.verify(id);
        await saveJson(this.path(id), next);
      } catch (error) {
        // Pi settles cancelled refreshes without propagating their write errors.
        this.writeFailed = true;
        throw error;
      }
      if (next) this.data.set(id, next);
      else this.data.delete(id);
      return next ?? undefined;
    })();
    this.writes.set(id, write);
    try { return await write; }
    finally { if (this.writes.get(id) === write) this.writes.delete(id); }
  }

  // A runtime owns exactly one connection. Never let a missing key reach Pi's ambient fallback.
  store(id: string, login = false): CredentialStore {
    let version = this.get(id)?.version;
    const check = (provider: string, current: Account | undefined) => {
      if (provider !== id || version !== current?.version) throw new Error('cancelled');
    };
    return {
      read: async (provider, options) => {
        options?.signal?.throwIfAborted();
        const current = this.get(id);
        check(provider, current);
        if (!current) throw new Error('reconnect');
        return current.credential;
      },
      list: async () => {
        const current = this.get(id);
        return current ? [{ providerId: id, type: current.credential.type }] : [];
      },
      modify: async (provider, fn, options) => {
        const saved = await this.update(id, async old => {
          check(provider, old);
          options?.signal?.throwIfAborted();
          const attempt: Renewal = { provider: id };
          const result = await renewal.run(attempt, fn, old?.credential).catch(error => {
            if (!(error instanceof ModelsError) || error.code !== 'oauth') throw error;
            if (attempt.issue) throw new ModelsError('oauth', attempt.issue);
            if (id === 'openai' && old?.credential.type === 'oauth' && !old.credential.clientId?.trim()) {
              throw new ModelsError('oauth', 'reconnect');
            }
            throw error;
          });
          if (!result) return undefined;
          const credential = validateCredential(id, result);
          if (!login && old) return { ...old, credential };
          options?.signal?.throwIfAborted();
          version = randomUUID();
          login = false;
          return { version, credential };
        });
        return saved?.credential;
      },
      delete: async (provider, options) => {
        await this.update(id, async old => {
          check(provider, old);
          options?.signal?.throwIfAborted();
          return null;
        });
      },
    };
  }
}
