import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { selection, type ModelStatus } from '../core/model.ts';
import { isPersonalCatalog, matchesModelTemplate, readAccount, type Account } from './account-schema.ts';
import { requireLocalAuth } from './admission.ts';
import { builtinModels } from './builtin-models.ts';
import { readJson } from './files.ts';

async function loadAccounts(connectionsDir: string) {
  let names: string[];
  try {
    if (!(await lstat(connectionsDir)).isDirectory()) throw new Error('storage');
    names = await readdir(connectionsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map<string, Account>();
    throw new Error('storage');
  }
  const accounts = new Map<string, Account>();
  await Promise.all(names.map(async name => {
    if (!name.endsWith('.json')) return;
    const id = name.slice(0, -5);
    if (!Object.hasOwn(builtinModels, id)) return;
    const stored = await readAccount(join(connectionsDir, name), id, builtinModels[id]!.methods);
    if (stored) accounts.set(id, stored);
  }));
  return accounts;
}

export async function readModelStatus(profile: string): Promise<ModelStatus> {
  try {
    const folder = join(profile, 'pi');
    const info = await lstat(folder).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    });
    if (!info) return 'setup';
    if (!info.isDirectory()) return 'unavailable';
    const [accounts, current] = await Promise.all([
      loadAccounts(join(folder, 'connections')),
      readJson(join(folder, 'selection.json'), selection.nullable()),
    ]);
    if (!current) return 'setup';
    const id = current.providerId;
    if (!Object.hasOwn(builtinModels, id)) return 'reconnect';
    const provider = builtinModels[id]!;
    const account = accounts.get(id);
    if (!account || account.reconnect) return 'reconnect';
    if (account.disabledModelIds?.includes(current.modelId)) return 'unavailable';
    let available = false;
    if (account.catalog) {
      available = account.catalog.some(item => {
        if (item.id !== current.modelId || !Object.hasOwn(provider.models, item.id)) return false;
        const [api, baseUrl] = provider.models[item.id]!;
        return matchesModelTemplate({ api, baseUrl }, item);
      });
    } else if (!isPersonalCatalog(id, account.credential.type)) {
      available = Object.hasOwn(provider.models, current.modelId);
    }
    if (!available) return 'unavailable';
    if (account.credential.type === 'oauth') requireLocalAuth(id);
    return 'ready';
  } catch {
    return 'unavailable';
  }
}
