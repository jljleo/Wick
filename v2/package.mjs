import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { build, Platform } from 'electron-builder';
import { resolveSignAsync, wrapOptionsForFile } from '../scripts/mac-sign.mjs';
import { verifyBundle, voicePrivacy, verifyHelperPrivacy } from './scripts/prepare-voice.mjs';

function signingIdentity() {
  const requested = process.env.WICK_V2_SIGN_IDENTITY?.trim().toUpperCase();
  if (requested === '-') {
    console.warn('临时签名会随构建变化，macOS 可能要求重新授权。');
    return '-';
  }
  const output = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  const identities = new Set();
  for (const [, hash] of output.matchAll(/^\s*\d+\)\s+([A-F0-9]{40})\s+"Apple Development: /gm)) {
    if (!requested || hash === requested) identities.add(hash);
  }
  if (identities.size !== 1) {
    throw new Error('未匹配到唯一有效的 Apple Development 证书。请安装开发证书或用 WICK_V2_SIGN_IDENTITY 指定完整 SHA-1 指纹。');
  }
  return [...identities][0];
}

if (process.platform !== 'darwin') throw new Error('Wick V2 开发包需要 macOS');
const output = 'v2/release';
const archDir = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
const bundle = resolve(output, archDir, 'Wick V2.app');
function checkNotRunning() {
  if (execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' }).split('\n').includes(`${bundle}/Contents/MacOS/Wick V2`)) {
    throw new Error('请先退出正在运行的 Wick V2 开发包再重新打包');
  }
}
checkNotRunning();
const identity = signingIdentity();
await mkdir(dirname(bundle), { recursive: true });
const stage = await mkdtemp(resolve(output, '.sign-'));
const candidate = resolve(stage, archDir, 'Wick V2.app');
const previous = resolve(stage, 'previous.app');
let saved = false;
try {
  await build({
    projectDir: resolve('v2'),
    targets: Platform.MAC.createTarget('dir'),
    publish: 'never',
    config: {
      extends: null,
      appId: 'com.wick.v2.dev',
      productName: 'Wick V2',
      directories: { output: stage },
      electronDist: resolve('node_modules/electron/dist'),
      electronVersion: JSON.parse(await readFile('node_modules/electron/package.json', 'utf8')).version,
      forceCodeSigning: true,
      npmRebuild: false,
      files: ['dist/main/**', 'dist/renderer/**', 'dist/preload/**', 'dist/icons/WickTemplate*.png'],
      extraResources: [{ from: 'dist/native', to: 'native', filter: ['wick-helper', 'settings-bounds', 'wick-voice'] }],
      async afterPack(context) {
        await verifyBundle(context);
        const helper = resolve(context.appOutDir, 'Wick V2.app/Contents/Resources/native/wick-helper');
        verifyHelperPrivacy(execFileSync('otool', ['-P', helper], { encoding: 'utf8' }));
      },
      mac: {
        icon: resolve('v2/icons/Pearl.icns'),
        entitlements: resolve('build/entitlements.mac.plist'),
        entitlementsInherit: resolve('build/entitlements.mac.inherit.plist'),
        identity,
        // builder 按名称做子串匹配，连字符也可能匹配真实证书。
        sign: options => resolveSignAsync()({
          ...options, identity, optionsForFile: wrapOptionsForFile(options.optionsForFile),
        }),
        timestamp: 'none',
        notarize: false,
        extendInfo: voicePrivacy,
      },
    },
  });
  const requirement = identity === '-' ? [] : [`-R=certificate leaf = H"${identity}"`];
  execFileSync('codesign', ['--verify', '--deep', '--strict', ...requirement, candidate], { stdio: 'inherit' });
  checkNotRunning();
  try {
    await rename(bundle, previous);
    saved = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    await rename(candidate, bundle);
    saved = false;
  } catch (error) {
    if (saved) await rename(previous, bundle);
    saved = false;
    throw error;
  }
} finally {
  if (!saved) await rm(stage, { recursive: true, force: true });
}
console.log(bundle);
