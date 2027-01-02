import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const waitForIo = delay;

export const fixtureModel = {
  providerId: 'deepseek', modelId: 'deepseek-v4-pro', api: 'openai-completions',
  contextWindow: 200_000, maxTokens: 8192, cost: { input: 50, output: 5, cacheRead: 1, cacheWrite: 50 },
};
export const usage = {
  input: 60_000, output: 6, cacheRead: 1, cacheWrite: 0, totalTokens: 60007,
  cost: { input: 3, output: 0.00003, cacheRead: 0.000001, cacheWrite: 0, total: 3.000031 },
};
export const reply = (text = '完成') => ({ ok: true, stopReason: 'stop', text, usage });
export const input = text => ({ id: randomUUID(), text });
export async function newProfile(t) {
  const root = await mkdtemp(join(tmpdir(), 'wick-v2-home-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
export async function until(condition, label = '未发生预期变化') {
  for (let i = 0; i < 600; i++) {
    if (await condition()) return;
    await waitForIo(1);
  }
  assert.fail(label);
}
