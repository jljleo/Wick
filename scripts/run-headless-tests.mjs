import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const REQUIRED_DIST_ENTRIES = [
  'dist/electron/main.mjs',
  'dist/electron/pi-control-worker.mjs',
  'dist/electron/pi-session-worker.mjs',
  'dist/electron/voice-worker.mjs',
];

async function latestSourceMtime(dir) {
  let maxMtime = 0;
  let newestFile = '';
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full === join(process.cwd(), 'src', 'renderer')) continue;
      const nested = await latestSourceMtime(full);
      if (nested.mtime > maxMtime) { maxMtime = nested.mtime; newestFile = nested.file; }
    } else if (entry.isFile()) {
      const mtime = (await stat(full)).mtimeMs;
      if (mtime > maxMtime) { maxMtime = mtime; newestFile = full; }
    }
  }
  return { mtime: maxMtime, file: newestFile };
}

async function ensureFreshElectronBuild() {
  let oldestDistMtime = Infinity;
  let oldestDistFile = '';
  for (const rel of REQUIRED_DIST_ENTRIES) {
    try {
      const mtime = (await stat(join(process.cwd(), rel))).mtimeMs;
      if (mtime < oldestDistMtime) { oldestDistMtime = mtime; oldestDistFile = rel; }
    } catch {
      console.error(`Missing built artifact "${rel}". Run "npm run build" before "npm run test:headless".`);
      process.exit(1);
    }
  }
  const latestSrc = await latestSourceMtime(join(process.cwd(), 'src'));
  if (oldestDistMtime + 1000 < latestSrc.mtime) {
    console.error(`Built artifact "${oldestDistFile}" is older than "${latestSrc.file}". Run "npm run build" before "npm run test:headless".`);
    process.exit(1);
  }
  if (process.platform === 'darwin') {
    const helperPath = join(process.cwd(), 'dist/native/walla-helper');
    const helperSourcePath = join(process.cwd(), 'native/macos-helper/main.swift');
    const helperPlistPath = join(process.cwd(), 'native/macos-helper/Info.plist');
    try {
      const [helperStat, sourceStat, plistStat] = await Promise.all([
        stat(helperPath),
        stat(helperSourcePath),
        stat(helperPlistPath),
      ]);
      const newestSourceMtime = Math.max(sourceStat.mtimeMs, plistStat.mtimeMs);
      if (helperStat.mtimeMs + 1000 < newestSourceMtime) {
        console.error('Built helper "dist/native/walla-helper" is older than "native/macos-helper/main.swift" or "native/macos-helper/Info.plist". Run "npm run build" before "npm run test:headless".');
        process.exit(1);
      }
    } catch {
      console.error('Missing built helper "dist/native/walla-helper". Run "npm run build" before "npm run test:headless".');
      process.exit(1);
    }
  }
}

await ensureFreshElectronBuild();

const BROWSER_OR_ELECTRON_TESTS = new Set([
  'browser-driver.test.ts',
  'browser-peer.test.ts',
  'cdp-relay.test.ts',
  'companion-window.test.ts',
]);

const entries = await readdir(join(process.cwd(), 'test'), { withFileTypes: true });
const testFiles = entries
  .filter(entry => entry.isFile() && /\.test\.(?:ts|js)$/.test(entry.name) && !BROWSER_OR_ELECTRON_TESTS.has(entry.name))
  .map(entry => `test/${entry.name}`)
  .sort();

if (!testFiles.length) {
  console.error('No headless Node test files found under test/.');
  process.exit(1);
}

console.log(`Running ${testFiles.length} headless Node test files...`);
const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...testFiles], {
  stdio: 'inherit',
});
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
