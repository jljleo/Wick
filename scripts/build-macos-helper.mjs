import { chmodSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') process.exit(0);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'native/macos-helper/main.swift');
const target = resolve(root, 'dist/native/walla-helper');
const force = process.env.GOALLEAD_FORCE_HELPER_BUILD === '1';
const current = existsSync(target) ? statSync(target) : null;
const sourceStat = statSync(source);
const executable = current !== null && (current.mode & 0o777) === 0o755;

if (!force && current && executable && current.mtimeMs >= sourceStat.mtimeMs) process.exit(0);

mkdirSync(dirname(target), { recursive: true });
const result = spawnSync('swiftc', [
  '-O',
  '-framework', 'AppKit',
  '-framework', 'CoreGraphics',
  '-framework', 'AVFoundation',
  '-framework', 'Speech',
  source,
  '-o', target,
], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
chmodSync(target, 0o755);
console.log(`Built ${target}`);
