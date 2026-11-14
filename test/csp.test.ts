import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentSecurityPolicy } from '../src/electron/csp.mjs';

const nonce = 'test-nonce';
const policy = contentSecurityPolicy(nonce);

test('production CSP permits dynamic Radix styles through the page nonce', () => {
  assert.match(policy, /style-src 'self' 'nonce-test-nonce'/);
  assert.doesNotMatch(policy, /sha256-|unsafe-inline|unsafe-eval/);
  assert.match(policy, /(?:^|; )connect-src 'none'(?:;|$)/);
});

test('production CSP does not weaken scripts or styles with unsafe directives', () => {
  assert.match(policy, /script-src 'self'/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
});

test('development CSP permits the Vite nonce scripts, styles, and local HMR socket', () => {
  const development = contentSecurityPolicy(nonce, 'http://localhost:5173');
  assert.match(development, /script-src 'self' 'nonce-test-nonce'/);
  assert.match(development, /style-src 'self' 'nonce-test-nonce'/);
  assert.match(development, /connect-src 'self' ws:\/\/localhost:5173/);
  assert.doesNotMatch(development, /unsafe-inline|unsafe-eval/);
});

test('development CSP rejects non-local or credentialed origins', () => {
  for (const origin of ['https://localhost:5173', 'http://localhost.evil.example:5173', 'http://user@localhost:5173']) {
    assert.throws(() => contentSecurityPolicy(nonce, origin), /开发 CSP|URL/);
  }
});
