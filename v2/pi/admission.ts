import { z } from 'zod';
import type { Credential, Provider } from '@earendil-works/pi-ai';
import type { AuthMethod } from '../core/model.ts';

const keyProviders = new Set([
  'ant-ling', 'anthropic', 'baseten', 'cerebras', 'cloudflare-ai-gateway', 'cloudflare-workers-ai',
  'deepseek', 'fireworks', 'github-copilot', 'google', 'google-vertex', 'groq', 'huggingface',
  'kimi-coding', 'meta', 'minimax', 'minimax-cn', 'mistral', 'moonshotai', 'moonshotai-cn',
  'nvidia', 'openai', 'opencode', 'opencode-go', 'openrouter', 'qwen-token-plan', 'qwen-token-plan-cn',
  'qwen-token-plan-individual', 'qwen-token-plan-individual-cn', 'radius', 'together',
  'vercel-ai-gateway', 'xai', 'xiaomi', 'xiaomi-token-plan-ams', 'xiaomi-token-plan-cn',
  'xiaomi-token-plan-sgp', 'zai', 'zai-coding-cn',
]);

export const loginHosts = new Map([
  ['openai', ['auth.openai.com']],
  ['anthropic', ['claude.ai']], ['openrouter', ['openrouter.ai']],
  ['kimi-coding', ['auth.kimi.com', 'www.kimi.com', 'kimi.com']],
  ['meta', ['auth.meta.com', 'www.meta.com', 'meta.ai', 'www.meta.ai']],
  ['radius', ['radius.pi.dev', 'pi.dev']], ['xai', ['auth.x.ai', 'accounts.x.ai', 'x.ai']],
]);

export function methods(provider: Provider): AuthMethod[] {
  const allowed: AuthMethod[] = [];
  if (loginHosts.has(provider.id) && provider.auth.oauth?.login) allowed.push('oauth');
  if (keyProviders.has(provider.id) && provider.auth.apiKey?.login) allowed.push('api_key');
  return allowed;
}

const literal = z.string().min(1).max(8192).regex(/^[!-~]+$/).refine(key => !/^[!$]|\$[({]/.test(key));
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const apiKey = z.object({
  type: z.literal('api_key'), key: literal,
  env: z.object({ CLOUDFLARE_ACCOUNT_ID: identifier, CLOUDFLARE_GATEWAY_ID: identifier.optional() }).strict().optional(),
}).strict();
const oauth = z.object({
  type: z.literal('oauth'), access: z.string().min(1), refresh: z.string(), expires: z.number().finite(),
  clientId: z.string().optional(), scopes: z.array(z.string()).optional(),
  gateway: z.literal('https://radius.pi.dev').optional(), scope: z.string().optional(),
}).strict();
export const credential = z.discriminatedUnion('type', [apiKey, oauth]);

export function validateCredential(id: string, value: Credential) {
  const parsed = credential.safeParse(value);
  if (!parsed.success) throw new Error('unsafe');
  const entry = parsed.data;
  if (entry.type === 'api_key') {
    if (!keyProviders.has(id) || (id === 'google-vertex' && /^(gcp-vertex-credentials|<[^>]+>)$/.test(entry.key)) ||
        id.startsWith('cloudflare-') !== !!entry.env || (id === 'cloudflare-ai-gateway') !== !!entry.env?.CLOUDFLARE_GATEWAY_ID) {
      throw new Error('unsafe');
    }
  } else if (!loginHosts.has(id) || (id === 'radius' && !entry.gateway)) throw new Error('unsafe');
  return entry;
}

export function requireLocalAuth(id: string) {
  const host = process.env.PI_OAUTH_CALLBACK_HOST;
  if ((host && host !== '127.0.0.1') ||
      (id === 'kimi-coding' && (process.env.KIMI_CODE_OAUTH_HOST || process.env.KIMI_OAUTH_HOST))) {
    throw new Error('unsafe');
  }
}
