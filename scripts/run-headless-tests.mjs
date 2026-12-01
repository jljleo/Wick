import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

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
