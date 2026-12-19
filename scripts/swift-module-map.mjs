import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

// Apple CLT can ship two SwiftBridging definitions; hide only the legacy copy.
const legacyModuleMap = '/Library/Developer/CommandLineTools/usr/include/swift/module.modulemap';
const bridgingModuleMap = '/Library/Developer/CommandLineTools/usr/include/swift/bridging.modulemap';

export function withSwiftModuleMap(run) {
  if (!existsSync(legacyModuleMap) || !existsSync(bridgingModuleMap)) return run([]);
  const overlayDir = mkdtempSync(resolve(tmpdir(), 'wick-swift-modules-'));
  try {
    const emptyModuleMap = resolve(overlayDir, 'empty.modulemap');
    const overlay = resolve(overlayDir, 'overlay.json');
    writeFileSync(emptyModuleMap, '');
    writeFileSync(overlay, JSON.stringify({
      version: 0,
      'case-sensitive': false,
      roots: [{ type: 'file', name: legacyModuleMap, 'external-contents': emptyModuleMap }],
    }));
    return run(['-vfsoverlay', overlay, '-Xcc', '-ivfsoverlay', '-Xcc', overlay]);
  } finally {
    rmSync(overlayDir, { recursive: true, force: true });
  }
}
