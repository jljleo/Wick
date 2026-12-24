import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  inspectAcceptanceProfile,
  inspectAppCodeSignature,
  prepareAcceptanceProfile,
  probeAcceptancePermissions,
} from '../scripts/m1-acceptance-state.mjs';

async function createMockBundle(root, scriptBody) {
  const appBundle = join(root, 'Wick.app');
  const helperDir = join(appBundle, 'Contents/Resources/native');
  const helperPath = join(helperDir, 'wick-helper');
  await mkdir(helperDir, { recursive: true });
  await writeFile(helperPath, `#!/usr/bin/env node\n${scriptBody}\n`);
  await chmod(helperPath, 0o755);
  return appBundle;
}

test('验收 profile 固定 LeftOption 并复制本地语音模型', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-acceptance-state-test-'));
  const profile = join(root, 'profile');
  const source = join(root, 'source-models');
  try {
    await mkdir(join(source, 'stt-sensevoice-int8'), { recursive: true });
    await mkdir(join(source, 'vad-silero'), { recursive: true });
    await writeFile(join(source, 'stt-sensevoice-int8', 'model.int8.onnx'), 'fixture');
    await writeFile(join(source, 'stt-sensevoice-int8', 'tokens.txt'), 'fixture');
    await writeFile(join(source, 'vad-silero', 'silero_vad.onnx'), 'fixture');
    await prepareAcceptanceProfile({ profile, modelsSource: source });
    const settings = JSON.parse(await readFile(join(profile, 'data', 'voice-settings.json'), 'utf8'));
    assert.equal(settings.voiceHotkey, 'LeftOption');
    assert.equal(settings.ttsEnabled, true);
    const report = await inspectAcceptanceProfile({ profile, modelsSource: source });
    assert.equal(report.ok, true);
    assert.deepEqual(report.installedModels, ['vad-silero', 'stt-sensevoice-int8']);
    assert.equal(report.modelFileCount, 3);
    await rm(join(profile, 'data/models/voice/stt-sensevoice-int8/tokens.txt'));
    const partial = await inspectAcceptanceProfile({ profile, modelsSource: source });
    assert.equal(partial.ok, false);
    assert.deepEqual(partial.installedModels, ['vad-silero']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('验收修复不得覆盖损坏的偏好或让两个快捷键都占用 LeftOption', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'wick-acceptance-conflict-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const input = { profile, modelsSource: join(profile, 'missing') };
  await prepareAcceptanceProfile(input);
  const file = join(profile, 'data', 'voice-settings.json');
  const voice = JSON.parse(await readFile(file, 'utf8'));
  const original = JSON.stringify({ ...voice, voiceHotkey: 'RightOption',
    dictationHotkey: 'LeftOption', autoSendAfterTranscription: false });
  for (const content of [original, '{']) {
    await writeFile(file, content);
    await assert.rejects(prepareAcceptanceProfile(input));
    assert.equal(await readFile(file, 'utf8'), content);
  }
  await writeFile(file, JSON.stringify({ ...voice, dictationHotkey: 'LeftOption' }));
  const report = await inspectAcceptanceProfile(input);
  assert.ok(report.violations.some(message => message.includes('语音配置')));
});

test('验收 profile 检查会报告错误的快捷键', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-acceptance-state-test-'));
  const profile = join(root, 'profile');
  try {
    await mkdir(join(profile, 'data'), { recursive: true });
    await writeFile(join(profile, 'data', 'voice-settings.json'), JSON.stringify({ voiceHotkey: 'RightOption' }));
    const report = await inspectAcceptanceProfile({ profile, modelsSource: join(root, 'missing') });
    assert.equal(report.ok, false);
    assert.ok(report.violations.some(message => message.includes('LeftOption')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('probeAcceptancePermissions 核验权限、tapActive 与可选签名标识', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-acceptance-probe-test-'));
  try {
    const helperScript = (tapActive, microphone = 'granted') => `
      import { createInterface } from 'node:readline';
      process.stdout.write(JSON.stringify({ v: 1, kind: 'event', event: 'ready' }) + '\\n');
      const rl = createInterface({ input: process.stdin });
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.cmd === 'get_desktop_permissions') {
          process.stdout.write(JSON.stringify({ v: 1, kind: 'response', id: msg.id, ok: true, data: { accessibility: 'granted', screenRecording: 'granted' } }) + '\\n');
        } else if (msg.cmd === 'get_speech_permissions') {
          process.stdout.write(JSON.stringify({ v: 1, kind: 'response', id: msg.id, ok: true, data: { microphone: '${microphone}' } }) + '\\n');
        } else if (msg.cmd === 'set_voice_hotkey') {
          process.stdout.write(JSON.stringify({ v: 1, kind: 'response', id: msg.id, ok: true, data: { key: msg.key, holdMs: msg.holdMs, tapActive: ${tapActive}, accessibility: 'granted' } }) + '\\n');
        } else if (msg.cmd === 'shutdown') {
          process.stdout.write(JSON.stringify({ v: 1, kind: 'response', id: msg.id, ok: true, data: {} }) + '\\n');
          process.exit(0);
        }
      });
    `;

    const okBundle = await createMockBundle(join(root, 'ok'), helperScript(true));
    const okReport = await probeAcceptancePermissions({
      appBundle: okBundle,
      expectedSignIdentity: 'Wick Local Dev',
      runCodesign: async () => 'Identifier=com.wick.app\nAuthority=Wick Local Dev\n',
    });
    assert.equal(okReport.ok, true);
    assert.equal(okReport.tapActive, true);
    assert.equal(okReport.hotkey, 'left_option');
    assert.equal(okReport.signatureAuthority, 'Wick Local Dev');

    const mutedBundle = await createMockBundle(join(root, 'muted'), helperScript(true, 'denied'));
    const muted = await probeAcceptancePermissions({ appBundle: mutedBundle });
    assert.equal(muted.ok, false);
    assert.ok(muted.violations.some(v => v.includes('麦克风')));

    const badTapBundle = await createMockBundle(join(root, 'bad-tap'), helperScript(false));
    const badTapReport = await probeAcceptancePermissions({ appBundle: badTapBundle });
    assert.equal(badTapReport.ok, false);
    assert.equal(badTapReport.tapActive, false);
    assert.ok(badTapReport.violations.some(v => v.includes('监听未激活')));

    const crashBundle = await createMockBundle(join(root, 'crash'), 'process.stderr.write("boom"); process.exit(2);');
    const started = Date.now();
    const crashReport = await probeAcceptancePermissions({ appBundle: crashBundle });
    assert.equal(crashReport.ok, false);
    assert.ok(Date.now() - started < 3000, 'helper 崩溃应立即失败而不是等待 5s 超时');
    assert.ok(crashReport.violations.some(v => v.includes('boom')));

    const sigMismatch = await inspectAppCodeSignature({
      appBundle: okBundle,
      expectedIdentity: 'Wick Local Dev',
      runCodesign: async () => 'Signature=adhoc\n',
    });
    assert.equal(sigMismatch.ok, false);
    assert.ok(sigMismatch.violations[0].includes('签名标识不匹配'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
