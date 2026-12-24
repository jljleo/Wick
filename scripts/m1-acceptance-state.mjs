#!/usr/bin/env node
import { execFile as nodeExecFile, spawn } from 'node:child_process';
import { access, cp, mkdir, readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { DEFAULT_VOICE_SETTINGS, voiceSettingsSchema } from '../src/voice/voice-contract.ts';
import { VOICE_MODEL_MANIFEST } from '../src/voice/voice-models.ts';
import { VoicePreferences } from '../src/voice/voice-preferences.ts';

const execFile = promisify(nodeExecFile);

export const DEFAULT_ACCEPTANCE_ROOT = join(homedir(), 'Wick-M1');
export const DEFAULT_ACCEPTANCE_PROFILE = join(DEFAULT_ACCEPTANCE_ROOT, 'profile');
export const DEFAULT_ACCEPTANCE_APP = join(DEFAULT_ACCEPTANCE_ROOT, 'Wick.app');

export const ACCEPTANCE_VOICE_SETTINGS = { ...DEFAULT_VOICE_SETTINGS, voiceHotkey: 'LeftOption' };

const MODEL_ROOT = 'data/models/voice';
const REQUIRED_MODELS = ['vad-silero', 'stt-sensevoice-int8'];

async function listFiles(root, prefix = '') {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const relative = prefix ? join(prefix, entry.name) : entry.name;
      if (entry.isDirectory()) files.push(...await listFiles(join(root, entry.name), relative));
      else if (entry.isFile()) files.push(relative);
    }
    return files;
  } catch {
    return [];
  }
}

export async function prepareAcceptanceProfile({
  profile = DEFAULT_ACCEPTANCE_PROFILE,
  modelsSource = join(homedir(), 'Library/Application Support/GoalLead/data/models/voice'),
}) {
  const root = resolve(profile);
  const dataDir = join(root, 'data');
  let current = ACCEPTANCE_VOICE_SETTINGS;
  try {
    current = voiceSettingsSchema.parse(JSON.parse(await readFile(join(dataDir, 'voice-settings.json'), 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('无法读取有效的语音配置，已保留原文件。');
  }
  await new VoicePreferences(dataDir).set({ ...current, voiceHotkey: 'LeftOption' });

  const destination = join(root, MODEL_ROOT);
  await mkdir(destination, { recursive: true });
  for (const model of REQUIRED_MODELS) {
    const source = join(modelsSource, model);
    try {
      await access(source);
      await cp(source, join(destination, model), { recursive: true, force: true });
    } catch {
      // Validation below reports the missing model with the exact path.
    }
  }
  return inspectAcceptanceProfile({ profile: root, modelsSource });
}

export async function inspectAcceptanceProfile({
  profile = DEFAULT_ACCEPTANCE_PROFILE,
  modelsSource = join(homedir(), 'Library/Application Support/GoalLead/data/models/voice'),
}) {
  const root = resolve(profile);
  const settingsPath = join(root, 'data', 'voice-settings.json');
  const violations = [];
  let settings = null;
  try {
    settings = JSON.parse(await readFile(settingsPath, 'utf8'));
    if (!voiceSettingsSchema.safeParse(settings).success) violations.push('验收语音配置无效，请检查键位冲突和配置字段。');
  } catch {
    violations.push(`缺少验收语音配置: ${settingsPath}`);
  }
  if (settings?.voiceHotkey !== 'LeftOption') violations.push('验收语音快捷键必须是 LeftOption。');
  const modelFiles = await listFiles(join(root, MODEL_ROOT));
  const installedModels = REQUIRED_MODELS.filter(model =>
    VOICE_MODEL_MANIFEST[model].requiredFiles.every(file => modelFiles.includes(join(model, file))));
  for (const model of REQUIRED_MODELS) {
    if (!installedModels.includes(model)) {
      violations.push(`缺少本地语音模型 ${model}，来源应为 ${join(modelsSource, model)}。`);
    }
  }
  return {
    ok: violations.length === 0,
    profile: root,
    voiceHotkey: settings?.voiceHotkey ?? null,
    installedModels,
    modelFileCount: modelFiles.length,
    violations,
  };
}

export async function inspectAppCodeSignature({ appBundle, expectedIdentity = undefined, runCodesign = undefined }) {
  const identity = expectedIdentity?.trim();
  if (!identity) return { ok: true, authority: null, violations: [] };
  const target = resolve(appBundle);
  try {
    const output = runCodesign
      ? await runCodesign(target)
      : await execFile('codesign', ['-dv', '--verbose=4', target]).then(({ stdout, stderr }) => `${stdout}\n${stderr}`);
    const authorities = [...output.matchAll(/^Authority=(.+)$/gm)].map(match => match[1].trim());
    const matched = authorities.some(authority => authority === identity || authority.includes(identity));
    if (!matched) {
      return {
        ok: false,
        authority: authorities[0] ?? null,
        violations: [`应用签名标识不匹配，期望包含「${identity}」，实际为「${authorities[0] ?? 'ad-hoc/未签名'}」。`],
      };
    }
    return { ok: true, authority: authorities[0] ?? identity, violations: [] };
  } catch (error) {
    return {
      ok: false,
      authority: null,
      violations: [`检查应用签名失败: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

export async function probeAcceptancePermissions({ appBundle, expectedSignIdentity = undefined, runCodesign = undefined }) {
  const bundlePath = resolve(appBundle);
  const helper = join(bundlePath, 'Contents/Resources/native/wick-helper');
  try {
    await access(helper);
  } catch {
    return { ok: false, permissions: null, tapActive: false, hotkey: null, violations: [`缺少原生助手: ${helper}`] };
  }

  const signature = await inspectAppCodeSignature({
    appBundle: bundlePath,
    expectedIdentity: expectedSignIdentity,
    runCodesign,
  });

  const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = createInterface({ input: child.stdout });
  const messages = [];
  const waiters = [];
  let stderr = '';
  let closedError = null;

  const failPending = error => {
    if (!closedError) closedError = error;
    while (waiters.length) {
      const waiter = waiters.shift();
      waiter.reject(error);
    }
  };

  child.stdin?.on('error', error => failPending(new Error(`写入原生助手失败: ${error.message}`)));
  child.stderr?.on('data', chunk => {
    stderr = `${stderr}${String(chunk)}`.slice(-1024);
  });
  child.on('error', error => failPending(new Error(`原生助手启动失败: ${error.message}`)));
  child.on('exit', (code, signal) => {
    failPending(new Error(`原生助手提前退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'})${stderr.trim() ? `: ${stderr.trim()}` : ''}`));
  });

  const waitFor = predicate => {
    const queued = messages.findIndex(predicate);
    if (queued >= 0) return Promise.resolve(messages.splice(queued, 1)[0]);
    if (closedError) return Promise.reject(closedError);
    return new Promise((resolveMessage, rejectMessage) => {
      const timer = setTimeout(() => {
        const index = waiters.findIndex(item => item.resolve === finish);
        if (index >= 0) waiters.splice(index, 1);
        rejectMessage(new Error('原生助手响应超时。'));
      }, 5_000);
      const finish = message => { clearTimeout(timer); resolveMessage(message); };
      const abort = error => { clearTimeout(timer); rejectMessage(error); };
      waiters.push({ predicate, resolve: finish, reject: abort });
    });
  };

  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const index = waiters.findIndex(waiter => waiter.predicate(message));
    if (index >= 0) waiters.splice(index, 1)[0].resolve(message);
    else messages.push(message);
  });

  try {
    await waitFor(message => message?.kind === 'event' && message?.event === 'ready');
    child.stdin.write(`${JSON.stringify({ v: 1, id: 'acceptance-permissions', cmd: 'get_desktop_permissions' })}\n`);
    const response = await waitFor(message => message?.kind === 'response' && message?.id === 'acceptance-permissions');
    child.stdin.write(`${JSON.stringify({ v: 1, id: 'acceptance-speech', cmd: 'get_speech_permissions' })}\n`);
    const speech = await waitFor(message => message?.kind === 'response' && message?.id === 'acceptance-speech');
    child.stdin.write(`${JSON.stringify({ v: 1, id: 'acceptance-hotkey', cmd: 'set_voice_hotkey', key: 'left_option', holdMs: 300 })}\n`);
    const hotkeyResponse = await waitFor(message => message?.kind === 'response' && message?.id === 'acceptance-hotkey');
    child.stdin.write(`${JSON.stringify({ v: 1, id: 'acceptance-shutdown', cmd: 'shutdown' })}\n`);
    await waitFor(message => message?.kind === 'response' && message?.id === 'acceptance-shutdown');

    const permissions = response?.ok ? { ...response.data, microphone: speech?.ok ? speech.data?.microphone : 'unknown' } : null;
    const hotkey = hotkeyResponse?.ok ? hotkeyResponse.data?.key ?? null : null;
    const tapActive = Boolean(hotkeyResponse?.ok && hotkeyResponse.data?.tapActive === true);
    const violations = [...signature.violations];
    if (!permissions || permissions.accessibility !== 'granted') violations.push('Wick 未获得辅助功能权限，请打开系统设置中的 Wick 开关。');
    if (!permissions || permissions.screenRecording !== 'granted') violations.push('Wick 未获得屏幕录制权限，请打开系统设置中的 Wick 开关。');
    if (permissions?.microphone !== 'granted') violations.push('未确认 Wick 的麦克风权限，请在系统设置中检查。');
    if (!tapActive) violations.push('Wick 语音快捷键监听未激活，请检查辅助功能权限。');
    return {
      ok: violations.length === 0,
      permissions,
      tapActive,
      hotkey,
      signatureAuthority: signature.authority,
      violations,
    };
  } catch (error) {
    return {
      ok: false,
      permissions: null,
      tapActive: false,
      hotkey: null,
      signatureAuthority: signature.authority,
      violations: [...signature.violations, error instanceof Error ? error.message : String(error)],
    };
  } finally {
    lines.close();
    child.kill();
  }
}

function option(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const profile = option('--profile') ?? process.env.WICK_USER_DATA_DIR ?? DEFAULT_ACCEPTANCE_PROFILE;
  const appBundle = option('--app');
  const expectedSignIdentity = option('--sign-identity') ?? process.env.WICK_MAC_SIGN_IDENTITY;
  const state = process.argv.includes('--repair')
    ? await prepareAcceptanceProfile({ profile, modelsSource: option('--models-source') })
    : await inspectAcceptanceProfile({ profile, modelsSource: option('--models-source') });
  const permission = appBundle
    ? await probeAcceptancePermissions({ appBundle, expectedSignIdentity })
    : null;
  const report = {
    ...state,
    ...(permission ? { permission } : {}),
    ok: state.ok && (permission ? permission.ok : true),
    violations: [...state.violations, ...(permission?.violations ?? [])],
    ...(expectedSignIdentity ? { macSignIdentity: expectedSignIdentity } : {}),
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
