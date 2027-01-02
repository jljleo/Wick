import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import { voicePrivacy, verifyHelperPrivacy } from './scripts/prepare-voice.mjs';
import { withSwiftModuleMap } from '../scripts/swift-module-map.mjs';

function buildDesktopHelper(args) {
  const target = 'v2/dist/native/wick-helper';
  const plist = 'v2/dist/native/helper.plist';
  const sources = readdirSync('native/macos-helper').filter(file => file.endsWith('.swift')).sort()
    .map(file => 'native/macos-helper/' + file);
  const inspect = () => verifyHelperPrivacy(execFileSync('otool', ['-P', target], { encoding: 'utf8' }));
  if (process.env.WICK_FORCE_HELPER_BUILD !== '1' && existsSync(target)) {
    const current = statSync(target);
    if ((current.mode & 0o100) && sources.every(file => statSync(file).mtimeMs <= current.mtimeMs)) {
      try { inspect(); return; } catch {}
    }
  }
  // macOS checks the helper's own embedded privacy declarations.
  execFileSync('plutil', ['-convert', 'xml1', '-o', plist, '-'], { input: JSON.stringify({
    CFBundleIdentifier: 'com.wick.app.helper', CFBundleName: 'Wick Helper',
    CFBundleVersion: '1', CFBundleShortVersionString: '1.0', ...voicePrivacy,
  }) });
  execFileSync(process.env.SWIFTC || 'swiftc', ['-O', ...args,
    '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist,
    ...sources, '-o', target,
  ], { stdio: 'inherit' });
  inspect();
}

if (process.platform === 'darwin') {
  mkdirSync('v2/dist/native', { recursive: true });
  mkdirSync('v2/dist/icons', { recursive: true });
  for (const icon of ['Pearl.png', 'WickTemplate.png', 'WickTemplate@2x.png']) {
    copyFileSync('v2/icons/' + icon, 'v2/dist/icons/' + icon);
  }
  withSwiftModuleMap(args => {
    buildDesktopHelper(args);
    for (const [name, executable] of [['settings', 'settings-bounds'], ['voice', 'wick-voice']]) {
      execFileSync(process.env.SWIFTC || 'swiftc', [
        ...args, 'v2/native/' + name + '.swift', '-o', 'v2/dist/native/' + executable,
      ], { stdio: 'inherit' });
    }
  });
}
