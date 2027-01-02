import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile, readFile, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyBundle } from '../scripts/prepare-voice.mjs';

test('native voice packaging rejects altered, linked or non-executable copies and preserves the build', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wick-voice-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const native = join(root, 'Wick V2.app/Contents/Resources/native');
  const source = join(root, 'dist/native');
  await mkdir(native, { recursive: true });
  await mkdir(source, { recursive: true });
  const helper = join(source, 'wick-voice');
  const bundled = join(native, 'wick-voice');
  const verify = () => verifyBundle({ appOutDir: root, packager: { projectDir: root } });
  await writeFile(helper, 'binary', { mode: 0o755 });
  await writeFile(bundled, 'binary', { mode: 0o755 });
  await verify();
  await writeFile(bundled, 'changed');
  await assert.rejects(verify(), /wick-voice/);
  await writeFile(bundled, 'binary');
  await chmod(bundled, 0o644);
  await assert.rejects(verify(), /wick-voice/);
  await rm(bundled);
  await symlink(helper, bundled);
  await assert.rejects(verify(), /wick-voice/);
  assert.equal(await readFile(helper, 'utf8'), 'binary');
});

test('the native helper explains on-demand sharing without promising uploads never happen', async () => {
  const { verifyHelperPrivacy } = await import('../scripts/prepare-voice.mjs');
  assert.throws(() => verifyHelperPrivacy('NSScreenCaptureUsageDescription 不会写入磁盘或上传'), /wick-helper/);
});

test('screen permission describes both triggers, the cursor display, sharing and cancellation', async () => {
  const { voicePrivacy } = await import('../scripts/prepare-voice.mjs');
  const text = voicePrivacy.NSScreenCaptureUsageDescription;
  assert.match(text, /发送文字.*松开语音输入键.*指针所在屏幕/);
  assert.match(text, /当前模型可按需查看/);
  assert.match(text, /取消语音.*丢弃/);
  assert.doesNotMatch(text, /当前窗口|取消语音不会截图/);
});
