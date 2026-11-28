import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPiFetch } from '../src/pi/pi-network.ts';

test('BUG-0046：Pi worker 可将 SDK global fetch 切到 Electron Chromium 网络栈', async () => {
  const original = globalThis.fetch;
  const calls: Array<{ input: string | URL | Request; init?: RequestInit }> = [];
  const response = new Response('ok', { status: 200 });
  const chromiumFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ input, init });
    return response;
  }) as typeof fetch;
  try {
    installPiFetch(chromiumFetch);
    const result = await fetch('https://example.invalid/token', { method: 'POST' });
    assert.equal(result, response);
    assert.equal(calls.length, 1);
    assert.equal(String(calls[0]?.input), 'https://example.invalid/token');
    assert.equal(calls[0]?.init?.method, 'POST');
  } finally {
    globalThis.fetch = original;
  }
});
