import { randomUUID } from 'node:crypto';
import type { AuthInteraction } from '@earendil-works/pi-ai';
import { authState, type AuthMethod, type AuthState } from '../core/model.ts';
import { loginHosts } from './admission.ts';

const routes = new Map([
  ['openai', '/api/accounts/authorize'], ['anthropic', '/oauth/authorize'], ['openrouter', '/auth'],
]);

export function trustedLogin(id: string, address: string) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !loginHosts.get(id)?.includes(url.hostname) || (routes.has(id) && routes.get(id) !== url.pathname)) {
    throw new Error('unsafe');
  }
  return url;
}

export function interaction(
  owner: number, providerId: string, method: AuthMethod, open: (url: string) => Promise<void>,
  changed: () => void, lifetime: number,
) {
  const cancel = new AbortController();
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(lifetime)]);
  const state: AuthState = {
    providerId, method, operationId: randomUUID(), step: { kind: 'waiting', id: randomUUID() },
  };
  let respond: ((value: string) => void) | undefined;
  let callback: string | null = null;

  function step(value: unknown) {
    const parsed = authState.shape.step.safeParse(value);
    if (!parsed.success) throw new Error('unsupported');
    state.step = parsed.data;
    changed();
  }

  const io: AuthInteraction = {
    signal,
    async prompt(prompt) {
      const active = prompt.signal ? AbortSignal.any([signal, prompt.signal]) : signal;
      active.throwIfAborted();
      const kind = prompt.type === 'text' && providerId.startsWith('cloudflare-')
        ? prompt.message.includes('Gateway') ? 'gateway' : 'account' : prompt.type;
      return new Promise<string>((resolve, reject) => {
        const abort = () => {
          respond = undefined;
          reject(new Error('cancelled'));
        };
        active.addEventListener('abort', abort, { once: true });
        respond = value => {
          active.removeEventListener('abort', abort);
          respond = undefined;
          step({ kind: 'waiting', id: randomUUID() });
          resolve(value);
        };
        step(prompt.type === 'select' ? { kind, id: randomUUID(), options: prompt.options.map(o => o.id) }
          : { kind, id: randomUUID() });
      });
    },
    notify(event) {
      if (signal.aborted || method !== 'oauth' || (event.type !== 'auth_url' && event.type !== 'device_code')) return;
      try {
        const url = trustedLogin(providerId, event.type === 'auth_url' ? event.url : event.verificationUri);
        if (providerId === 'openrouter') callback = url.searchParams.get('callback_url');
        if (event.type === 'device_code') step({ kind: 'device', id: randomUUID(), code: event.userCode });
        void open(url.href).catch(() => cancel.abort(new Error('auth')));
      } catch {
        // Let Pi leave the callback server through its own finally block.
        cancel.abort(new Error('unsafe'));
      }
    },
  };

  return {
    state, owner, io, signal, cancel: () => cancel.abort(new Error('cancelled')),
    answer(stepId: string, value: string) {
      if (state.step.id !== stepId || !respond || signal.aborted) throw new Error('stale');
      if (state.step.kind === 'select' && !state.step.options.some(o => o === value)) throw new Error('invalid');
      if (state.step.kind === 'manual_code' && providerId === 'openrouter' &&
          (!callback || !value.startsWith(callback + '?'))) throw new Error('invalid');
      respond(value);
    },
  };
}
