import { chmodSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') process.exit(0);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'native/macos-helper/main.swift');
// tccd checks the helper binary's own __TEXT,__info_plist section, not the .app's.
const infoPlist = resolve(root, 'native/macos-helper/Info.plist');
const target = resolve(root, 'dist/native/walla-helper');
const force = process.env.GOALLEAD_FORCE_HELPER_BUILD === '1';
const current = existsSync(target) ? statSync(target) : null;
const sourceStat = statSync(source);
const plistStat = statSync(infoPlist);
const sourceMtime = Math.max(sourceStat.mtimeMs, plistStat.mtimeMs);
const executable = current !== null && (current.mode & 0o777) === 0o755;
const embeddedPlist = () => {
  if (!current) return '';
  try {
    return execFileSync('otool', ['-P', target], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
};
const privacyKeys = ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription'];
const embedded = embeddedPlist();

if (!force && current && executable && current.mtimeMs >= sourceMtime
  && privacyKeys.every(key => embedded.includes(key))) process.exit(0);

const swiftcBin = process.env.SWIFTC?.trim() || 'swiftc';
mkdirSync(dirname(target), { recursive: true });
const result = spawnSync(swiftcBin, [
  '-O',
  '-framework', 'AppKit',
  '-framework', 'CoreGraphics',
  '-framework', 'AVFoundation',
  '-framework', 'Speech',
  '-Xlinker', '-sectcreate',
  '-Xlinker', '__TEXT',
  '-Xlinker', '__info_plist',
  '-Xlinker', infoPlist,
  source,
  '-o', target,
], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
chmodSync(target, 0o755);
console.log(`Built ${target}`);
