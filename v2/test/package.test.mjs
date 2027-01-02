import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = new URL('../package.mjs', import.meta.url).href;
const first = 'A'.repeat(40);
const second = 'B'.repeat(40);
const development = `  1) ${first} "Apple Development: Example"`;
const several = `${development}\n  2) ${second} "Apple Development: Another"`;
const relative = join(process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Wick V2.app');
const bundle = join('v2/release', relative);
export { wrapOptionsForFile } from '../../scripts/mac-sign.mjs';
let identities, config, verify, signedWith, fileOptions, failure;

// 替换打包脚本的外部命令与构建器，避免访问钥匙串或覆盖本机开发包。
registerHooks({ resolve(specifier, context, next) {
  const external = ['electron-builder', 'node:child_process', '../scripts/mac-sign.mjs'];
  if (context.parentURL?.startsWith(script) && external.includes(specifier)) {
    return { url: import.meta.url, shortCircuit: true };
  }
  return next(specifier, context);
} });
export const Platform = { MAC: { createTarget: () => [] } };
export function resolveSignAsync() {
  return async options => { signedWith = options.identity; fileOptions = options.optionsForFile; };
}
export async function build(options) {
  config = options.config;
  const target = join(config.directories.output, relative);
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'version'), 'new');
  const sign = config.mac.sign ?? resolveSignAsync();
  await sign({ identity: 'Apple Development: Example-With-Hyphen' });
}
export function execFileSync(command, args) {
  if (command === 'ps') {
    return failure === 'running' && verify ? resolve(bundle, 'Contents/MacOS/Wick V2') : '';
  }
  if (command === 'codesign') {
    verify = args;
    if (failure === 'signature') throw new Error('签名不符');
    if (failure === 'replace') {
      const candidate = join(config.directories.output, relative);
      assert.equal(args.at(-1), candidate);
      assert.ok(candidate.startsWith(process.cwd() + '/v2/release/.sign-'));
      rmSync(candidate, { recursive: true });
    }
    return;
  }
  assert.equal(command, '/usr/bin/security');
  assert.deepEqual(args, ['find-identity', '-v', '-p', 'codesigning']);
  return identities;
}

async function pack(t, output, requested, fail) {
  const cwd = process.cwd();
  const sandbox = await mkdtemp(join(tmpdir(), 'wick-pack-'));
  t.after(async () => {
    process.chdir(cwd);
    await rm(sandbox, { recursive: true, force: true });
  });
  process.chdir(sandbox);
  await symlink(join(cwd, 'node_modules'), 'node_modules');
  await mkdir(bundle, { recursive: true });
  await writeFile(join(bundle, 'version'), 'old');
  failure = fail;
  t.mock.method(console, 'log', () => {});
  t.mock.property(process, 'platform', 'darwin');
  t.mock.property(process, 'env', { WICK_V2_SIGN_IDENTITY: requested });
  identities = output;
  config = verify = signedWith = undefined;
  await import(`${script}?${t.name}`);
}

test('开发包默认使用唯一有效的 Apple Development 证书并核对签名', async t => {
  await pack(t, `${development}\n  2) ${second} "Developer ID Application: Example"`);
  assert.equal(await readFile(join(bundle, 'version'), 'utf8'), 'new');
  assert.equal(config.mac.identity, first);
  assert.equal(config.forceCodeSigning, true);
  assert.ok(verify.includes(`-R=certificate leaf = H"${first}"`));
});

for (const [name, output, requested] of [
  ['无开发证书', '  0 valid identities found'],
  ['多张开发证书', several],
  ['指定证书不匹配', development, second],
]) {
  test(`${name}时在覆盖开发包前停止`, async t => {
    await assert.rejects(pack(t, output, requested), /Apple Development/);
    assert.equal(config, undefined);
  });
}

test('可按完整指纹指定开发证书', async t => {
  await pack(t, several, second.toLowerCase());
  assert.equal(config.mac.identity, second);
  assert.equal(signedWith, second);
});

test('开发包签名不请求时间戳服务', async t => {
  await pack(t, development);
  assert.equal(config.mac.timestamp, 'none');
});

test('显式指定 - 使用临时签名，避免误选名称带连字符的证书', async t => {
  t.mock.method(console, 'warn', () => {});
  await pack(t, '', '-');
  assert.equal(config.mac.identity, '-');
  assert.equal(signedWith, '-');
  assert.ok(verify.includes('--strict'));
});

for (const [name, fail, expected] of [
  ['签名不符', 'signature', /签名不符/],
  ['打包期间启动了旧包', 'running', /请先退出/],
  ['验签后新包消失导致替换失败', 'replace', /ENOENT/],
]) {
  test(`${name}时保留原开发包`, async t => {
    await assert.rejects(pack(t, development, undefined, fail), expected);
    assert.equal(await readFile(join(bundle, 'version'), 'utf8'), 'old');
  });
}

test('the package includes only native helpers outside asar and verifies voice before signing', async t => {
  await pack(t, development);
  assert.deepEqual(config.extraResources, [
    { from: 'dist/native', to: 'native', filter: ['wick-helper', 'settings-bounds', 'wick-voice'] },
  ]);
  assert.ok(config.extraResources.every(r => !/profile|evidence|auth\.json/.test(r.from)));
  assert.equal(typeof config.afterPack, 'function');
  await assert.rejects(config.afterPack({ appOutDir: resolve('v2/empty') }), /wick-voice/);
});

test('the signed package explains when a screen is captured and who can see it', async t => {
  await pack(t, development);
  const prompt = config.mac.extendInfo.NSScreenCaptureUsageDescription;
  for (const detail of ['发送文字', '松开语音输入键', '指针所在屏幕', '当前模型', '按需', '重发消息不会重新截图']) assert.ok(prompt.includes(detail), detail);
  assert.doesNotMatch(prompt, /不截屏/);
});

test('both macOS speech prompts explain held input, on-device recognition and Home submission', async t => {
  await pack(t, development);
  for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription']) {
    const prompt = config.mac.extendInfo[key];
    for (const detail of ['按住', '设备上', '不保留原音', '转写', '提交到 Home']) assert.ok(prompt?.includes(detail), key + ' ' + detail);
  }
});

test('only the microphone helper receives the dedicated audio input entitlements', async t => {
  await pack(t, development);
  const dir = join(bundle, 'Contents/Resources/native');
  assert.match(fileOptions(join(dir, 'wick-helper')).entitlements, /entitlements[.]helper[.]plist$/);
  assert.equal(fileOptions(join(dir, 'wick-voice')).entitlements, undefined);
});
