import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authenticationFailure } from '../src/pi-auth.ts';

test('认证错误说明失败阶段，不转发 SDK 的令牌、授权码或响应正文', () => {
  const secret = 'fixture-secret-do-not-forward';
  const cases = [
    { error: new Error(`OpenAI Codex token exchange failed (400): ${secret}`), expected: /HTTP 400/ },
    { error: new Error(`OpenAI Codex token exchange response missing fields: ${secret}`), expected: /令牌信息不完整/ },
    { error: new Error(`Failed to extract accountId from token ${secret}`), expected: /账号标识/ },
    { error: new Error(`State mismatch ${secret}`), expected: /回调/ },
    { error: new Error('fetch failed', { cause: { code: 'ECONNRESET', detail: secret } }), expected: /网络或代理/ },
    { error: new Error(`EACCES: ${secret}`), expected: /权限和磁盘/ },
    { error: new Error(secret), expected: /未能确认凭证已保存/ },
  ];
  for (const item of cases) {
    const result = authenticationFailure(item.error);
    assert.match(result, item.expected); assert.ok(!result.includes(secret));
  }
});
