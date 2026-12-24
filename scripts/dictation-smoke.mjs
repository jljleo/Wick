// Independent AppKit processes exercise the actual AX focus guard. No microphone or synthetic keys.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { withSwiftModuleMap } from './swift-module-map.mjs';

if (process.platform !== 'darwin') throw Error('需要 macOS 桌面及已有的辅助功能权限。');
const root = resolve(import.meta.dirname, '..');
const fixtures = join(root, 'test/fixtures/dictation');
const dir = await mkdtemp(join(tmpdir(), 'wick-dictation-'));
const children = [];

function launch(name, ...args) {
  const child = spawn(join(dir, name), args, { stdio: ['pipe', 'pipe', 'inherit'] });
  children.push(child);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function request(input = '') {
    if (input) child.stdin.write(input + '\n');
    const row = await lines.next();
    if (row.done) throw Error('测试进程提前退出 ' + name);
    assert.ok(!['wrong-editor', 'not-fixture', 'unknown'].includes(row.value), row.value);
    if (input) await delay(110); // Wait for the AX observer to receive any selection or focus change.
    return row.value;
  }
  return { request, pid: child.pid };
}

const timeout = setTimeout(() => children.forEach(child => child.kill()), 30000);
try {
  withSwiftModuleMap(args => {
    function compile(name, ...files) {
      execFileSync(process.env.SWIFTC?.trim() || 'swiftc', [
        '-O', ...args, '-framework', 'AppKit', '-framework', 'ApplicationServices', ...files, '-o', join(dir, name),
      ], { stdio: 'inherit', timeout: 20000 });
    }
    compile('WickDictationEditor', join(fixtures, 'Editor.swift'));
    compile('CheckTarget', join(root, 'native/macos-helper/Dictation.swift'), join(fixtures, 'main.swift'));
  });

  const { request: editor, pid } = launch('WickDictationEditor');
  assert.equal(await editor(), 'ready');
  await delay(450);
  const { request: probe } = launch('CheckTarget', String(pid));
  assert.equal(await probe(), 'trusted', '本终端没有辅助功能权限，未请求提权');
  await delay(250);
  const original = '中文 🌏 示例原文|单行文本|0';
  async function verify(title, setup, during, eligible, expected = original) {
    await editor('reset');
    if (setup) await editor(setup);
    assert.equal(await probe('begin'), eligible ? 'eligible' : 'refused', title);
    for (const op of during) await (op === 'revoke' ? probe(op) : editor(op));
    const insert = eligible && !during.length;
    assert.equal(await probe('end'), insert ? 'inserted' : 'refused', title);
    assert.equal(await editor('read'), expected, title);
    console.log('PASS', title);
  }
  await verify('选区位于 emoji 之后', '', [], true, '中文 🌏 好原文|单行文本|0');
  await verify('文末插入', 'end', [], true, '中文 🌏 示例原文好|单行文本|0');
  await verify('移动光标', '', ['move'], true);
  await verify('正文变化', '', ['change'], true, '中文 🌏 示例原文改变|单行文本|0');
  await verify('切换并返回', '', ['away', 'back'], true);
  await verify('按键取消', '', ['revoke'], true);
  await verify('单行文本', 'single', [], true, '中文 🌏 示例原文|好文本|0');
  await verify('只读文本', 'readonly', [], false);
  await verify('多处选择', 'multi', [], false);
  await verify('安全文本框', 'secret', [], false);
} finally {
  clearTimeout(timeout);
  await Promise.all(children.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, 'exit');
    child.stdin.end('quit\n');
    const timer = setTimeout(() => child.kill(), 1500);
    try { await exit; } finally { clearTimeout(timer); }
  }));
  await rm(dir, { recursive: true, force: true });
}
