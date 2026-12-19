import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectDoctorReport, formatDoctorReport, redactSecrets, resolveUserDataDir } from '../scripts/doctor.mjs';

test('redactSecrets masks tokens, JWTs, API keys, and URL credentials', () => {
  const raw = 'Authorization: Bearer tok_abc.123 key=sk-live-secret-999 jwt=eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.secret_sig proxy=http://alice:topsecret@127.0.0.1:7891';
  const cleaned = redactSecrets(raw);
  for (const secret of ['tok_abc.123', 'sk-live-secret-999', 'secret_sig', 'topsecret']) {
    assert.equal(cleaned.includes(secret), false, `expected "${secret}" to be redacted`);
  }
});

test('collectDoctorReport summarizes auth/caches/logs and never leaks credentials', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'goallead-doctor-'));
  const now = Date.parse('2026-11-25T12:00:00.000Z');
  try {
    await mkdir(join(userData, 'data', 'pi'), { recursive: true });
    await mkdir(join(userData, 'logs'), { recursive: true });

    await writeFile(join(userData, 'data', 'pi', 'auth.json'), JSON.stringify({
      openai: {
        type: 'oauth',
        access: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.secret_sig',
        refresh: 'rt_super_secret_refresh',
        expires: now - 60_000,
        clientId: 'app_client_secret_id',
      },
      'kimi-coding': { type: 'api_key', apiKey: 'sk-live-secret-999' },
    }));
    await writeFile(join(userData, 'data', 'pi', 'settings.json'), JSON.stringify({
      version: 3,
      agent: { provider: 'openai', model: 'gpt-6-luna', thinkingLevel: 'low' },
      timeoutMinutes: 5,
      maxTurns: 16,
    }));
    await writeFile(join(userData, 'data', 'pi', 'models-cache.json'), JSON.stringify({
      openai: { models: [{ id: 'gpt-6-luna' }, { id: 'gpt-5' }], checkedAt: now - 30_000, lastModified: 'Wed, 25 Nov 2026 10:00:00 GMT' },
    }));
    await writeFile(join(userData, 'data', 'pi', 'openai-account-models.json'), JSON.stringify({
      models: [{ id: 'gpt-6-luna', name: 'GPT-6 Luna', thinkingLevels: ['low'] }],
      updatedAt: now - 15 * 60_000,
    }));
    await writeFile(join(userData, 'data', 'screen-settings.json'), JSON.stringify({
      version: 2,
      autoContextEnabled: true,
      desktopControlEnabled: false,
      ephemeral: true,
    }));
    await writeFile(join(userData, 'logs', 'pi-worker.log'), [
      JSON.stringify({ level: 30, time: '2026-11-25T11:50:00.000Z', service: 'pi-worker', event: 'ignored.info' }),
      JSON.stringify({
        level: 50,
        time: '2026-11-25T11:59:00.000Z',
        service: 'pi-worker',
        event: 'catalog.provider_failed',
        provider: 'openai',
        code: 'oauth',
        message: 'Failed with Bearer secret_bearer_tok and key sk-secret-abc123456',
      }),
    ].join('\n'));

    const report = await collectDoctorReport({
      userDataDir: userData,
      env: { HTTPS_PROXY: 'http://alice:topsecret@127.0.0.1:7891' },
      readGlobalPiVersion: () => '1.7.0',
      readGitHooksPath: () => null,
      readNativeHelperHealth: () => ({
        supported: true,
        swiftcVersion: 'Apple Swift version 6.1.2',
        swiftcOk: true,
        swiftcError: null,
        helperPath: '/repo/dist/native/wick-helper',
        helperExists: true,
        helperExecutable: true,
        helperStale: false,
      }),
      readVoiceHelperCapabilities: () => ({
        supported: true,
        nativeSpeech: true,
        permissions: { microphone: 'granted', speechRecognition: 'granted' },
        desktopPermissions: { screenRecording: 'granted', accessibility: 'denied' },
        capabilities: ['native_speech', 'screen_capture', 'desktop_control'],
        exitSignal: null,
        stderrTail: null,
      }),
      now,
    });
    const text = formatDoctorReport(report);
    const json = JSON.stringify(report);

    assert.equal(report.sdk.sdkCheckOk, true);
    assert.equal(report.sdk.versionDrift, true);
    assert.deepEqual(report.gitHooks, { hooksPath: null, configured: false });
    assert.match(text, /Git hooks: \(not set\) \[NOT CONFIGURED — run: git config core\.hooksPath \.githooks\]/);
    assert.equal(report.auth.openai.type, 'oauth');
    assert.equal(report.auth.openai.hasAccess, true);
    assert.equal(report.auth.openai.hasRefresh, true);
    assert.equal(report.auth.openai.expired, true);
    assert.equal(report.auth['kimi-coding'].hasApiKey, true);
    assert.equal(report.caches.modelsCache.openai.modelCount, 2);
    assert.deepEqual(report.desktop.settings, {
      version: 2,
      autoContextEnabled: true,
      desktopControlEnabled: false,
      ephemeral: true,
    });
    assert.match(text, /Desktop control: autoContext=true, desktopControl=false, ephemeral=true/);
    assert.equal(report.desktop.helperScreenCaptureReady, true);
    assert.equal(report.desktop.helperDesktopControlReady, true);
    assert.equal(report.desktop.screenRecordingPermission, 'granted');
    assert.equal(report.desktop.accessibilityPermission, 'denied');
    assert.doesNotMatch(text, /png|base64/i);
    assert.equal(report.caches.openaiAccountModels.ageMinutes, 15);
    assert.equal(report.recentLogs.length, 1);
    assert.equal(report.recentLogs[0].provider, 'openai');

    for (const leaked of [
      'rt_super_secret_refresh',
      'secret_sig',
      'sk-live-secret-999',
      'app_client_secret_id',
      'topsecret',
      'secret_bearer_tok',
      'sk-secret-abc123456',
    ]) {
      assert.equal(json.includes(leaked), false, `JSON leaked secret: ${leaked}`);
      assert.equal(text.includes(leaked), false, `Text leaked secret: ${leaked}`);
    }
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test('doctor CLI runs cleanly against isolated missing userData dir with --json', async () => {
  const missingDir = join(tmpdir(), `goallead-doctor-missing-${Date.now()}`);
  const out = execFileSync(process.execPath, ['scripts/doctor.mjs', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, WICK_USER_DATA_DIR: missingDir },
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.sdk.sdkCheckOk, true);
  assert.equal(parsed.userData.path, missingDir);
  assert.equal(parsed.userData.exists, false);
  assert.equal(parsed.nativeHelper.supported, process.platform === 'darwin');
  assert.equal('windowState' in parsed, true);
});

test('collectDoctorReport reports enabled git hooks when core.hooksPath is .githooks', async () => {
  const missingDir = join(tmpdir(), `goallead-doctor-hooks-${Date.now()}`);
  const report = await collectDoctorReport({
    userDataDir: missingDir,
    env: {},
    readGlobalPiVersion: () => null,
    readGitHooksPath: () => '.githooks',
    readNativeHelperHealth: () => ({
      supported: false,
      swiftcVersion: null,
      swiftcOk: null,
      swiftcError: null,
      helperPath: '/repo/dist/native/wick-helper',
      helperExists: false,
      helperExecutable: false,
      helperStale: false,
    }),
  });
  assert.deepEqual(report.gitHooks, { hooksPath: '.githooks', configured: true });
  assert.match(formatDoctorReport(report), /Git hooks: \.githooks \(enabled\)/);
  assert.match(formatDoctorReport(report), /Native helper: unsupported \(non-macOS; pill fallback\)/);
});

test('collectDoctorReport summarizes window-state v3 and healthy macOS helper', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'goallead-doctor-winstate-'));
  try {
    await mkdir(join(userData, 'data'), { recursive: true });
    await writeFile(join(userData, 'data', 'window-state.json'), JSON.stringify({
      version: 3,
      stealth: false,
      hotkey: 'Alt+Space',
    }));

    const report = await collectDoctorReport({
      userDataDir: userData,
      env: {},
      readGlobalPiVersion: () => null,
      readGitHooksPath: () => '.githooks',
      readNativeHelperHealth: () => ({
        supported: true,
        swiftcVersion: 'Apple Swift version 6.1.2',
        swiftcOk: true,
        swiftcError: null,
        helperPath: '/repo/dist/native/wick-helper',
        helperExists: true,
        helperExecutable: true,
        helperStale: false,
      }),
    });
    const text = formatDoctorReport(report);
    assert.deepEqual(report.windowState, { version: 3, stealth: false, hotkey: 'Alt+Space' });
    assert.match(text, /Native helper: swiftc=ok \(Apple Swift version 6\.1\.2\), binary=ready/);
    assert.match(text, /Window state: version=3, stealth=false, hotkey=Alt\+Space/);
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test('formatDoctorReport surfaces swiftc modulemap conflict, stale helper, and redacted errors', () => {
  const text = formatDoctorReport({
    generatedAt: '2026-12-07T00:00:00.000Z',
    sdk: { sdkVersion: '1.6.0', sdkCheckOk: true, sdkCheckErrors: [], globalPiVersion: null, versionDrift: false },
    gitHooks: { hooksPath: '.githooks', configured: true },
    nativeHelper: {
      supported: true,
      swiftcVersion: 'Apple Swift version 6.1.2',
      swiftcOk: false,
      swiftcError: redactSecrets("module.modulemap:13:8: error: redefinition of module 'SwiftBridging' Bearer secret_tok"),
      helperPath: '/repo/dist/native/wick-helper',
      helperExists: true,
      helperExecutable: true,
      helperStale: true,
    },
    userData: { path: '/tmp/user', source: 'override', exists: false },
    proxy: {},
    auth: null,
    settings: null,
    windowState: null,
    caches: { modelsCache: null, openaiAccountModels: { present: false, modelCount: 0, updatedAt: null, ageMinutes: null } },
    recentLogs: [],
  });
  assert.match(text, /Native helper: swiftc=FAILED \(Apple Swift version 6\.1\.2\), binary=stale/);
  assert.match(text, /redefinition of module 'SwiftBridging'/);
  assert.match(text, /CommandLineTools modulemap conflict/);
  assert.doesNotMatch(text, /sudo rm/);
  assert.match(text, /dist\/native\/wick-helper is older than native\/macos-helper\/main\.swift/);
  assert.equal(text.includes('secret_tok'), false);
  assert.match(text, /Window state: \(not found\)/);
});

test('collectDoctorReport summarizes voice diagnostics without leaking secrets or raw audio', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'goallead-doctor-voice-'));
  try {
    await mkdir(join(userData, 'data', 'models', 'voice', 'vad-silero'), { recursive: true });
    await mkdir(join(userData, 'data', 'models', 'voice', 'stt-sensevoice-int8', 'nested'), { recursive: true });
    await mkdir(join(userData, 'logs'), { recursive: true });
    await writeFile(join(userData, 'data', 'models', 'voice', 'vad-silero', 'silero_vad.onnx'), Buffer.alloc(2048, 1));
    await writeFile(join(userData, 'data', 'models', 'voice', 'stt-sensevoice-int8', 'model.int8.onnx'), Buffer.alloc(4096, 2));
    await writeFile(join(userData, 'data', 'models', 'voice', 'stt-sensevoice-int8', 'nested', 'tokens.txt'), Buffer.alloc(512, 3));
    await writeFile(join(userData, 'data', 'voice-settings.json'), JSON.stringify({
      version: 1,
      voiceHotkey: 'RightOption',
      sttEngine: 'local',
      ttsEnabled: true,
      ttsEngine: 'auto',
      ttsSpeed: 1.1,
      autoSendAfterTranscription: false,
      downloadMirror: 'cn',
      languageHint: 'zh',
      secretTranscript: '这是原始录音转写内容',
      apiKey: 'sk-live-voice-secret-999',
    }));
    await writeFile(join(userData, 'logs', 'voice-worker.log'), JSON.stringify({
      level: 50,
      time: '2026-12-07T10:00:00.000Z',
      service: 'voice-worker',
      event: 'worker.stt_failed',
      message: 'failed with Bearer voice_secret_tok',
    }));

    const report = await collectDoctorReport({
      userDataDir: userData,
      env: {},
      readGlobalPiVersion: () => null,
      readGitHooksPath: () => null,
      readNativeHelperHealth: () => ({
        supported: true,
        swiftcVersion: 'Apple Swift version 6.1.2',
        swiftcOk: true,
        swiftcError: null,
        helperPath: '/repo/dist/native/wick-helper',
        helperExists: true,
        helperExecutable: true,
        helperStale: false,
      }),
      readVoiceHelperCapabilities: () => ({ supported: true, nativeSpeech: true }),
      readVoicePermissions: () => ({ microphone: 'granted', speechRecognition: 'denied' }),
    });
    const text = formatDoctorReport(report);
    const json = JSON.stringify(report);

    assert.equal(report.voice.helperSupported, true);
    assert.equal(report.voice.helperNativeSpeech, true);
    assert.deepEqual(report.voice.permissions, { microphone: 'granted', speechRecognition: 'denied' });
    assert.equal(report.voice.settings.version, 1);
    assert.equal(report.voice.settings.voiceHotkey, 'RightOption');
    assert.equal(report.voice.settings.sttEngine, 'local');
    assert.equal(report.voice.settings.ttsSpeed, 1.1);
    assert.equal(report.voice.settings.autoSendAfterTranscription, false);
    assert.equal(report.voice.settings.downloadMirror, 'cn');
    assert.equal(report.voice.settings.languageHint, 'zh');
    assert.deepEqual(report.voice.models['vad-silero'], { files: 1, bytes: 2048 });
    assert.deepEqual(report.voice.models['stt-sensevoice-int8'], { files: 2, bytes: 4608 });
    assert.equal(report.recentLogs.length, 1);
    assert.equal(report.recentLogs[0].service, 'voice-worker');

    assert.match(text, /Voice: helper native_speech=yes/);
    assert.match(text, /Voice permissions: microphone=granted, speechRecognition=denied/);
    assert.match(text, /Voice settings: hotkey=RightOption, stt=local/);
    assert.match(text, /Voice models: .*vad-silero\(1 files, 2048 B\)/);
    assert.match(text, /Voice models: .*stt-sensevoice-int8\(2 files, 4608 B\)/);

    for (const leaked of ['这是原始录音转写内容', 'sk-live-voice-secret-999', 'voice_secret_tok', 'secretTranscript', 'pcm16']) {
      assert.equal(json.includes(leaked), false, `JSON leaked voice data: ${leaked}`);
      assert.equal(text.includes(leaked), false, `Text leaked voice data: ${leaked}`);
    }
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test('collectDoctorReport reports unsupported voice helper on non-macOS', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'goallead-doctor-voice-unsupported-'));
  try {
    const report = await collectDoctorReport({
      userDataDir: userData,
      env: {},
      platform: 'linux',
      readGlobalPiVersion: () => null,
      readGitHooksPath: () => null,
      readNativeHelperHealth: () => ({
        supported: false,
        swiftcVersion: null,
        swiftcOk: null,
        swiftcError: null,
        helperPath: '/repo/dist/native/wick-helper',
        helperExists: false,
        helperExecutable: false,
        helperStale: false,
      }),
    });
    assert.equal(report.voice.helperSupported, false);
    assert.equal(report.voice.helperNativeSpeech, null);
    assert.equal(report.voice.settings, null);
    assert.equal(report.voice.models, null);
    const text = formatDoctorReport(report);
    assert.match(text, /Voice: helper native_speech=unsupported/);
    assert.match(text, /Voice permissions: microphone=unknown, speechRecognition=unknown/);
    assert.match(text, /Voice settings: \(not found\)/);
    assert.match(text, /Voice models: \(none installed\)/);
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test('collectDoctorReport prefers live helper speech permissions and honours injected overrides', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'goallead-doctor-voice-perms-'));
  const base = {
    userDataDir: userData,
    env: {},
    platform: 'darwin',
    readGlobalPiVersion: () => null,
    readGitHooksPath: () => null,
    readNativeHelperHealth: () => ({ supported: true }),
  };
  try {
    const fromHelper = await collectDoctorReport({
      ...base,
      readVoiceHelperCapabilities: () => ({
        supported: true,
        nativeSpeech: true,
        permissions: { microphone: 'granted', speechRecognition: 'not-determined' },
      }),
    });
    assert.deepEqual(fromHelper.voice.permissions, {
      microphone: 'granted',
      speechRecognition: 'not-determined',
    });
    assert.match(
      formatDoctorReport(fromHelper),
      /Voice permissions: microphone=granted, speechRecognition=not-determined/,
    );

    const overridden = await collectDoctorReport({
      ...base,
      readVoiceHelperCapabilities: () => ({
        supported: true,
        nativeSpeech: true,
        permissions: { microphone: 'granted', speechRecognition: 'granted' },
      }),
      readVoicePermissions: () => ({ microphone: 'denied', speechRecognition: 'unknown' }),
    });
    assert.deepEqual(overridden.voice.permissions, { microphone: 'denied', speechRecognition: 'unknown' });

    const noHelperPermissions = await collectDoctorReport({
      ...base,
      readVoiceHelperCapabilities: () => ({ supported: true, nativeSpeech: false }),
    });
    assert.equal(noHelperPermissions.voice.permissions, null);
    assert.match(
      formatDoctorReport(noHelperPermissions),
      /Voice permissions: microphone=unknown, speechRecognition=unknown/,
    );

    const json = JSON.stringify(fromHelper);
    for (const leaked of ['pcm16', 'transcript', 'secretTranscript', 'audio']) {
      assert.equal(json.includes(leaked), false, `JSON leaked ${leaked}`);
    }
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test('collectDoctorReport surfaces missing helper privacy plist and redacted crash exit details', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'goallead-doctor-helper-crash-'));
  try {
    const report = await collectDoctorReport({
      userDataDir: userData,
      env: {},
      platform: 'darwin',
      readGlobalPiVersion: () => null,
      readGitHooksPath: () => '.githooks',
      readNativeHelperHealth: () => ({
        supported: true,
        swiftcVersion: 'Apple Swift version 6.1.2',
        swiftcOk: true,
        swiftcError: null,
        helperPath: '/repo/dist/native/wick-helper',
        helperExists: true,
        helperExecutable: true,
        helperStale: false,
        helperPrivacyPlistOk: false,
      }),
      readVoiceHelperCapabilities: () => ({
        supported: true,
        nativeSpeech: null,
        permissions: null,
        exitSignal: 'SIGABRT',
        stderrTail: 'TCC crashed while testing Bearer helper_secret_tok',
      }),
    });
    const text = formatDoctorReport(report);
    const json = JSON.stringify(report);

    assert.equal(report.nativeHelper.helperPrivacyPlistOk, false);
    assert.equal(report.voice.helperExitSignal, 'SIGABRT');
    assert.match(report.voice.helperStderr, /TCC crashed while testing Bearer \[REDACTED\]/);
    assert.match(text, /missing embedded TCC privacy keys in __TEXT,__info_plist/);
    assert.match(text, /Helper exited \(SIGABRT\): TCC crashed while testing Bearer \[REDACTED\]/);
    assert.equal(json.includes('helper_secret_tok'), false);
    assert.equal(text.includes('helper_secret_tok'), false);
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test('S10-1：诊断默认读取 Wick 目录，WALLA / GoalLead 仅在旧数据存在时回退', async () => {
  const home = await mkdtemp(join(tmpdir(), 'wick-doctor-home-'));
  try {
    const appSupport = join(home, 'Library', 'Application Support');
    const wick = join(appSupport, 'Wick');
    assert.deepEqual(resolveUserDataDir({}, 'darwin', home), {
      path: wick,
      source: 'default',
    });

    const legacy = join(appSupport, 'GoalLead');
    await mkdir(join(legacy, 'data', 'pi'), { recursive: true });
    await writeFile(join(legacy, 'data', 'pi', 'settings.json'), '{}');
    assert.deepEqual(resolveUserDataDir({}, 'darwin', home), { path: legacy, source: 'legacy:GoalLead' });

    // WALLA 优先于更旧的 GoalLead。
    const walla = join(appSupport, 'WALLA');
    await mkdir(join(walla, 'data', 'pi'), { recursive: true });
    await writeFile(join(walla, 'data', 'pi', 'auth.json'), '{}');
    assert.deepEqual(resolveUserDataDir({}, 'darwin', home), { path: walla, source: 'legacy:WALLA' });

    // 新目录一旦写入数据就必须优先，不能因为旧目录也在而被覆盖。
    await mkdir(join(wick, 'data', 'pi'), { recursive: true });
    await writeFile(join(wick, 'data', 'pi', 'settings.json'), '{}');
    assert.deepEqual(resolveUserDataDir({}, 'darwin', home), { path: wick, source: 'default' });

    assert.deepEqual(
      resolveUserDataDir({ WICK_USER_DATA_DIR: '/tmp/wick' }, 'darwin', home),
      { path: '/tmp/wick', source: 'env:WICK_USER_DATA_DIR' },
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
