import { mkdir, readFile, writeFile, link, unlink, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getSupportedThinkingLevels, ModelsError } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { UserError } from '../storage/domain.ts';
import { classifyModelFailure, modelFailureMessage } from './model-failure.ts';
import { thinkingLevelSchema } from './pi-contract.ts';
import type { PiCatalog, ThinkingLevel } from './pi-contract.ts';

export type ProviderRefreshFailure = {
  provider: string;
  kind: 'oauth' | 'region' | 'network' | 'catalog';
  reason: string;
};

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

const OPENAI_ACCOUNT_CACHE_FILE = 'openai-account-models.json';
const OPENAI_ACCOUNT_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
const openAIAccountCacheSchema = z.object({
  models: z.array(z.object({
    id: z.string().min(1),
    name: z.string(),
    thinkingLevels: z.array(thinkingLevelSchema),
  })),
  updatedAt: z.number().finite(),
});

async function readOpenAIAccountCache(directory: string, sdkModels: PiCatalog[number]['models']) {
  try {
    const raw = JSON.parse(await readFile(join(directory, OPENAI_ACCOUNT_CACHE_FILE), 'utf8')) as unknown;
    const parsed = openAIAccountCacheSchema.safeParse(raw);
    if (!parsed.success) return null;
    const supported = new Map(sdkModels.map(model => [model.id, model]));
    const models = parsed.data.models
      .filter(entry => supported.has(entry.id))
      .map(entry => ({ ...supported.get(entry.id)!, name: entry.name }));
    return models.length ? { models, updatedAt: parsed.data.updatedAt } : null;
  } catch {
    return null;
  }
}

async function writeOpenAIAccountCache(directory: string, models: PiCatalog[number]['models']) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, OPENAI_ACCOUNT_CACHE_FILE);
  const temporary = join(directory, `.${OPENAI_ACCOUNT_CACHE_FILE}-${randomUUID()}`);
  await writeFile(temporary, JSON.stringify({ models, updatedAt: Date.now() }), { flag: 'wx', mode: 0o600 });
  try { await rename(temporary, file); }
  catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function clearOpenAIAccountCache(directory: string) {
  try { await unlink(join(directory, OPENAI_ACCOUNT_CACHE_FILE)); }
  catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}

function classifyProviderError(error: unknown): { kind: ProviderRefreshFailure['kind']; reason: string } {
  const chain: unknown[] = [];
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    chain.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  const messages = chain.map(item => item instanceof Error ? item.message : '').filter(Boolean);
  const combined = messages.join('\n');
  const codes = chain.flatMap(item => item && typeof item === 'object' && 'code' in item ? [String(item.code)] : []);
  const names = chain.map(item => item instanceof Error ? item.name : '').filter(Boolean);
  const modelsCode = chain.find((item): item is ModelsError => item instanceof ModelsError)?.code;
  const statusMatch = combined.match(/(?:HTTP\s*|status\s*|\(|:\s*)([45]\d{2})(?:\b|\))/i);
  const statusTag = statusMatch ? `http_${statusMatch[1]}` : null;
  const netCode = codes.find(code => /^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR_[A-Z_]+)$/.test(code));

  if (/unsupported_country_region_territory/i.test(combined)) {
    return { kind: 'region', reason: 'unsupported_country_region_territory' };
  }
  if (
    modelsCode === 'oauth'
    || /OAuth refresh failed|invalid_grant|token refresh unauthorized|Account auth rejected|HTTP (?:401|403)|status (?:401|403)|\((?:401|403)\)/i.test(combined)
  ) {
    const parts = [
      modelsCode ? `models_${modelsCode}` : null,
      statusTag,
      /invalid_grant/i.test(combined) ? 'invalid_grant' : null,
    ].filter(Boolean);
    return { kind: 'oauth', reason: parts.join(':') || 'oauth_failed' };
  }
  if (names.includes('TimeoutError') || /timed?\s*out/i.test(combined)) {
    return { kind: 'network', reason: 'timeout' };
  }
  if (names.includes('AbortError') || /aborted|cancelled/i.test(combined)) {
    return { kind: 'network', reason: 'aborted' };
  }
  if (netCode || /fetch failed|network|socket hang up/i.test(combined)) {
    return { kind: 'network', reason: netCode ?? statusTag ?? 'network_error' };
  }
  if (statusTag) {
    return { kind: 'catalog', reason: statusTag };
  }
  return { kind: 'catalog', reason: modelsCode ? `models_${modelsCode}` : (names[0] || 'unknown') };
}

const chatGPTCatalogSchema = z.object({ models: z.array(z.object({ slug: z.string().min(1), display_name: z.string(), visibility: z.string() })) });
export function selectChatGPTModels(raw: unknown, sdkModels: PiCatalog[number]['models']) {
  const catalog = chatGPTCatalogSchema.parse(raw);
  const supported = new Map(sdkModels.map(model => [model.id, model]));
  return catalog.models.filter(model => model.visibility === 'list' && supported.has(model.slug))
    .map(model => ({ ...supported.get(model.slug)!, name: model.display_name }));
}

const catalogRefreshWarning = '模型目录刷新失败，仍显示当前可用模型；请检查网络后重试。';
const oauthRefreshWarning = '账号授权已失效或刷新失败，请点击「重新连接」重新授权。';
const openAIOAuthRefreshWarning = 'OpenAI 账号授权已失效或刷新失败，请点击「重新连接」重新授权。';
const openAIRegionWarning = 'OpenAI 拒绝了当前网络出口（区域策略限制），请检查代理或 VPN 出口后重试。';
const regionRefreshWarning = '供应商拒绝了当前网络出口（区域策略限制），请检查代理或 VPN 出口后重试。';
const openAICachedRefreshWarning = 'OpenAI 账号订阅的模型列表刷新失败，仍显示上次可用模型；请检查网络后重试。';
const openAIUncachedWarning = 'OpenAI 账号订阅的模型列表暂不可用。可尝试刷新；其他供应商不受影响。';
const openAIOfflineUncachedWarning = 'OpenAI 账号订阅的模型列表尚未缓存，正在后台刷新或请点击刷新状态。';

export async function piCatalog(
  runtime: ModelRuntime,
  signal = AbortSignal.timeout(15000),
  request: typeof fetch = fetch,
  options: {
    allowNetwork?: boolean;
    force?: boolean;
    cacheDirectory?: string;
    skipOpenAIOnOAuthFailure?: boolean;
    onProviderError?: (detail: ProviderRefreshFailure) => void;
  } = {},
): Promise<PiCatalog> {
  const catalog = runtime.getProviders().map((provider): PiCatalog[number] => {
    const authTypes: PiCatalog[number]['authTypes'] = [];
    if (provider.auth.apiKey) authTypes.push('api_key'); if (provider.auth.oauth) authTypes.push('oauth');
    return { id: provider.id, name: provider.name, authTypes,
    // 静默看屏默认开启，目录里只留能读图的模型；supportsImage 恒为 true 供前缀缓存指纹使用。
    models: runtime.getModels(provider.id).filter(model => model.input.includes('image')).map(model => ({ id: model.id, name: model.name,
      thinkingLevels: getSupportedThinkingLevels(model), supportsImage: true })),
    configured: runtime.hasConfiguredAuth(provider.id),
  }; }).filter(provider => provider.models.length > 0);
  const openai = catalog.find(provider => provider.id === 'openai');
  if (openai && runtime.isUsingOAuth('openai')) {
    const cached = options.cacheDirectory ? await readOpenAIAccountCache(options.cacheDirectory, openai.models) : null;
    if (options.allowNetwork === false) {
      if (cached) {
        openai.models = cached.models;
      } else {
        openai.models = [];
        openai.warning = openAIOfflineUncachedWarning;
      }
      return catalog;
    }
    if (options.force === false && cached && Date.now() - cached.updatedAt < OPENAI_ACCOUNT_CACHE_TTL_MS) {
      openai.models = cached.models;
      return catalog;
    }
    if (options.skipOpenAIOnOAuthFailure) {
      openai.models = cached ? cached.models : [];
      openai.warning = openAIOAuthRefreshWarning;
      return catalog;
    }
    try {
      const auth = await runtime.getAuth('openai', { signal });
      if (!auth?.auth.apiKey) throw new ModelsError('oauth', 'Missing subscription authentication');
      const response = await request('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${auth.auth.apiKey}` }, signal,
      });
      if (!response.ok) {
        throw new Error(response.status === 401 || response.status === 403
          ? `Account auth rejected (HTTP ${response.status})`
          : `Account model discovery failed (HTTP ${response.status})`);
      }
      openai.models = selectChatGPTModels(await response.json(), openai.models);
      if (!openai.models.length) throw new Error('No supported account models');
      if (options.cacheDirectory) {
        await writeOpenAIAccountCache(options.cacheDirectory, openai.models).catch(() => {});
      }
    } catch (error) {
      // 账号专属的模型查询失败不应阻断其他供应商认证与模型发现；
      // 不能退回可能不属于此 ChatGPT 订阅账号的 API Key 默认模型列表，但可保留上次成功的订阅缓存。
      const { kind, reason } = classifyProviderError(error);
      options.onProviderError?.({ provider: 'openai', kind, reason });
      openai.models = cached ? cached.models : [];
      openai.warning = kind === 'oauth' ? openAIOAuthRefreshWarning
        : kind === 'region' ? openAIRegionWarning
          : cached ? openAICachedRefreshWarning : openAIUncachedWarning;
    }
  }
  return catalog;
}

export async function refreshPiCatalog(
  runtime: ModelRuntime,
  options: {
    providers?: readonly string[];
    force?: boolean;
    signal?: AbortSignal;
    cacheDirectory?: string;
    onProviderError?: (detail: ProviderRefreshFailure) => void;
  } = {},
): Promise<PiCatalog> {
  const refreshSignal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const result = await runtime.refresh({ allowNetwork: true, providers: options.providers, force: options.force ?? true, signal: refreshSignal });
  const openaiError = result.errors.get('openai');
  const openaiErrorInfo = openaiError ? classifyProviderError(openaiError) : null;
  const openaiOAuthFailed = openaiErrorInfo?.kind === 'oauth';
  const callerCancelled = Boolean(
    options.signal?.aborted
    && !(options.signal.reason instanceof Error && options.signal.reason.name === 'TimeoutError'),
  );
  const discoverySignal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const catalog = await piCatalog(runtime, discoverySignal, fetch, {
    allowNetwork: !callerCancelled,
    force: options.force ?? true,
    cacheDirectory: options.cacheDirectory,
    skipOpenAIOnOAuthFailure: openaiOAuthFailed,
    onProviderError: options.onProviderError,
  });
  const abortedProviders = new Set<string>();
  if (result.aborted && !callerCancelled) {
    for (const provider of catalog) {
      if (provider.configured && (!options.providers || options.providers.includes(provider.id))) abortedProviders.add(provider.id);
    }
  }
  for (const provider of catalog) {
    const error = result.errors.get(provider.id);
    const abortedOnly = !error && abortedProviders.has(provider.id);
    if (!error && !abortedOnly) continue;
    const info = error ? classifyProviderError(error) : { kind: 'network' as const, reason: 'aborted' };
    options.onProviderError?.({ provider: provider.id, kind: info.kind, reason: info.reason });
    if (provider.id === 'openai') {
      if (info.kind === 'oauth') provider.warning = openAIOAuthRefreshWarning;
      else if (info.kind === 'region') provider.warning = openAIRegionWarning;
      else if (!provider.warning) provider.warning = provider.models.length > 0 ? catalogRefreshWarning : openAIUncachedWarning;
      continue;
    }
    const warning = info.kind === 'oauth' ? oauthRefreshWarning : info.kind === 'region' ? regionRefreshWarning : catalogRefreshWarning;
    provider.warning = [provider.warning, warning].filter(Boolean).join(' ');
  }
  return catalog;
}

export async function probePiModel(
  runtime: Pick<ModelRuntime, 'getModel' | 'completeSimple'>,
  input: { provider: string; model: string; signal?: AbortSignal },
): Promise<{ ok: boolean; message: string }> {
  const modelObj = runtime.getModel(input.provider, input.model);
  if (!modelObj) {
    return { ok: false, message: '模型目录中暂未找到所选模型。' };
  }
  const probeSignal = input.signal
    ? AbortSignal.any([input.signal, AbortSignal.timeout(20000)])
    : AbortSignal.timeout(20000);
  try {
    const response = await runtime.completeSimple(
      modelObj,
      { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] },
      { maxTokens: 16, signal: probeSignal },
    );
    if (response.stopReason === 'error' || response.stopReason === 'aborted') {
      const failure = classifyModelFailure(response.stopReason, response.errorMessage, {
        rawStopReason: response.rawStopReason,
        diagnostics: response.diagnostics,
      });
      const summary = modelFailureMessage(failure);
      return {
        ok: false,
        message: failure.detail ? `${summary}（${failure.detail.slice(0, 120)}）` : summary,
      };
    }
    return { ok: true, message: '连接正常，模型可正常调用。' };
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const stopReason = probeSignal.aborted ? 'aborted' : 'error';
    const failure = classifyModelFailure(stopReason, raw);
    const summary = modelFailureMessage(failure);
    return {
      ok: false,
      message: failure.detail ? `${summary}（${failure.detail.slice(0, 120)}）` : summary,
    };
  }
}

/**
 * One-shot structured inference for the background Dreamer. It never touches a conversation
 * session file: the control worker calls it directly and reports usage back to the host.
 */
export async function completePiJson(
  runtime: Pick<ModelRuntime, 'getModel' | 'completeSimple'>,
  input: {
    provider: string;
    model: string;
    thinkingLevel: ThinkingLevel;
    systemPrompt: string;
    userPrompt: string;
    signal: AbortSignal;
  },
): Promise<{ rawText: string; usage?: { inputTokens: number; outputTokens: number; totalTokens: number } }> {
  const modelObj = runtime.getModel(input.provider, input.model);
  if (!modelObj) throw new UserError('模型目录中暂未找到所选模型。', 404);
  const response = await runtime.completeSimple(modelObj, {
    systemPrompt: input.systemPrompt,
    messages: [{ role: 'user', content: input.userPrompt, timestamp: Date.now() }],
  }, { maxTokens: 4096, signal: input.signal,
    ...(input.thinkingLevel === 'off' ? {} : { reasoning: input.thinkingLevel }) });
  if (response.stopReason === 'error' || response.stopReason === 'aborted') {
    if (response.stopReason === 'aborted' || input.signal.aborted) throw new UserError('模型操作已取消。', 409);
    throw new UserError(modelFailureMessage(classifyModelFailure(response.stopReason, response.errorMessage, {
      rawStopReason: response.rawStopReason, diagnostics: response.diagnostics,
    })), 400);
  }
  const rawText = response.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('')
    .trim();
  if (!rawText) throw new UserError('模型没有返回认知整理结果。', 400);
  return {
    rawText: rawText.slice(0, 64000),
    usage: {
      inputTokens: response.usage.input,
      outputTokens: response.usage.output,
      totalTokens: response.usage.totalTokens,
    },
  };
}
