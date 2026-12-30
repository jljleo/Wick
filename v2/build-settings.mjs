import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { withSwiftModuleMap } from '../scripts/swift-module-map.mjs';

if (process.platform === 'darwin') {
  mkdirSync('v2/dist/icons', { recursive: true });
  for (const icon of ['Pearl.png', 'WickTemplate.png', 'WickTemplate@2x.png']) {
    copyFileSync('v2/icons/' + icon, 'v2/dist/icons/' + icon);
  }
  withSwiftModuleMap(args => execFileSync(process.env.SWIFTC || 'swiftc', [
    ...args, 'v2/native/settings.swift', '-o', 'v2/dist/native/settings-bounds',
  ], { stdio: 'inherit' }));
}
