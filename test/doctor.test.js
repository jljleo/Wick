import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectDoctorReport, formatDoctorReport, redactSecrets } from '../scripts/doctor.mjs';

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
        helperPath: '/repo/dist/native/walla-helper',
        helperExists: true,
        helperExecutable: true,
        helperStale: false,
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
    env: { ...process.env, GOALLEAD_USER_DATA_DIR: missingDir },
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
      helperPath: '/repo/dist/native/walla-helper',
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
        helperPath: '/repo/dist/native/walla-helper',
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
      helperPath: '/repo/dist/native/walla-helper',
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
  assert.match(text, /dist\/native\/walla-helper is older than native\/macos-helper\/main\.swift/);
  assert.equal(text.includes('secret_tok'), false);
  assert.match(text, /Window state: \(not found\)/);
});
