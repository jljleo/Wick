#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const runFile = promisify(execFile);

export const OBSERVER_CAPABILITIES = Object.freeze({
  readOnly: true,
  canActivateChrome: false,
  canSendInput: false,
  actionSource: false,
} as const);

export type ObserverSample = {
  sequence: number;
  at: string;
  platform: NodeJS.Platform;
  status: 'observed' | 'unavailable';
  foreground: { kind: 'chrome' | 'other'; ref: string } | null;
  windowRef: string | null;
  chrome: { running: boolean; bundle: string | null; version: string | null; frontmost: boolean;
    windowRef: string | null; activeTabRef: string | null } | null;
  blindSpots: string[];
  blindSpotCodes: string[];
};

export type CalibrationMode = 'positive' | 'negative' | 'missing';
export type CalibrationResult = {
  scope: 'calibration_only';
  mode: CalibrationMode;
  verdict: 'passed' | 'failed' | 'inconclusive';
  reason: string;
  sampleCount: number;
  observedCount: number;
  blindSpots: string[];
  blindSpotCodes: string[];
};

const CHROME_BUNDLES = new Set([
  'com.google.Chrome',
  'com.google.Chrome.forTesting',
]);

const BASE_BLIND_SPOTS = [
  { code: 'sampling_gap', text: '离散采样可能漏掉短暂的前台、窗口或标签变化。' },
  { code: 'background_activity_unobservable', text: '只能观察当前系统可访问状态，不能证明后台页面、网站脚本或网络请求没有活动。' },
  { code: 'causality_unobservable', text: '无法区分用户操作与应用触发的变化；校准结果不用于归因动作来源。' },
  { code: 'target_front_window_only', text: '只读取目标 Chrome 的前窗口，其他窗口或标签中的变化不可见。' },
  { code: 'window_identity_index_only', text: '窗口引用使用进程内可访问窗口序号，不提供系统窗口编号；同序号替换或重排存在盲区。' },
  { code: 'tab_identity_index_only', text: '活动标签没有稳定标识时使用标签组内序号；同 URL/标题不作为身份，但标签重排或替换仍有盲区。' },
  { code: 'occlusion_or_minimized_unobservable', text: '窗口被遮挡、最小化或跨显示器时，可访问树不能证明用户实际看到的焦点和画面。' },
  { code: 'profile_identity_unverified', text: '只按用户提供的 PID 定位 Chrome，不能验证其 Profile、授权范围或其他 Chrome 实例是否同时存在。' },
  { code: 'macos_only', text: '当前实现面向 macOS，其他平台保持 blocked/inconclusive。' },
] as const;
const BASE_BLIND_SPOT_CODES: string[] = BASE_BLIND_SPOTS.map(value => value.code);

export function isSupportedChromeBundle(bundle: string | null | undefined): boolean {
  return bundle !== null && bundle !== undefined && CHROME_BUNDLES.has(bundle);
}

export const SYSTEM_OBSERVATION_SCRIPT = `
ObjC.import('ApplicationServices');
ObjC.import('AppKit');
ObjC.bindFunction('AXUIElementCreateApplication', ['id', ['unsigned int']]);
ObjC.bindFunction('AXUIElementCopyAttributeValue', ['int', ['id', 'id', 'id*']]);

function copyAttribute(element, name) {
  const value = Ref();
  return $.AXUIElementCopyAttributeValue(element, name, value) === 0 ? value[0] : null;
}

function textAttribute(element, name) {
  const value = copyAttribute(element, name);
  if (!value) return '';
  try { return String(value.js); } catch (_) { return ''; }
}

function children(element) {
  const value = copyAttribute(element, 'AXChildren');
  if (!value) return [];
  const result = [];
  for (let index = 0; index < value.count; index += 1) result.push(value.objectAtIndex(index));
  return result;
}

function selectedTab(element, depth, budget) {
  if (depth > 10 || budget.visited >= 2000) return null;
  budget.visited += 1;
  if (textAttribute(element, 'AXRole') === 'AXTabGroup') {
    let tabIndex = 0;
    for (const child of children(element)) {
      if (textAttribute(child, 'AXRole') !== 'AXRadioButton') continue;
      tabIndex += 1;
      const selected = copyAttribute(child, 'AXSelected');
      if (selected && selected.js === true) {
        const identifier = textAttribute(child, 'AXIdentifier');
        return {
          title: textAttribute(child, 'AXTitle'),
          identifier: identifier ? 'id:' + identifier : 'index:' + tabIndex,
        };
      }
    }
  }
  for (const child of children(element)) {
    const found = selectedTab(child, depth + 1, budget);
    if (found) return found;
  }
  return null;
}

function sameElement(left, right) {
  if (left === right) return true;
  try { return typeof left.isEqual === 'function' && left.isEqual(right); }
  catch (_) { return false; }
}

function windowRefFor(windows, candidate) {
  if (windows) {
    for (let index = 0; index < windows.count; index += 1) {
      if (sameElement(windows.objectAtIndex(index), candidate)) return 'index:' + (index + 1);
    }
  }
  return '';
}

function windowEvidence(element, requireTabs) {
  let candidate = copyAttribute(element, 'AXFocusedWindow');
  if (!candidate) candidate = copyAttribute(element, 'AXMainWindow');
  if (!candidate) return { windowRef: '', tab: null };
  const tab = selectedTab(candidate, 0, { visited: 0 });
  if (requireTabs && !tab) return { windowRef: '', tab: null };
  return { windowRef: windowRefFor(copyAttribute(element, 'AXWindows'), candidate), tab };
}

function run(argv) {
  if (argv.length !== 1) return '';
  const targetPid = Number(argv[0]);
  const front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  const frontBundle = front && front.bundleIdentifier ? String(front.bundleIdentifier.js) : '';
  const frontPid = front ? Number(front.processIdentifier) : 0;
  let frontWindowRef = '';
  try {
    frontWindowRef = windowEvidence($.AXUIElementCreateApplication(frontPid), false).windowRef;
  } catch (_) {}

  let targetFound = false;
  let targetBundle = '';
  let targetVersion = '';
  let targetFrontmost = false;
  let targetWindowRef = '';
  let targetTabTitle = '';
  let targetTabIdentifier = '';
  try {
    const target = $.NSRunningApplication.runningApplicationWithProcessIdentifier(targetPid);
    targetFound = Boolean(target);
    if (target) {
      targetBundle = target.bundleIdentifier ? String(target.bundleIdentifier.js) : '';
      targetFrontmost = Boolean(target.active);
      try {
        const bundle = target.bundleURL ? $.NSBundle.bundleWithURL(target.bundleURL) : null;
        const info = bundle ? bundle.infoDictionary : null;
        const version = info ? info.objectForKey('CFBundleShortVersionString') : null;
        targetVersion = version ? String(version.js) : '';
      } catch (_) {}
      const evidence = windowEvidence($.AXUIElementCreateApplication(targetPid), true);
      targetWindowRef = evidence.windowRef;
      if (evidence.tab) {
        targetTabTitle = evidence.tab.title;
        targetTabIdentifier = evidence.tab.identifier;
      }
    }
  } catch (_) {}

  return [
    frontBundle, String(frontPid), frontWindowRef, String(targetFound), targetBundle,
    targetVersion, String(targetFrontmost), targetWindowRef, targetTabTitle, targetTabIdentifier,
  ].join(String.fromCharCode(30));
}
`;

function digest(namespace: string, value: string) {
  return createHash('sha256').update(namespace).update('\0').update(value).digest('hex').slice(0, 24);
}

function unavailable(sequence: number, code: string): ObserverSample {
  return {
    sequence,
    at: new Date().toISOString(),
    platform: process.platform,
    status: 'unavailable',
    foreground: null,
    windowRef: null,
    chrome: null,
    blindSpots: [...BASE_BLIND_SPOTS.map(value => value.text), `观察证据缺失：${code}。`],
    blindSpotCodes: [...BASE_BLIND_SPOT_CODES, code],
  };
}

export function observationFailureCode(stderr: unknown): string {
  return /not allowed assistive access|not authorized to send apple events|assistive access|\(-1719\)|\(-1743\)/i
    .test(String(stderr ?? '')) ? 'accessibility_permission_denied' : 'system_observation_unavailable';
}

export function chromeVersion(value: string | null | undefined): string | null {
  return value?.match(/\b\d{1,4}(?:\.\d{1,6}){1,3}\b/)?.[0] ?? null;
}

export async function readSystemObservation(sequence: number, targetPid: number | null = null): Promise<ObserverSample> {
  if (process.platform !== 'darwin') return unavailable(sequence, 'unsupported_platform');
  if (targetPid === null || !Number.isSafeInteger(targetPid) || targetPid <= 0) {
    return unavailable(sequence, 'chrome_instance_not_specified');
  }
  let stdout: string;
  try {
    const result = await runFile('/usr/bin/osascript', [
      '-l', 'JavaScript', '-e', SYSTEM_OBSERVATION_SCRIPT, String(targetPid),
    ], {
      timeout: 4000,
      maxBuffer: 64 * 1024,
      encoding: 'utf8',
    });
    stdout = result.stdout;
  } catch (error) {
    const stderr = typeof error === 'object' && error && 'stderr' in error
      ? String((error as { stderr?: unknown }).stderr ?? '')
      : '';
    return unavailable(sequence, observationFailureCode(stderr));
  }
  const fields = stdout.replace(/\r?\n$/, '').split('\u001e');
  if (fields.length !== 10) return unavailable(sequence, 'system_observation_malformed');
  const [
    frontBundle, frontPid, frontWindowRef, targetFound, targetBundle,
    rawTargetVersion, targetFrontmost, targetWindowRef, targetTabTitle, targetTabIdentifier,
  ] = fields;
  if ([frontBundle, frontPid, frontWindowRef, targetFound, targetBundle,
    rawTargetVersion, targetFrontmost, targetWindowRef, targetTabTitle, targetTabIdentifier]
    .some(value => value === undefined)) return unavailable(sequence, 'system_observation_malformed');
  if (targetFound !== 'true') return unavailable(sequence, 'target_chrome_unavailable');
  if (!isSupportedChromeBundle(targetBundle)) return unavailable(sequence, 'target_identity_mismatch');

  const targetVersion = chromeVersion(rawTargetVersion);
  const blindSpots: string[] = BASE_BLIND_SPOTS.map(value => value.text);
  const blindSpotCodes: string[] = [...BASE_BLIND_SPOT_CODES];
  const windowRef = (frontPid ?? '') && (frontWindowRef ?? '')
    ? digest('foreground-window', `${frontPid ?? ''}\0${frontWindowRef ?? ''}`)
    : null;
  if (!windowRef) {
    blindSpots.push('系统可访问树未提供前台窗口引用。');
    blindSpotCodes.push('foreground_window_unavailable');
  }
  const chromeWindowRef = (targetWindowRef ?? '')
    ? digest('chrome-window', `${targetPid}\0${targetWindowRef ?? ''}`)
    : null;
  if (!chromeWindowRef) {
    blindSpots.push('系统可访问树未提供目标 Chrome 窗口引用。');
    blindSpotCodes.push('chrome_window_unavailable');
  }
  const tabIdentity = (targetTabIdentifier ?? '').trim();
  const activeTabRef = tabIdentity ? digest('browser-tab', tabIdentity) : null;
  if (!activeTabRef) {
    blindSpots.push('系统可访问树未提供活动标签证据。');
    blindSpotCodes.push('active_tab_unavailable');
  }
  if (!targetVersion) {
    blindSpots.push('系统可访问树未提供目标 Chrome 版本。');
    blindSpotCodes.push('chrome_version_unavailable');
  }
  return {
    sequence,
    at: new Date().toISOString(),
    platform: process.platform,
    status: 'observed',
    foreground: {
      kind: (frontPid ?? '') === String(targetPid) && targetFrontmost === 'true'
        && isSupportedChromeBundle(frontBundle) ? 'chrome' : 'other',
      ref: digest('foreground', `${frontBundle ?? ''}\0${frontPid ?? ''}`),
    },
    windowRef,
    chrome: {
      running: true,
      bundle: targetBundle ?? null,
      version: targetVersion,
      frontmost: targetFrontmost === 'true',
      windowRef: chromeWindowRef,
      activeTabRef,
    },
    blindSpots,
    blindSpotCodes,
  };
}

export function classifyCalibration(samples: readonly ObserverSample[], mode: CalibrationMode): CalibrationResult {
  const blindSpots = [...new Set(samples.flatMap(sample => sample.blindSpots))];
  const blindSpotCodes = [...new Set(samples.flatMap(sample => sample.blindSpotCodes))];
  const base = {
    scope: 'calibration_only' as const,
    mode,
    sampleCount: samples.length,
    observedCount: samples.filter(sample => sample.status === 'observed').length,
    blindSpots: [...new Set([...BASE_BLIND_SPOTS.map(value => value.text), ...blindSpots])],
    blindSpotCodes: [...new Set([...BASE_BLIND_SPOT_CODES, ...blindSpotCodes])],
  };
  if (mode === 'missing') return { ...base, verdict: 'inconclusive', reason: 'missing_evidence' };
  if (samples.length < 2) return { ...base, verdict: 'inconclusive', reason: 'insufficient_samples' };
  if (samples.some((sample, index) => index > 0 && sample.sequence !== samples[index - 1]!.sequence + 1)) {
    return { ...base, verdict: 'inconclusive', reason: 'sequence_gap' };
  }
  if (samples.some(sample => sample.status !== 'observed' || !sample.foreground || !sample.windowRef
    || !sample.chrome || !sample.chrome.running || !sample.chrome.windowRef)) {
    return { ...base, verdict: 'inconclusive', reason: 'missing_evidence' };
  }
  if (samples.some(sample => !sample.chrome?.bundle || !isSupportedChromeBundle(sample.chrome.bundle)
    || !sample.chrome.version?.trim())) {
    return { ...base, verdict: 'inconclusive', reason: 'chrome_identity_incomplete' };
  }
  if (blindSpotCodes.includes('chrome_instance_ambiguous')) {
    return { ...base, verdict: 'inconclusive', reason: 'chrome_instance_ambiguous' };
  }
  if (samples.some(sample => sample.chrome?.activeTabRef === null)) {
    return { ...base, verdict: 'inconclusive', reason: 'active_tab_unavailable' };
  }
  if (new Set(samples.map(sample => sample.chrome?.windowRef)).size !== 1) {
    return { ...base, verdict: 'inconclusive', reason: 'chrome_window_changed' };
  }
  const tabRefs = new Set(samples.flatMap(sample => sample.chrome?.activeTabRef ?? []));
  const chromeForeground = (sample: ObserverSample) =>
    sample.foreground?.kind === 'chrome' && sample.chrome?.frontmost === true;
  if (samples.some(sample => !sample.foreground
    || (sample.foreground.kind === 'chrome') !== (sample.chrome?.frontmost === true))) {
    return { ...base, verdict: 'inconclusive', reason: 'foreground_evidence_conflict' };
  }
  if (mode === 'positive') {
    const enteredChrome = samples.findIndex((sample, index) => index > 0
      && chromeForeground(sample) && !chromeForeground(samples[index - 1]!));
    const tabTransition = enteredChrome > 0 && samples.some((sample, index) => index > enteredChrome
      && chromeForeground(sample)
      && chromeForeground(samples[index - 1]!)
      && samples[index - 1]?.chrome?.activeTabRef !== sample.chrome?.activeTabRef);
    return tabTransition && tabRefs.size >= 2
      ? { ...base, verdict: 'passed', reason: 'chrome_and_active_tab_change_observed' }
      : { ...base, verdict: 'failed', reason: 'positive_transition_not_observed' };
  }
  const switchedAwayIndex = samples.findIndex((sample, index) => index > 0 && !chromeForeground(sample));
  const switchedAway = chromeForeground(samples[0]!) && switchedAwayIndex > 0
    && samples.slice(switchedAwayIndex).every(sample => !chromeForeground(sample));
  return switchedAway && tabRefs.size === 1
    ? { ...base, verdict: 'passed', reason: 'foreground_changed_without_tab_change' }
    : { ...base, verdict: 'failed', reason: 'negative_baseline_not_observed' };
}

function argument(name: string) {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1] ?? null;
}

function boundedNumber(raw: string | null, fallback: number, min: number, max: number) {
  const value = Number(raw ?? fallback);
  return Number.isFinite(value) && value >= min && value <= max ? Math.trunc(value) : fallback;
}

function printHelp() {
  process.stdout.write(`只读监督观察探针（不会激活浏览器或发送输入）

  --calibrate positive   用户手动切到目标 Chrome 并切换活动标签
  --calibrate negative   用户手动切到其他应用，保持目标 Chrome 标签不变
  --calibrate missing    固定验证证据缺失只能得到 inconclusive
  --chrome-pid <pid>     用户手动启动的独立测试 Chrome 进程号；positive/negative 必填
  --duration-ms <ms>     校准采样时长，默认 30000
  --interval-ms <ms>     采样间隔，默认 500

输出为 JSON；passed 仅表示本次观察校准成立，不是任务“未激活”验收。`);
}

async function main() {
  if (process.argv.includes('--help') || process.argv.length <= 2) {
    printHelp();
    return;
  }
  const rawMode = argument('--calibrate');
  if (rawMode !== 'positive' && rawMode !== 'negative' && rawMode !== 'missing') {
    process.stderr.write('需要 --calibrate positive|negative|missing。\n');
    process.exitCode = 2;
    return;
  }
  if (rawMode === 'missing') {
    process.stdout.write(`${JSON.stringify(classifyCalibration([], 'missing'))}\n`);
    process.exitCode = 2;
    return;
  }
  const targetPid = Number(argument('--chrome-pid'));
  if (!Number.isSafeInteger(targetPid) || targetPid <= 0) {
    process.stderr.write('positive/negative 校准需要用户手动测试 Chrome 的 --chrome-pid。\n');
    process.exitCode = 2;
    return;
  }
  const durationMs = boundedNumber(argument('--duration-ms'), 30_000, 2000, 300_000);
  const intervalMs = boundedNumber(argument('--interval-ms'), 500, 100, 5000);
  process.stderr.write(rawMode === 'positive'
    ? '请手动切到目标 Chrome 并切换活动标签；探针不会操作浏览器。\n'
    : '请手动切到其他应用并保持目标 Chrome 标签不变；探针不会操作浏览器。\n');
  const samples: ObserverSample[] = [];
  const deadline = Date.now() + durationMs;
  for (let sequence = 0; Date.now() < deadline; sequence += 1) {
    const sample = await readSystemObservation(sequence, targetPid);
    samples.push(sample);
    process.stdout.write(`${JSON.stringify(sample)}\n`);
    await new Promise(resolvePromise => setTimeout(resolvePromise, intervalMs));
  }
  const result = classifyCalibration(samples, rawMode);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = result.verdict === 'passed' ? 0 : result.verdict === 'failed' ? 1 : 2;
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entry) {
  main().catch(() => {
    process.stderr.write('观察探针失败；未执行浏览器操作。\n');
    process.exitCode = 2;
  });
}
