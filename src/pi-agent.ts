import { mkdir, readFile, writeFile, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { UserError } from './domain.ts';
import type { PiCatalog } from './pi-contract.ts';

export async function piInstallationId(directory: string): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, 'device-id');
  const temporary = join(directory, `.device-id-${randomUUID()}`);
  await writeFile(temporary, randomUUID(), { flag: 'wx', mode: 0o600 });
  try { await link(temporary, file); }
  catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error; }
  finally { await unlink(temporary); }
  const parsed = z.uuid().safeParse((await readFile(file, 'utf8')).trim());
  if (!parsed.success) throw new UserError('安装标识无效，原文件已保留。');
  return parsed.data;
}

export async function createPiRuntime(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // A null modelsPath selects the SDK's in-memory store and ignores modelsStorePath.
  // Use an app-owned optional models.json so the public SDK factory selects its locked file store.
  return ModelRuntime.create({ authPath: join(directory, 'auth.json'), modelsPath: join(directory, 'models.json'),
    modelsStorePath: join(directory, 'models-cache.json'), allowModelNetwork: false });
}
const chatGPTCatalogSchema = z.object({ models: z.array(z.object({ slug: z.string().min(1), display_name: z.string(), visibility: z.string() })) });
export function selectChatGPTModels(raw: unknown, sdkModels: PiCatalog[number]['models']) {
  const catalog = chatGPTCatalogSchema.parse(raw);
  const supported = new Map(sdkModels.map(model => [model.id, model]));
  return catalog.models.filter(model => model.visibility === 'list' && supported.has(model.slug))
    .map(model => ({ ...supported.get(model.slug)!, name: model.display_name }));
}
export async function piCatalog(runtime: ModelRuntime, signal = AbortSignal.timeout(15000), request: typeof fetch = fetch): Promise<PiCatalog> {
  const catalog = runtime.getProviders().map((provider): PiCatalog[number] => {
    const authTypes: PiCatalog[number]['authTypes'] = [];
    if (provider.auth.apiKey) authTypes.push('api_key'); if (provider.auth.oauth) authTypes.push('oauth');
    return { id: provider.id, name: provider.name, authTypes,
    models: runtime.getModels(provider.id).map(model => ({ id: model.id, name: model.name,
      thinkingLevels: getSupportedThinkingLevels(model) })),
    configured: runtime.hasConfiguredAuth(provider.id),
  }; });
  const openai = catalog.find(provider => provider.id === 'openai');
  if (openai && runtime.isUsingOAuth('openai')) {
    try {
      const auth = await runtime.getAuth('openai');
      if (!auth?.auth.apiKey) throw new Error('Missing subscription authentication');
      const response = await request('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${auth.auth.apiKey}` }, signal,
      });
      if (!response.ok) throw new Error('Account model discovery failed');
      openai.models = selectChatGPTModels(await response.json(), openai.models);
      if (!openai.models.length) throw new Error('No supported account models');
    } catch {
      // 账号专属的模型查询失败不应阻断其他供应商认证与模型发现；
      // 也不能退回可能不属于此 ChatGPT 订阅账号的 API Key 默认模型列表。
      openai.models = [];
      openai.warning = 'OpenAI 账号订阅的模型列表暂不可用。可尝试刷新；其他供应商不受影响。';
    }
  }
  return catalog;
}

const catalogRefreshWarning = '模型目录刷新失败，仍显示当前可用模型；请检查网络后重试。';
export async function refreshPiCatalog(runtime: ModelRuntime, options: { providers?: readonly string[]; force?: boolean; signal?: AbortSignal } = {}): Promise<PiCatalog> {
  const signal = options.signal ?? AbortSignal.timeout(15000);
  const result = await runtime.refresh({ allowNetwork: true, providers: options.providers, force: options.force ?? true, signal });
  const catalog = await piCatalog(runtime, signal);
  const failed = new Set(result.errors.keys());
  if (result.aborted) {
    for (const provider of catalog) {
      if (provider.configured && (!options.providers || options.providers.includes(provider.id))) failed.add(provider.id);
    }
  }
  for (const provider of catalog) {
    if (!failed.has(provider.id)) continue;
    provider.warning = [provider.warning, catalogRefreshWarning].filter(Boolean).join(' ');
  }
  return catalog;
}
