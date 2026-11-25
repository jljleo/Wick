import { net } from 'electron';
import { readFileSync, appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Utility-process transport boundary: public catalog requests are replayed from a test-owned file.
Object.defineProperty(net, 'fetch', { configurable: true, writable: true, value: async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  assert.equal(url.origin, 'https://pi.dev');
  assert.equal(url.pathname, '/api/models/providers/kimi-coding');
  assert.equal(new Headers(init?.headers).has('authorization'), false);
  appendFileSync(process.env.GOALLEAD_CATALOG_LOG, `${url.pathname}${url.search}\n`);
  const fixture = JSON.parse(readFileSync(process.env.GOALLEAD_CATALOG_FIXTURE, 'utf8'));
  if (fixture.delayMs) await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, fixture.delayMs);
    init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('synthetic catalog refresh cancelled')); }, { once: true });
  });
  return new Response(fixture.status === 200 ? JSON.stringify(fixture.models) : 'synthetic unavailable', {
    status: fixture.status,
    headers: { 'content-type': 'application/json', 'last-modified': new Date(Date.now() + 86_400_000).toUTCString() },
  });
} });
