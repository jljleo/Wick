import { chmodSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { withSwiftModuleMap } from './swift-module-map.mjs';
import { dirname, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') process.exit(0);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(root, 'native/macos-helper');
const sources = readdirSync(sourceDir)
  .filter(name => name.endsWith('.swift'))
  .sort()
  .map(name => resolve(sourceDir, name));
// tccd checks the helper binary's own __TEXT,__info_plist section, not the .app's.
const infoPlist = resolve(root, 'native/macos-helper/Info.plist');
const target = resolve(root, process.argv.includes('--v2') ? 'v2/dist' : 'dist', 'native/wick-helper');
const force = process.env.WICK_FORCE_HELPER_BUILD === '1';
const current = existsSync(target) ? statSync(target) : null;
const plistStat = statSync(infoPlist);
const sourceMtime = Math.max(...sources.map(file => statSync(file).mtimeMs), plistStat.mtimeMs);
const executable = current !== null && (current.mode & 0o777) === 0o755;
const embeddedPlist = () => {
  if (!current) return '';
  try {
    return execFileSync('otool', ['-P', target], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
};
const privacyKeys = ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription', 'NSScreenCaptureUsageDescription'];
const embedded = embeddedPlist();

if (!force && current && executable && current.mtimeMs >= sourceMtime
  && privacyKeys.every(key => embedded.includes(key))) process.exit(0);

const swiftcBin = process.env.SWIFTC?.trim() || 'swiftc';
mkdirSync(dirname(target), { recursive: true });

const result = withSwiftModuleMap(moduleMapArgs => spawnSync(swiftcBin, [
  '-O',
  ...moduleMapArgs,
  '-framework', 'AppKit',
  '-framework', 'CoreGraphics',
  '-framework', 'AVFoundation',
  '-framework', 'Speech',
  '-framework', 'ScreenCaptureKit',
  '-framework', 'ApplicationServices',
  '-Xlinker', '-sectcreate',
  '-Xlinker', '__TEXT',
  '-Xlinker', '__info_plist',
  '-Xlinker', infoPlist,
  ...sources,
  '-o', target,
], { stdio: 'inherit' }));
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
chmodSync(target, 0o755);
console.log(`Built ${target}`);
