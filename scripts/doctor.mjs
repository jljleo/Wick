import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { withSwiftModuleMap } from './swift-module-map.mjs';
import { checkPiSdk } from './check-pi-sdk.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const PROXY_KEYS = [
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
];

/**
 * Mask Bearer tokens, JWTs, known API keys, and URL userinfo credentials from diagnostic strings.
 */
export function redactSecrets(value) {
  return String(value)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]*)?/g, '[REDACTED_JWT]')
    .replace(/\b(?:sk|rk|pk|ghp|gho|ghu|ghs|glpat|xox[a-z]|AIza)[-_A-Za-z0-9]{8,}\b/g, '[REDACTED_KEY]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED]@');
}

const PROFILE_DATA_FILES = [
  join('data', 'tasks.sqlite'),
  join('data', 'pi', 'settings.json'),
  join('data', 'pi', 'auth.json'),
  join('data', 'window-state.json'),
  join('data', 'bridge.json'),
];

function hasProfileData(directory) {
  return PROFILE_DATA_FILES.some(relativePath => existsSync(join(directory, relativePath)));
}

/**
 * Resolve Wick's Electron userData root matching src/electron/profile-paths.ts.
 * Wick wins; legacy WALLA / GoalLead directories are used only when they hold data and Wick does not.
 */
export function resolveUserDataDir(env = process.env, platform = process.platform, home = homedir()) {
  const override = env.WICK_USER_DATA_DIR?.trim();
  if (override) return { path: override, source: 'env:WICK_USER_DATA_DIR' };
  const appData = platform === 'darwin'
    ? join(home, 'Library', 'Application Support')
    : platform === 'win32'
      ? (env.APPDATA || join(home, 'AppData', 'Roaming'))
      : (env.XDG_CONFIG_HOME || join(home, '.config'));
  const wick = join(appData, 'Wick');
  if (!hasProfileData(wick)) {
    const walla = join(appData, 'WALLA');
    if (hasProfileData(walla)) return { path: walla, source: 'legacy:WALLA' };
    const legacy = join(appData, 'GoalLead');
    if (hasProfileData(legacy)) return { path: legacy, source: 'legacy:GoalLead' };
  }
  return { path: wick, source: 'default' };
}

function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function toIsoTimestamp(value) {
  const ms = parseTimestampMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

async function readOptionalJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function defaultReadGlobalPiVersion() {
  try {
    const out = execFileSync('pi', ['--version'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function defaultReadGitHooksPath(rootDir) {
  try {
    const out = execFileSync('git', ['config', '--get', 'core.hooksPath'], {
      cwd: rootDir,
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

async function defaultReadNativeHelperHealth(rootDir, platform = process.platform) {
  const helperPath = join(rootDir, 'dist', 'native', 'wick-helper');
  const sourcePath = join(rootDir, 'native', 'macos-helper', 'main.swift');
  const plistPath = join(rootDir, 'native', 'macos-helper', 'Info.plist');
  if (platform !== 'darwin') {
    return {
      supported: false,
      swiftcVersion: null,
      swiftcOk: null,
      swiftcError: null,
      helperPath,
      helperExists: false,
      helperExecutable: false,
      helperStale: false,
      helperPrivacyPlistOk: null,
    };
  }
  const swiftcBin = process.env.SWIFTC?.trim() || 'swiftc';
  let swiftcVersion = null;
  let swiftcOk = false;
  let swiftcError = null;
  try {
    const versionOut = execFileSync(swiftcBin, ['--version'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    swiftcVersion = versionOut.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? null;
  } catch (error) {
    swiftcError = redactSecrets(error instanceof Error ? error.message.split(/\r?\n/)[0] ?? error.message : String(error));
  }
  if (swiftcVersion) {
    try {
      withSwiftModuleMap(args => execFileSync(swiftcBin, [...args, '-typecheck', '-'], {
        input: 'import AppKit\nimport CoreGraphics\n',
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['pipe', 'pipe', 'pipe'],
      }));
      swiftcOk = true;
    } catch (error) {
      const rawOutput = [
        error && typeof error === 'object' && 'stderr' in error ? String(error.stderr ?? '') : '',
        error && typeof error === 'object' && 'stdout' in error ? String(error.stdout ?? '') : '',
        error instanceof Error ? error.message : String(error),
      ].join('\n');
      const lines = rawOutput.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const errorLine = lines.find(line => /\berror:/.test(line)) ?? lines[0] ?? 'swiftc typecheck failed';
      swiftcError = redactSecrets(errorLine);
    }
  }
  const [helperStat, sourceStat, plistStat] = await Promise.all([
    stat(helperPath).catch(() => null),
    stat(sourcePath).catch(() => null),
    stat(plistPath).catch(() => null),
  ]);
  const helperExists = Boolean(helperStat?.isFile());
  const helperExecutable = Boolean(helperStat?.isFile() && (helperStat.mode & 0o111) !== 0);
  const sourceMtime = Math.max(sourceStat?.mtimeMs ?? 0, plistStat?.mtimeMs ?? 0);
  const helperStale = Boolean(helperStat && sourceMtime > 0 && helperStat.mtimeMs < sourceMtime);
  let helperPrivacyPlistOk = null;
  if (helperExists) {
    try {
      const embeddedPlist = execFileSync('otool', ['-P', helperPath], {
        encoding: 'utf8',
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      helperPrivacyPlistOk = ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription']
        .every(key => embeddedPlist.includes(key));
    } catch {
      helperPrivacyPlistOk = false;
    }
  }
  return {
    supported: true,
    swiftcVersion,
    swiftcOk,
    swiftcError,
    helperPath,
    helperExists,
    helperExecutable,
    helperStale,
    helperPrivacyPlistOk,
  };
}

function summarizeWindowState(rawWindowState) {
  if (!rawWindowState || typeof rawWindowState !== 'object') return null;
  return {
    version: typeof rawWindowState.version === 'number' ? rawWindowState.version : null,
    stealth: typeof rawWindowState.stealth === 'boolean' ? rawWindowState.stealth : null,
    hotkey: typeof rawWindowState.hotkey === 'string' ? rawWindowState.hotkey : null,
  };
}

function summarizeAuth(rawAuth, now) {
  if (!rawAuth || typeof rawAuth !== 'object') return null;
  const result = {};
  for (const [provider, entry] of Object.entries(rawAuth)) {
    if (!entry || typeof entry !== 'object') continue;
    const expiresMs = parseTimestampMs(entry.expires);
    result[provider] = {
      type: typeof entry.type === 'string' ? entry.type : null,
      hasAccess: Boolean(entry.access),
      hasRefresh: Boolean(entry.refresh),
      hasApiKey: Boolean(entry.apiKey || entry.key),
      expiresAt: expiresMs === null ? null : new Date(expiresMs).toISOString(),
      expired: expiresMs === null ? null : expiresMs <= now,
    };
  }
  return result;
}

function summarizeSettings(rawSettings) {
  if (!rawSettings || typeof rawSettings !== 'object') return null;
  return {
    version: typeof rawSettings.version === 'number' ? rawSettings.version : null,
    provider: typeof rawSettings.agent?.provider === 'string' ? rawSettings.agent.provider : null,
    model: typeof rawSettings.agent?.model === 'string' ? rawSettings.agent.model : null,
    thinkingLevel: typeof rawSettings.agent?.thinkingLevel === 'string' ? rawSettings.agent.thinkingLevel : null,
    timeoutMinutes: typeof rawSettings.timeoutMinutes === 'number' ? rawSettings.timeoutMinutes : null,
    maxTurns: typeof rawSettings.maxTurns === 'number' ? rawSettings.maxTurns : null,
  };
}

function summarizeModelsCache(rawCache) {
  if (!rawCache || typeof rawCache !== 'object') return null;
  const providers = {};
  for (const [provider, entry] of Object.entries(rawCache)) {
    if (!entry || typeof entry !== 'object') continue;
    providers[provider] = {
      modelCount: Array.isArray(entry.models) ? entry.models.length : 0,
      checkedAt: toIsoTimestamp(entry.checkedAt),
      lastModified: typeof entry.lastModified === 'string' ? entry.lastModified : toIsoTimestamp(entry.lastModified),
    };
  }
  return providers;
}

function summarizeOpenAIAccountCache(rawAccountCache, now) {
  if (!rawAccountCache || typeof rawAccountCache !== 'object') {
    return { present: false, modelCount: 0, updatedAt: null, ageMinutes: null };
  }
  const updatedMs = parseTimestampMs(rawAccountCache.updatedAt);
  return {
    present: true,
    modelCount: Array.isArray(rawAccountCache.models) ? rawAccountCache.models.length : 0,
    updatedAt: updatedMs === null ? null : new Date(updatedMs).toISOString(),
    ageMinutes: updatedMs === null ? null : Math.round((now - updatedMs) / 60_000),
  };
}

function summarizeScreenSettings(rawSettings) {
  if (!rawSettings || typeof rawSettings !== 'object') return null;
  const pick = (key, type) => (typeof rawSettings[key] === type ? rawSettings[key] : null);
  return {
    version: pick('version', 'number'),
    autoContextEnabled: pick('autoContextEnabled', 'boolean'),
    desktopControlEnabled: pick('desktopControlEnabled', 'boolean'),
    ephemeral: pick('ephemeral', 'boolean'),
  };
}

function summarizeVoiceSettings(rawSettings) {
  if (!rawSettings || typeof rawSettings !== 'object') return null;
  const pick = (key, type) => (typeof rawSettings[key] === type ? rawSettings[key] : null);
  return {
    version: pick('version', 'number'),
    voiceHotkey: pick('voiceHotkey', 'string'),
    sttEngine: pick('sttEngine', 'string'),
    ttsEnabled: pick('ttsEnabled', 'boolean'),
    ttsEngine: pick('ttsEngine', 'string'),
    ttsSpeed: pick('ttsSpeed', 'number'),
    autoSendAfterTranscription: pick('autoSendAfterTranscription', 'boolean'),
    downloadMirror: pick('downloadMirror', 'string'),
    languageHint: pick('languageHint', 'string'),
  };
}

async function measureVoiceModelDir(dir) {
  let files = 0;
  let bytes = 0;
  const pending = [dir];
  while (pending.length) {
    const current = pending.pop();
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) pending.push(fullPath);
      else if (entry.isFile()) {
        files += 1;
        bytes += (await stat(fullPath).catch(() => null))?.size ?? 0;
      }
    }
  }
  return { files, bytes };
}

async function summarizeVoiceModels(modelsDir) {
  const entries = await readdir(modelsDir, { withFileTypes: true }).catch(() => null);
  if (!entries) return null;
  const models = {};
  for (const entry of entries.slice().sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const { files, bytes } = await measureVoiceModelDir(join(modelsDir, entry.name));
    models[entry.name] = { files, bytes };
  }
  return models;
}

/** Probe the packaged helper's NDJSON handshake for native_speech and live macOS speech permissions without keeping it alive. */
function defaultReadVoiceHelperCapabilities(rootDir, platform = process.platform) {
  if (platform !== 'darwin') {
    return Promise.resolve({ supported: false, nativeSpeech: null, permissions: null, exitSignal: null, stderrTail: null });
  }
  const helperPath = join(rootDir, 'dist', 'native', 'wick-helper');
  const permissionValue = value => (typeof value === 'string' && value ? value : 'unknown');
  return new Promise(resolveProbe => {
    let settled = false;
    let permissions = null;
    let desktopPermissions = null;
    let capabilities = null;
    let stderrText = '';
    let timer;
    let killTimer;
    const child = spawn(helperPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl = createInterface({ input: child.stdout });
    child.stdin.on('error', () => {});
    child.stderr.on('data', chunk => {
      if (stderrText.length >= 2048) return;
      stderrText += chunk.toString('utf8').slice(0, 2048 - stderrText.length);
    });
    const send = frame => { child.stdin.write(`${JSON.stringify(frame)}\n`); };
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      rl.close();
      child.kill();
      resolveProbe(result);
    };
    const unavailable = (exitSignal = null) => {
      const cleanedStderr = stderrText.trim();
      finish({
        supported: true,
        nativeSpeech: null,
        permissions: null,
        desktopPermissions,
        capabilities,
        exitSignal,
        stderrTail: cleanedStderr ? redactSecrets(cleanedStderr) : null,
      });
    };
    timer = setTimeout(() => unavailable(null), 3000);
    child.once('error', error => {
      const msg = redactSecrets(error.message);
      finish({ supported: true, nativeSpeech: null, permissions: null, desktopPermissions, capabilities, exitSignal: null, stderrTail: msg });
    });
    child.once('close', (code, signal) => {
      const exitSignal = signal ?? (code !== null && code !== 0 ? `code:${code}` : null);
      unavailable(exitSignal);
    });
    rl.on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message?.kind === 'event' && message?.event === 'ready') {
        capabilities = Array.isArray(message.capabilities) ? message.capabilities : [];
        if (!capabilities.includes('native_speech')) {
          send({ v: 1, id: 'doctor-desktop-perms', cmd: 'get_desktop_permissions' });
          return;
        }
        send({ v: 1, id: 'doctor-perms', cmd: 'get_speech_permissions' });
        killTimer = setTimeout(
          () => finish({ supported: true, nativeSpeech: true, permissions: null, desktopPermissions, capabilities, exitSignal: null, stderrTail: null }),
          1500,
        );
        return;
      }
      if (message?.kind !== 'response') return;
      if (message.id === 'doctor-desktop-perms') {
        if (message.ok === true) {
          desktopPermissions = {
            screenRecording: permissionValue(message.data?.screenRecording),
            accessibility: permissionValue(message.data?.accessibility),
          };
        }
        send({ v: 1, id: 'doctor-shutdown', cmd: 'shutdown' });
        finish({ supported: true, nativeSpeech: capabilities.includes('native_speech'), permissions, desktopPermissions, capabilities, exitSignal: null, stderrTail: null });
        return;
      }
      if (message.id !== 'doctor-perms') return;
      if (message.ok === true) {
        permissions = {
          microphone: permissionValue(message.data?.microphone),
          speechRecognition: permissionValue(message.data?.speechRecognition),
        };
      }
      send({ v: 1, id: 'doctor-desktop-perms', cmd: 'get_desktop_permissions' });
    });
  });
}

async function readRecentWarningLogs(logsDir, maxLogEntries) {
  const collected = [];
  for (const [fileName, fallbackService] of [['main.log', 'main'], ['pi-worker.log', 'pi-worker'], ['voice-worker.log', 'voice-worker']]) {
    let raw;
    try {
      raw = await readFile(join(logsDir, fileName), 'utf8');
    } catch {
      continue;
    }
    const tail = raw.trim().split(/\r?\n/).slice(-200);
    for (const line of tail) {
      if (!line) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (typeof entry?.level !== 'number' || entry.level < 40) continue;
      collected.push({
        time: typeof entry.time === 'string' ? entry.time : toIsoTimestamp(entry.time),
        service: typeof entry.service === 'string' ? entry.service : fallbackService,
        level: entry.level >= 60 ? 'fatal' : entry.level >= 50 ? 'error' : 'warn',
        event: typeof entry.event === 'string' ? redactSecrets(entry.event) : null,
        provider: typeof entry.provider === 'string' ? entry.provider : null,
        code: entry.code != null ? redactSecrets(String(entry.code)) : null,
        kind: typeof entry.kind === 'string' ? entry.kind : null,
        channel: typeof entry.channel === 'string' ? entry.channel : null,
        errorName: typeof entry.errorName === 'string' ? entry.errorName : null,
        message: typeof entry.message === 'string' ? redactSecrets(entry.message) : null,
      });
    }
  }
  collected.sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
  return collected.slice(-maxLogEntries);
}

/**
 * Collect a read-only, secret-redacted diagnostic snapshot of Pi SDK alignment, runtime caches, proxy env, and logs.
 */
export async function collectDoctorReport({
  rootDir = DEFAULT_ROOT,
  userDataDir = undefined,
  env = process.env,
  platform = process.platform,
  readGlobalPiVersion = defaultReadGlobalPiVersion,
  readGitHooksPath = () => defaultReadGitHooksPath(rootDir),
  readNativeHelperHealth = () => defaultReadNativeHelperHealth(rootDir, platform),
  readVoiceHelperCapabilities = () => defaultReadVoiceHelperCapabilities(rootDir, platform),
  readVoicePermissions = null,
  maxLogEntries = 20,
  now = Date.now(),
} = {}) {
  const resolved = userDataDir ? { path: userDataDir, source: 'override' } : resolveUserDataDir(env, platform);
  const exists = await access(resolved.path).then(() => true, () => false);
  const sdkCheck = await checkPiSdk({ rootDir });
  const globalPiVersion = await readGlobalPiVersion();
  const hooksPath = await readGitHooksPath();
  const nativeHelper = await readNativeHelperHealth();
  const voiceHelper = await readVoiceHelperCapabilities();

  const proxy = {};
  for (const key of PROXY_KEYS) {
    const val = env[key]?.trim();
    if (val) proxy[key] = redactSecrets(val);
  }

  const piDir = join(resolved.path, 'data', 'pi');
  const voiceModelsDir = join(resolved.path, 'data', 'models', 'voice');
  const [rawAuth, rawSettings, rawModelsCache, rawOpenAICache, rawWindowState, rawVoiceSettings, rawScreenSettings, voiceModels, recentLogs] = await Promise.all([
    readOptionalJson(join(piDir, 'auth.json')),
    readOptionalJson(join(piDir, 'settings.json')),
    readOptionalJson(join(piDir, 'models-cache.json')),
    readOptionalJson(join(piDir, 'openai-account-models.json')),
    readOptionalJson(join(resolved.path, 'data', 'window-state.json')),
    readOptionalJson(join(resolved.path, 'data', 'voice-settings.json')),
    readOptionalJson(join(resolved.path, 'data', 'screen-settings.json')),
    summarizeVoiceModels(voiceModelsDir),
    readRecentWarningLogs(join(resolved.path, 'logs'), maxLogEntries),
  ]);

  return {
    generatedAt: new Date(now).toISOString(),
    sdk: {
      sdkVersion: sdkCheck.version,
      sdkCheckOk: sdkCheck.ok,
      sdkCheckErrors: sdkCheck.errors,
      globalPiVersion,
      versionDrift: Boolean(globalPiVersion && sdkCheck.version && globalPiVersion !== sdkCheck.version),
    },
    gitHooks: {
      hooksPath,
      configured: hooksPath === '.githooks',
    },
    nativeHelper,
    voice: {
      helperNativeSpeech: voiceHelper.nativeSpeech,
      helperSupported: voiceHelper.supported,
      helperExitSignal: voiceHelper.exitSignal ?? null,
      helperStderr: voiceHelper.stderrTail ? redactSecrets(voiceHelper.stderrTail) : null,
      permissions: (readVoicePermissions ? await readVoicePermissions() : null) ?? voiceHelper.permissions ?? null,
      settings: summarizeVoiceSettings(rawVoiceSettings),
      models: voiceModels,
    },
    userData: { ...resolved, exists },
    desktop: {
      settings: summarizeScreenSettings(rawScreenSettings),
      helperPrivacyPlistOk: nativeHelper.helperPrivacyPlistOk ?? null,
      helperScreenCaptureReady: voiceHelper.capabilities?.includes('screen_capture') ?? null,
      helperDesktopControlReady: voiceHelper.capabilities?.includes('desktop_control') ?? null,
      screenRecordingPermission: voiceHelper.desktopPermissions?.screenRecording ?? null,
      accessibilityPermission: voiceHelper.desktopPermissions?.accessibility ?? null,
    },
    proxy,
    auth: summarizeAuth(rawAuth, now),
    settings: summarizeSettings(rawSettings),
    windowState: summarizeWindowState(rawWindowState),
    caches: {
      modelsCache: summarizeModelsCache(rawModelsCache),
      openaiAccountModels: summarizeOpenAIAccountCache(rawOpenAICache, now),
    },
    recentLogs,
  };
}

/** Format a collected doctor report into human-readable sections with zero secret exposure. */
export function formatDoctorReport(report) {
  const lines = [
    `Wick Doctor (${report.generatedAt})`,
    `UserData: ${report.userData.path} [${report.userData.source}, ${report.userData.exists ? 'exists' : 'missing'}]`,
    `Pi SDK: repo=${report.sdk.sdkVersion ?? 'unknown'} (${report.sdk.sdkCheckOk ? 'ok' : 'FAILED'}), global pi=${report.sdk.globalPiVersion ?? 'not installed'}${report.sdk.versionDrift ? ' [VERSION DRIFT]' : ''}`,
    report.gitHooks.configured
      ? 'Git hooks: .githooks (enabled)'
      : `Git hooks: ${report.gitHooks.hooksPath ?? '(not set)'} [NOT CONFIGURED — run: git config core.hooksPath .githooks]`,
  ];
  for (const err of report.sdk.sdkCheckErrors) lines.push(`  ! ${err}`);

  if (!report.nativeHelper.supported) {
    lines.push('Native helper: unsupported (non-macOS; pill fallback)');
  } else {
    const nh = report.nativeHelper;
    const binaryState = !nh.helperExists
      ? 'missing'
      : !nh.helperExecutable
        ? 'not-executable'
        : nh.helperStale
          ? 'stale'
          : 'ready';
    const swiftState = !nh.swiftcVersion ? 'missing' : nh.swiftcOk ? 'ok' : 'FAILED';
    lines.push(`Native helper: swiftc=${swiftState}${nh.swiftcVersion ? ` (${nh.swiftcVersion})` : ''}, binary=${binaryState}`);
    if (nh.swiftcError) lines.push(`  ! ${nh.swiftcError}`);
    if (nh.swiftcOk === false && /redefinition of module/i.test(nh.swiftcError ?? '')) {
      lines.push('  ! macOS CommandLineTools modulemap conflict — check the active toolchain with xcode-select -p and swiftc --version');
    }
    if (nh.helperStale) {
      lines.push('  ! dist/native/wick-helper is older than native/macos-helper/main.swift or Info.plist (run: npm run build)');
    }
    if (nh.helperPrivacyPlistOk === false) {
      lines.push('  ! dist/native/wick-helper is missing embedded TCC privacy keys in __TEXT,__info_plist (run: WICK_FORCE_HELPER_BUILD=1 npm run build)');
    }
  }

  if (report.voice) {
    const voice = report.voice;
    const speech = voice.helperNativeSpeech === null ? 'unknown' : voice.helperNativeSpeech ? 'yes' : 'no';
    lines.push(`Voice: helper native_speech=${voice.helperSupported ? speech : 'unsupported'}`);
    if (voice.helperExitSignal || voice.helperStderr) {
      const detail = voice.helperStderr ? `: ${redactSecrets(voice.helperStderr)}` : '';
      lines.push(`  ! Helper exited (${voice.helperExitSignal ?? 'error'})${detail}`);
    }
    lines.push(`Voice permissions: microphone=${voice.permissions?.microphone ?? 'unknown'}, speechRecognition=${voice.permissions?.speechRecognition ?? 'unknown'}`);
    if (voice.settings) {
      const s = voice.settings;
      lines.push(`Voice settings: hotkey=${s.voiceHotkey ?? '-'}, stt=${s.sttEngine ?? '-'}, tts=${s.ttsEnabled ?? '-'}/${s.ttsEngine ?? '-'}@${s.ttsSpeed ?? '-'}, autoSend=${s.autoSendAfterTranscription ?? '-'}, mirror=${s.downloadMirror ?? '-'}, language=${s.languageHint ?? '-'}`);
    } else {
      lines.push('Voice settings: (not found)');
    }
    if (voice.models) {
      const entries = Object.entries(voice.models);
      lines.push(entries.length
        ? `Voice models: ${entries.map(([id, m]) => `${id}(${m.files} files, ${m.bytes} B)`).join(', ')}`
        : 'Voice models: (none installed)');
    } else {
      lines.push('Voice models: (none installed)');
    }
  } else {
    lines.push('Voice: (not collected)');
  }

  if (report.desktop) {
    const desktop = report.desktop;
    lines.push(`Desktop control: autoContext=${desktop.settings?.autoContextEnabled ?? '-'}, desktopControl=${desktop.settings?.desktopControlEnabled ?? '-'}, ephemeral=${desktop.settings?.ephemeral ?? '-'}, helperPrivacyKeys=${desktop.helperPrivacyPlistOk ?? 'unknown'}, screenCapture=${desktop.helperScreenCaptureReady ?? 'unknown'}, desktopInput=${desktop.helperDesktopControlReady ?? 'unknown'}, screenRecordingPermission=${desktop.screenRecordingPermission ?? 'unknown'}, accessibilityPermission=${desktop.accessibilityPermission ?? 'unknown'}`);
  } else {
    lines.push('Desktop control: (not collected)');
  }

  const proxyEntries = Object.entries(report.proxy);  lines.push(`Proxy env: ${proxyEntries.length ? proxyEntries.map(([k, v]) => `${k}=${v}`).join(', ') : '(none)'}`);

  if (report.settings) {
    lines.push(`Settings: provider=${report.settings.provider ?? '-'}, model=${report.settings.model ?? '-'}, thinking=${report.settings.thinkingLevel ?? '-'}`);
  } else {
    lines.push('Settings: (not found)');
  }

  if (report.windowState) {
    lines.push(`Window state: version=${report.windowState.version ?? '-'}, stealth=${report.windowState.stealth ?? '-'}, hotkey=${report.windowState.hotkey ?? '-'}`);
  } else {
    lines.push('Window state: (not found)');
  }

  lines.push('Auth providers:');
  if (report.auth && Object.keys(report.auth).length) {
    for (const [provider, a] of Object.entries(report.auth)) {
      const state = a.expired === null ? 'no-expiry' : a.expired ? 'EXPIRED' : 'valid';
      lines.push(`  - ${provider}: type=${a.type ?? '-'}, access=${a.hasAccess}, refresh=${a.hasRefresh}, apiKey=${a.hasApiKey}, expires=${a.expiresAt ?? '-'} (${state})`);
    }
  } else {
    lines.push('  (none)');
  }

  lines.push('Model caches:');
  if (report.caches.modelsCache) {
    for (const [provider, c] of Object.entries(report.caches.modelsCache)) {
      lines.push(`  - ${provider}: models=${c.modelCount}, checkedAt=${c.checkedAt ?? '-'}, lastModified=${c.lastModified ?? '-'}`);
    }
  } else {
    lines.push('  - models-cache.json: (missing)');
  }
  const oa = report.caches.openaiAccountModels;
  lines.push(`  - openai-account-models.json: ${oa.present ? `models=${oa.modelCount}, updatedAt=${oa.updatedAt ?? '-'}, age=${oa.ageMinutes ?? '-'}m` : '(missing)'}`);

  lines.push(`Recent warn/error logs (${report.recentLogs.length}):`);
  for (const log of report.recentLogs) {
    const meta = [log.provider && `provider=${log.provider}`, log.code && `code=${log.code}`, log.channel && `channel=${log.channel}`, log.errorName && `err=${log.errorName}`]
      .filter(Boolean).join(' ');
    lines.push(`  - [${log.time ?? '-'}] ${log.service}.${log.level} ${log.event ?? '-'}${meta ? ` (${meta})` : ''}${log.message ? `: ${log.message}` : ''}`);
  }
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await collectDoctorReport();
  console.log(process.argv.includes('--json') ? JSON.stringify(report, null, 2) : formatDoctorReport(report));
}
