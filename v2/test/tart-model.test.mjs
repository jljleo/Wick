import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stageModel } from '../scripts/tart-model.mjs';

test('本地推理只带选中的权重、服务和同目录依赖，不带相邻凭据', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wick-gguf-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const inputs = join(dir, 'tools');
  await mkdir(inputs);
  for (const file of ['test.gguf', 'other.gguf', 'server', 'token', 'libllama.1.dylib', 'private.dylib']) {
    await writeFile(join(inputs, file), 'test', { mode: 0o700 });
  }
  await symlink('libllama.1.dylib', join(inputs, 'libllama.dylib'));
  const out = join(dir, 'out');
  await stageModel(out, { WICK_TEST_GGUF: join(inputs, 'test.gguf'), WICK_TEST_LLAMA_SERVER: join(inputs, 'server') });
  assert.deepEqual((await readdir(out)).sort(), ['bin', 'test.gguf']);
  assert.deepEqual((await readdir(join(out, 'bin'))).sort(), ['libllama.1.dylib', 'libllama.dylib', 'llama-server']);
});

test('拒绝把越出工具目录的符号链接当作推理库', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wick-gguf-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'tools'));
  const server = join(dir, 'tools/server');
  const model = join(dir, 'test.gguf');
  await writeFile(server, 'fixture', { mode: 0o700 });
  await writeFile(model, 'fixture');
  await symlink(model, join(dir, 'tools/libggml.dylib'));
  await assert.rejects(stageModel(join(dir, 'out'), {
    WICK_TEST_GGUF: model, WICK_TEST_LLAMA_SERVER: server,
  }), /同一目录/);
});
