import { isDeepStrictEqual } from 'node:util';
import { catalogTrace, type CatalogTrace } from './renewal.ts';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { clampThinkingLevel, getSupportedThinkingLevels, type Api, type AuthInteraction, type Model } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { AuthMethod, ProviderInfo, ProviderIssue, Selection } from '../core/model.ts';
import { isPersonalCatalog, matchesModelTemplate } from './account-schema.ts';
import { Accounts, cacheModels } from './accounts.ts';
import { methods, requireLocalAuth } from './admission.ts';
import { readJson, saveJson } from './files.ts';
import { createRuntime, withPi } from './sdk.ts';

type Source = { id: string; name: string; methods: AuthMethod[]; models: Model<Api>[]; byId: Map<string, Model<Api>> };
const chatGPT = z.object({ models: z.array(z.object({ slug: z.string(), visibility: z.string(), display_name: z.string() })) });

async function personalList(runtime: ModelRuntime, id: string, url: string, signal: AbortSignal) {
  const token = (await runtime.getAuth(id, { signal }))?.auth.apiKey;
  if (!token) throw new Error('reconnect');
  signal.throwIfAborted();
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, signal, redirect: 'error' });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

export async function openDirectory(profile: string, folder: string) {
  const accounts = new Accounts(folder);
  const sources = new Map<string, Source>();
  const problems = new Map<string, ProviderIssue>();
  const builtin = await withPi(() => createRuntime(profile));
  try {
    for (const provider of builtin.getProviders()) {
      const { id, name } = provider;
      const allowed = methods(provider);
      const all = builtin.getModels(id);
      const models = all.filter(model => model.input.includes('image'));
      if (models.length && allowed.length) {
        sources.set(id, { id, name, methods: allowed, models, byId: new Map(all.map(m => [m.id, m])) });
      }
    }
  } finally { await builtin.dispose(); }
  await Promise.all([...sources.values()].map(p => accounts.load(p.id, p.methods)));

  function source(id: string) {
    const found = sources.get(id);
    if (!found) throw new Error('unsupported');
    return found;
  }

  function models(id: string): Model<Api>[] {
    const provider = source(id);
    const account = accounts.get(id);
    if (!account) return [];
    const personal = isPersonalCatalog(id, account.credential.type);
    if (!account.catalog) return personal ? [] : provider.models;
    return account.catalog.flatMap(item => {
      const template = provider.byId.get(item.id);
      if (!template?.input.includes('image') || !matchesModelTemplate(template, item)) return [];
      return [{ ...template, ...item, provider: id }];
    });
  }

  function providers(): ProviderInfo[] {
    return [...sources.values()].map(({ id, name, methods }) => {
      const account = accounts.get(id);
      if (!account) return { id, name, methods, models: [] };
      const choices = models(id).map(model => ({
        id: model.id, name: model.name, levels: model.reasoning ? getSupportedThinkingLevels(model) : [],
      }));
      const issue = account.reconnect ? 'reconnect' :
        problems.get(id) ?? (!choices.length ? account.catalog ? 'empty' : 'offline' : undefined);
      const disabled = new Set(account.disabledModelIds);
      return { id, name, methods, method: account.credential.type, issue,
        models: choices.filter(m => !disabled.has(m.id)),
        disabledModels: choices.filter(m => disabled.has(m.id)),
      };
    });
  }

  function requireAccount(id: string) {
    source(id);
    const account = accounts.get(id);
    if (!account || account.reconnect || problems.get(id) === 'reconnect') throw new Error('reconnect');
    if (account.credential.type === 'oauth') requireLocalAuth(id);
    return account;
  }

  function model(choice: Selection) {
    const account = requireAccount(choice.providerId);
    if (account.disabledModelIds?.includes(choice.modelId)) throw new Error('unavailable');
    const current = models(choice.providerId).find(model => model.id === choice.modelId);
    if (!current) throw new Error('unavailable');
    return current;
  }

  function normalize(choice: Selection) {
    const current = model(choice);
    const { providerId, modelId, thinkingLevel } = choice;
    if (!current.reasoning) return { providerId, modelId };
    const levels = getSupportedThinkingLevels(current);
    return { providerId, modelId, thinkingLevel: thinkingLevel && levels.includes(thinkingLevel)
      ? thinkingLevel : clampThinkingLevel(current, 'medium') };
  }

  async function use<T>(id: string, action: (runtime: ModelRuntime) => Promise<T>, login = false) {
    if (!login) requireAccount(id);
    const credentials = accounts.store(id, login);
    if (!login) await accounts.verify(id);
    return withPi(async () => {
      const runtime = await createRuntime(profile, credentials);
      try { return await action(runtime); }
      finally {
        try { await runtime.settleCredentialWrites(); }
        finally { await runtime.dispose(); }
      }
    });
  }

  async function login(id: string, method: AuthMethod, interaction: AuthInteraction) {
    if (!source(id).methods.includes(method)) throw new Error('unsupported');
    if (method === 'oauth') requireLocalAuth(id);
    const deviceFile = join(folder, 'device-id.json');
    let deviceId;
    if (method === 'oauth' && id === 'openai') {
      deviceId = await readJson(deviceFile, z.uuid());
      if (!deviceId) {
        deviceId = randomUUID();
        await saveJson(deviceFile, deviceId);
      }
    }
    const before = accounts.get(id)?.version;
    try {
      await use(id, runtime => runtime.login(id, method, {
        ...interaction,
        prompt: async prompt => {
          if (method === 'api_key' && prompt.type === 'select') {
            if (id === 'google-vertex' && prompt.options.some(o => o.id === 'api-key')) return 'api-key';
            throw new Error('unsupported');
          }
          return interaction.prompt(prompt);
        },
      }, { agentName: 'Wick', getDeviceId: () => deviceId! }), true);
    } catch (error) {
      if (before === accounts.get(id)?.version) {
        if (error instanceof Error && error.cause instanceof Error && ['unsafe', 'storage', 'corrupt'].includes(error.cause.message)) throw error.cause;
        throw error;
      }
    }
    problems.delete(id);
  }

  async function refresh(id: string, signal: AbortSignal) {
    const { version, credential } = requireAccount(id);
    const entries = await use(id, async runtime => {
      signal.throwIfAborted();
      const trace: CatalogTrace = {};
      const result = await catalogTrace.run(trace, () => runtime.refresh({
        allowNetwork: true, force: true, providers: [id], signal,
      }));
      signal.throwIfAborted();
      if (trace.accountStatus && trace.accountStatus >= 400) throw new Error('HTTP ' + trace.accountStatus);
      const error = result.errors.get(id);
      if (error) {
        if (trace.publicStatus === 401 || trace.publicStatus === 403) throw new Error('offline');
        throw error;
      }
      // Only the exact installed model can supply trusted transport and protocol options.
      let list = runtime.getModels(id).filter(m => {
        const known = source(id).byId.get(m.id);
        return known?.input.includes('image') && known.api === m.api && known.baseUrl === m.baseUrl &&
          (!m.compat || isDeepStrictEqual(m.compat, known.compat));
      });
      if (id === 'openrouter') {
        // Pi can fall back to its public catalog even on an empty personal response.
        const allowed = trace.allowed;
        if (!allowed) throw new Error('offline');
        list = list.filter(m => allowed.has(m.id));
      }
      if (id === 'openai' && credential.type === 'oauth') {
        const raw = await personalList(runtime, id, 'https://api.openai.com/v1/models', signal);
        const visible = new Map(chatGPT.parse(raw).models.filter(m => m.visibility === 'list').map(m => [m.slug, m.display_name]));
        list = list.filter(m => visible.has(m.id)).map(m => ({ ...m, name: visible.get(m.id) || m.name }));
      }
      return cacheModels(list);
    });
    await accounts.update(id, async old => {
      signal.throwIfAborted();
      if (!old || old.version !== version) throw new Error('cancelled');
      return { ...old, catalog: entries };
    });
    if (problems.get(id) !== 'reconnect') problems.delete(id);
  }

  return {
    providers, model, normalize, login, refresh, use,
    async saveModels(id: string, changes: { modelId: string; enabled: boolean }[]) {
      const { version } = requireAccount(id);
      await accounts.update(id, async old => {
        if (!old || old.version !== version) throw new Error('stale');
        const available = new Set(models(id).map(m => m.id));
        const disabled = new Set(old.disabledModelIds);
        const seen = new Set<string>();
        for (const { modelId, enabled } of changes) {
          if (!available.has(modelId)) throw new Error('unavailable');
          if (seen.has(modelId)) throw new Error('invalid');
          seen.add(modelId);
          if (enabled) disabled.delete(modelId);
          else disabled.add(modelId);
        }
        return { ...old, disabledModelIds: [...disabled] };
      });
    },
    async report(id: string, version: string, issue: ProviderIssue) {
      const current = accounts.get(id);
      if (current?.version !== version || current.reconnect || problems.get(id) === 'reconnect') return;
      problems.set(id, issue);
      if (issue === 'reconnect') {
        await accounts.update(id, async old => old?.version === version ? { ...old, reconnect: true } : undefined);
      }
    },
    writeFailed: () => accounts.writeFailed,
    version: (id: string) => accounts.get(id)?.version,
    async resolve(id: string) { return use(id, runtime => runtime.getAuth(id)); },
    async disconnect(id: string) {
      source(id);
      await accounts.store(id).delete(id);
      problems.delete(id);
    },
  };
}
