import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

test('本地窗口验证默认走 Tart，预览先构建，已有开发包不重打', () => {
  assert.equal(scripts['smoke:v2'], 'npm run build:v2 && node v2/scripts/tart.mjs preview');
  assert.equal(scripts['smoke:package:v2'], 'node v2/scripts/tart.mjs packaged');
  assert.equal(scripts['verify:v2'], 'node v2/scripts/tart.mjs');
});

test('本地模型的真实设置窗也在虚拟机运行', () => {
  assert.equal(scripts['test:local-model:v2'], 'node v2/scripts/tart.mjs local-model');
});
