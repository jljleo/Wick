import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { guestCommand } from '../scripts/tart-presets.mjs';

test('虚拟机窗口验证只接受预设，不接受任意脚本或原型成员', () => {
  for (const name of ['toString', '__proto__', 'constructor', '../x', '', 'voice; exit']) {
    assert.throws(() => guestCommand(name, 'out'));
  }
});

test('窗口命令按脚本接口传参，避免把结果路径当成性能对照包或把选项当目录', () => {
  assert.deepEqual(guestCommand('startup', 'out'), ['v2/scripts/measure-startup.mjs']);
  assert.deepEqual(guestCommand('recovery', 'out'), ['v2/scripts/probe-recovery.mjs', 'out']);
  assert.deepEqual(guestCommand('voice-timing', 'out'), ['v2/scripts/voice-timing.mjs', '--packaged', '--pairs']);
  for (const name of ['preview', 'packaged', 'home', 'errors', 'interrupt', 'voice', 'pi', 'pi-preview',
    'models', 'probe-home', 'probe-voice', 'settings', 'clip', 'warning-clip', 'local-model', 'local-home']) {
    const [file, ...args] = guestCommand(name, 'out');
    assert.ok(existsSync(file), file);
    assert.equal(args.includes('--packaged'), ['packaged', 'home', 'errors', 'interrupt', 'voice', 'pi', 'models', 'probe-home', 'probe-voice'].includes(name));
  }
});

test('Home 预览探针使用当前构建，不启动已安装的开发包', () => {
  assert.deepEqual(guestCommand('probe-home-preview', 'out'), ['v2/scripts/probe-home.mjs']);
});
