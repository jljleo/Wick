import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('model staging refuses bad archives and linked or changed copies without replacing other resources', async t => {
  const { prepare, verifyFile } = await import('../scripts/prepare-voice.mjs');
  const root = await mkdtemp(join(tmpdir(), 'wick-voice-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const archive = join(root, 'bad.tar.bz2');
  const saved = join(root, 'model', 'model.onnx');
  await mkdir(join(root, 'model'));
  await writeFile(saved, 'existing');
  await writeFile(archive, 'invalid compressed data');
  await assert.rejects(prepare(root, archive), /校验/);
  assert.equal(await readFile(saved, 'utf8'), 'existing');
  await assert.rejects(verifyFile(saved, 'wrong'), /校验/);
  const link = join(root, 'alias');
  await symlink(saved, link);
  await assert.rejects(verifyFile(link, 'unused'), /语音资源/);
});
