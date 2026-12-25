import { execFileSync } from 'node:child_process';
import { withSwiftModuleMap } from '../scripts/swift-module-map.mjs';

if (process.platform === 'darwin') {
  withSwiftModuleMap(args => execFileSync(process.env.SWIFTC || 'swiftc', [
    ...args, 'v2/native/settings.swift', '-o', 'v2/dist/native/settings-bounds',
  ], { stdio: 'inherit' }));
}
