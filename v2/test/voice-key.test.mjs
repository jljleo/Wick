import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withSwiftModuleMap } from '../../scripts/swift-module-map.mjs';
import { voiceKeys } from '../core/dictation.ts';

async function buildHelper(t) {
  const dir = await mkdtemp(join(tmpdir(), 'wick-voice-key-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const executable = join(dir, 'wick-voice');
  const source = await readFile(new URL('../native/voice.swift', import.meta.url), 'utf8');
  const fake = `
func CGPreflightScreenCaptureAccess() -> Bool {
    ProcessInfo.processInfo.environment["SCREEN"] == "yes"
}

enum Trace {
    static let frames = ProcessInfo.processInfo.environment["TRACE"].map {
        try! JSONDecoder().decode([[Int]].self, from: Data($0.utf8))
    }
    static var index = 0
    static var frame: [Int]? { frames?[index] }
}

func getppid() -> pid_t {
    guard let frames = Trace.frames else { return Darwin.getppid() }
    return Trace.index < frames.count ? 42 : 1
}

func clock_gettime_nsec_np(_ clock: clockid_t) -> UInt64 {
    guard let frame = Trace.frame else { return Darwin.clock_gettime_nsec_np(clock) }
    return UInt64(frame[0]) * 1_000_000
}

@discardableResult func usleep(_ delay: useconds_t) -> Int32 {
    guard Trace.frames != nil else { return Darwin.usleep(delay) }
    Trace.index += 1
    return 0
}

enum CGEventSource {
    static let started = Date()

    static func counterForEventType(_ state: CGEventSourceStateID, eventType: CGEventType) -> UInt32 {
        precondition(state == .hidSystemState && eventType == .keyDown)
        return UInt32(Trace.frame![1])
    }

    static func keyState(_ state: CGEventSourceStateID, key: CGKeyCode) -> Bool {
        precondition(state == .hidSystemState)
        if let frame = Trace.frame {
            precondition((53...63).contains(key))
            return frame.dropFirst(2).contains(Int(key))
        }
        if key == 53 && ProcessInfo.processInfo.environment["ESC"] == "yes" {
            return (0.33...0.39).contains(Date().timeIntervalSince(started))
        }
        if let release = ProcessInfo.processInfo.environment["RELEASE"], String(key) == release,
            Date().timeIntervalSince(started) > 0.42 { return false }
        return ProcessInfo.processInfo.environment["DOWN"]!.split(separator: ",").contains(Substring(String(key)))
    }
}
`;
  withSwiftModuleMap(args => execFileSync(process.env.SWIFTC || 'swiftc', [...args, '-', '-o', executable],
    { input: source + fake }));
  return executable;
}

test('wick-voice checks screen access once without reading stdin or emitting data', { skip: process.platform !== 'darwin' }, async t => {
  const executable = await buildHelper(t);
  for (const [screen, extra, expected] of [['yes', [], 0], ['no', [], 1], ['yes', ['extra'], 2]]) {
    const result = spawnSync(executable, ['--check-screen', ...extra], {
      env: { SCREEN: screen }, timeout: 2000, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.status, expected);
  }
});

test('wick-voice 仅允许指定物理键单独按下，拒绝无效参数', { skip: process.platform !== 'darwin' }, async t => {
  const executable = await buildHelper(t);
  function check(down, ...args) {
    const result = spawnSync(executable, ['--check-voice-key', ...args], {
      env: { DOWN: down.join(',') }, timeout: 5000, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    assert.equal(result.stdout, '');
    return result.status;
  }
  const watch = (down, release, escape = false) => {
    const result = spawnSync(executable, ['--watch-voice-key', '9', '5', String(Date.now())], {
      env: { DOWN: down.join(','), RELEASE: String(release), ESC: escape ? 'yes' : 'no' }, timeout: 3000, encoding: 'utf8',
    });
    assert.ifError(result.error);
    return result.stdout.trim().split('\n');
  };
  for (const released of [9, 59, 60]) assert.deepEqual(watch([9, 59, 60], released), ['held', 'released']);
  assert.deepEqual(watch([9, 59, 60], 9, true), ['held', 'cancel']);
  assert.deepEqual(watch([9, 59], 9), ['']);
  assert.deepEqual(watch([9, 59, 60, 55], 9), ['']);
  const codes = Object.values(voiceKeys).map(key => key.code);
  for (const code of codes) {
    assert.equal(check([code], String(code)), 0);
    assert.equal(check([], String(code)), 1);
    const other = codes.find(k => k !== code);
    assert.equal(check([other], String(code)), 1);
    assert.equal(check([code, other], String(code)), 1);
    assert.equal(check([code, other], String(other)), 1);
  }
  assert.equal(check([58, 61], '61'), 1);
  for (const args of [[], [''], ['57'], ['0x3a'], ['+58'], ['58.0'], ['-1'], ['65536'], ['58', '61']]) {
    assert.equal(check([58], ...args), 2, JSON.stringify(args));
  }
});

const sample = (elapsedMs, keyDownCount, ...physicalKeys) => [elapsedMs, keyDownCount, ...physicalKeys];

async function monitor(t, flag) {
  const executable = await buildHelper(t);
  return (frames, codes = [59, 58], status = 0) => {
    const result = spawnSync(executable, [flag, ...codes.map(String)], {
      input: 'arm\n', env: { TRACE: JSON.stringify(frames) }, timeout: 3000, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr || JSON.stringify(codes));
    if (status === 0) assert.ok(result.stdout.startsWith('ready\n'));
    return result.stdout.replace(/^ready\n/, '');
  };
}

test('单修饰键在预热、聆听和松手同帧优先取消，Esc 短按和额外按键也阻止提交', { skip: process.platform !== 'darwin' }, async t => {
  const watch = await monitor(t, '--watch-voice-modifier');
  for (const { code } of Object.values(voiceKeys)) {
    const other = code === 58 ? 61 : 58;
    assert.equal(watch([
      sample(0, 1, code), sample(400, 1, code), sample(450, 1), sample(500, 1, other), sample(900, 1, other), sample(920, 1),
      sample(950, 1, code), sample(1249, 1, code), sample(1250, 1),
      sample(1300, 1, code), sample(1500, 1, code, 53), sample(1700, 1, code), sample(1800, 1),
      sample(1850, 1, code), sample(2150, 1, code), sample(2200, 1, code, 53), sample(2600, 1, code), sample(2700, 1),
      sample(2750, 1, code), sample(3050, 1, code), sample(3100, 1, code, other), sample(3150, 1),
      sample(3200, 1, code), sample(3500, 1, code), sample(3550, 2),
      sample(3600, 2, code), sample(3900, 2, code), sample(3950, 2, 53), sample(4000, 2),
      sample(4050, 2, code), sample(4350, 2, code), sample(4400, 2),
    ], [code]), 'prepare\ncancel\n'.repeat(2) + 'prepare\nheld\ncancel\n'.repeat(4) + 'prepare\nheld\nreleased\n');
  }
  for (const codes of [[], [58, 61], [63, 59], [58, 58], [57], [53], [9], ['+58'], ['058']]) {
    assert.equal(watch([sample(0, 0)], codes, 2), '');
  }
});

test('纯修饰组合精确匹配物理键，松开任一键只结束一次，全部松开后可再次触发', { skip: process.platform !== 'darwin' }, async t => {
  const watch = await monitor(t, '--watch-voice-modifiers');
  assert.equal(watch([
    sample(0, 12, 59, 58), sample(400, 12, 58), sample(450, 12, 59, 58), sample(900, 12),
    sample(950, 12, 62, 58), sample(1350, 12, 59, 61), sample(1750, 12),
    sample(1800, 12, 58), sample(1850, 12, 59, 58), sample(2150, 12, 59, 58), sample(2200, 12, 59, 58),
    sample(2250, 12, 58), sample(2300, 12, 59, 58), sample(2700, 12, 59, 58), sample(2800, 12),
    sample(2850, 12, 59, 58), sample(3150, 12, 59, 58), sample(3160, 12, 59), sample(3200, 12),
  ]), 'prepare\nheld\nreleased\nprepare\nheld\nreleased\n');
  assert.equal(watch([sample(0, 0), sample(10, 0, 59, 58), sample(309, 0, 59, 58), sample(310, 0)]), 'prepare\ncancel\n');
  for (const codes of [[58, 61], [62, 60, 54], [59, 58, 56, 55]]) {
    assert.equal(watch([sample(0, 0), sample(10, 0, ...codes), sample(310, 0, ...codes), sample(320, 0)], codes), 'prepare\nheld\nreleased\n');
  }
  for (const codes of [[], [59], [59, 59], [59, 63], [58, 57], [59, 9], [59, '+58'], [59, 58, 56, 55, 62]]) {
    assert.equal(watch([sample(0, 0)], codes, 2), '');
  }
  for (const extra of [53, 54, 60, 61, 63]) {
    assert.equal(watch([sample(0, 0), sample(10, 0, 59, 58, extra), sample(300, 0, 59, 58), sample(700, 0, 59, 58), sample(800, 0)]), '');
    assert.equal(watch([
      sample(0, 0), sample(10, 0, 59, 58), sample(310, 0, 59, 58), sample(320, 0, 59, 58, extra), sample(700, 0, 59, 58), sample(800, 0),
    ]), 'prepare\nheld\ncancel\n');
  }
  assert.equal(watch([
    sample(0, 0), sample(10, 0, 59, 58), sample(30, 1, 59, 58), sample(400, 1, 59, 58), sample(450, 1),
    sample(500, 1, 59, 58), sample(800, 1, 59, 58), sample(810, 2, 58), sample(820, 2),
    sample(830, 3, 59, 58), sample(1300, 3, 59, 58), sample(1310, 3),
  ]), 'prepare\ncancel\nprepare\nheld\ncancel\n');
  assert.equal(watch([
    sample(0, 0), sample(10, 0, 59, 58), sample(310, 0, 59, 58), sample(62010, 0, 59, 58), sample(62400, 0, 59, 58), sample(62500, 0),
  ]), 'prepare\nheld\ncancel\n');
});
