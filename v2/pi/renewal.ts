import { AsyncLocalStorage } from 'node:async_hooks';
import type { ProviderIssue } from '../core/model.ts';

export type Renewal = { provider: string; issue?: ProviderIssue };
export const renewal = new AsyncLocalStorage<Renewal>();

// Pi wraps renewal errors differently per provider, and lazy streams discard their causes.
export function observeRenewals(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const current = renewal.getStore();
    if (!current) return send(input, init);
    current.issue = 'offline';
    const response = await send(input, init);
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
