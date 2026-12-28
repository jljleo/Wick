import { AsyncLocalStorage } from 'node:async_hooks';
import type { ProviderIssue } from '../core/model.ts';

export const piScope = new AsyncLocalStorage<boolean>();
export type CatalogTrace = { accountStatus?: number; publicStatus?: number; allowed?: Set<string> };
export const catalogTrace = new AsyncLocalStorage<CatalogTrace>();

export type Renewal = { provider: string; issue?: ProviderIssue };
export const renewal = new AsyncLocalStorage<Renewal>();

// Pi wraps renewal errors differently per provider, and lazy streams discard their causes.
export function observeRenewals(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const current = renewal.getStore();
    if (!current) {
      const trace = catalogTrace.getStore();
      const response = await send(input, init);
      if (!trace) return response;
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.origin === 'https://pi.dev') trace.publicStatus = response.status;
      if (url.href === 'https://radius.pi.dev/v1/config') trace.accountStatus = response.status;
      if (url.href === 'https://openrouter.ai/api/v1/models/user') {
        trace.accountStatus = response.status;
        if (response.ok) {
          const body = await response.clone().json();
          if (Array.isArray(body?.data)) trace.allowed = new Set(body.data.map((item: { id?: string }) => item?.id));
        }
      }
      return response;
    }
    const response = await send(input, init).catch(error => {
      current.issue = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'offline';
      throw error;
    });
    current.issue = 'offline';
    const { status } = response;
    if (response.ok) current.issue = undefined;
    else if (status === 429) current.issue = 'limited';
    else if (status === 401 || (status === 403 && ['kimi-coding', 'meta'].includes(current.provider))) {
      current.issue = 'reconnect';
    } else if (status === 400) {
      const body = await response.clone().json().catch(() => null);
      current.issue = body?.error === 'invalid_grant' || body?.error === 'invalid_token' ? 'reconnect' : 'denied';
    } else if (status === 403) current.issue = 'denied';
    return response;
  };
}
