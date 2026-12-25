import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build, Platform } from 'electron-builder';

if (process.platform !== 'darwin') throw new Error('Wick V2 开发包需要 macOS');
const { version, author, description } = JSON.parse(await readFile('package.json', 'utf8'));
const output = 'v2/release';
const bundle = resolve(output, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Wick V2.app');
if (execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' }).split('\n').includes(`${bundle}/Contents/MacOS/Wick V2`)) {
  throw new Error('请先退出正在运行的 Wick V2 开发包再重新打包');
}
await writeFile('v2/dist/package.json', JSON.stringify({
  name: 'wick-v2-dev', version, author, description, main: 'main/index.mjs',
}));
await build({
  projectDir: resolve('v2/dist'),
  targets: Platform.MAC.createTarget('dir'),
  publish: 'never',
  config: {
    extends: null,
    appId: 'com.wick.v2.dev',
    productName: 'Wick V2',
    directories: { output: resolve(output) },
    electronDist: resolve('node_modules/electron/dist'),
    electronVersion: JSON.parse(await readFile('node_modules/electron/package.json', 'utf8')).version,
    npmRebuild: false,
    files: ['main/**', 'renderer/**', 'preload/**', '!node_modules/**'],
    extraResources: [{ from: 'native', to: 'native', filter: ['wick-helper', 'settings-bounds'] }],
    mac: {
      icon: resolve('build/icon.png'),
      entitlements: resolve('build/entitlements.mac.plist'),
      entitlementsInherit: resolve('build/entitlements.mac.inherit.plist'),
      identity: '-',
      notarize: false,
      extendInfo: {
        NSMicrophoneUsageDescription: 'Wick V2 需要麦克风权限以支持语音输入。此开发版仅检查授权状态，不录音。',
        NSScreenCaptureUsageDescription: 'Wick V2 需要屏幕录制权限以支持屏幕上下文。此开发版仅检查授权状态，不截屏。',
      },
    },
  },
});
execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
console.log(bundle);
