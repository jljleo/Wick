import { mkdir, readFile, writeFile, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Type } from 'typebox';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { defineTool, ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { AgentToolResult } from '@earendil-works/pi-coding-agent';
import { UserError } from './domain.ts';
import { git, localFiles, repository, safeFile } from './repository.ts';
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

/** Host-defined read tools: no shell, writes, default extensions, or resource discovery. */
export function createRepositoryTools(cwd: string) {
  const textResult = (text: string): AgentToolResult<Record<string, never>> => ({ content: [{ type: 'text', text }], details: {} });
  const files = async (prefix: string, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    let names: string[];
    try { await repository(cwd); names = [...new Set((await git(cwd, ['ls-files', '-c', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean))]; }
    catch { names = await localFiles(cwd,signal); }
    const result: string[] = [];
    for (const name of names.filter(name => name.startsWith(prefix)).slice(0, 3000)) {
      signal?.throwIfAborted();
      try { await safeFile(cwd, name); result.push(name); } catch { /* Omit sensitive and outside paths. */ }
    }
    return result;
  };
  return [
    defineTool({ name: 'list_repo', label: '列出仓库文件', description: '列出仓库内可读取的文件，最多返回 500 个；可按相对路径前缀缩小范围。',
      parameters: Type.Object({ prefix: Type.String({ maxLength: 1000 }) }),
      execute: async (_id, { prefix }, signal) => { const names = await files(prefix, signal); return textResult(JSON.stringify({ files: names.slice(0, 500), truncated: names.length > 500 })); },
    }),
    defineTool({ name: 'read_repo', label: '读取仓库来源', description: '读取仓库相对路径的指定行（每次最多 300 行），拒绝凭证、目录和仓库外符号链接。',
      parameters: Type.Object({ path: Type.String({ minLength: 1, maxLength: 1000 }), startLine: Type.Integer({ minimum: 1 }), endLine: Type.Integer({ minimum: 1 }) }),
      execute: async (_id, params, signal) => {
        signal?.throwIfAborted();
        if (params.endLine < params.startLine || params.endLine - params.startLine >= 300) throw new UserError('每次读取最多 300 行。');
        const file = await safeFile(cwd, params.path);
        if (file.size > 1024 * 1024) throw new UserError('文件超过 1 MB，请缩小来源。');
        const lines = (await readFile(file.path, { encoding: 'utf8', signal })).split('\n');
        const output = lines.slice(params.startLine - 1, params.endLine).map((line, i) => `${params.startLine + i}: ${line}`).join('\n');
        return textResult(output.slice(0, 24000));
      },
    }),
    defineTool({ name: 'search_repo', label: '搜索仓库', description: '按字面文字搜索仓库，可用相对路径前缀限定；最多扫描 300 文件、4 MB，返回 80 条匹配。',
      parameters: Type.Object({ query: Type.String({ minLength: 1, maxLength: 300 }), prefix: Type.String({ maxLength: 1000 }) }),
      execute: async (_id, { query, prefix }, signal) => {
        const names = await files(prefix, signal); const matches: { path: string; line: number; text: string }[] = [];
        let bytes = 0; let scanned = 0;
        for (const name of names.slice(0, 300)) {
          signal?.throwIfAborted();
          const file = await safeFile(cwd, name);
          if (file.size > 256000 || bytes + file.size > 4_000_000) continue;
          const text = await readFile(file.path, { encoding: 'utf8', signal }); bytes += file.size; scanned++;
          if (text.includes('\0')) continue;
          for (const [index, line] of text.split('\n').entries()) {
            if (line.toLowerCase().includes(query.toLowerCase())) matches.push({ path: name, line: index + 1, text: line.slice(0, 500) });
            if (matches.length >= 80) break;
          }
          if (matches.length >= 80) break;
        }
        return textResult(JSON.stringify({ matches, scanned, limited: scanned < names.length || matches.length >= 80 }));
      },
    }),
  ];
}
