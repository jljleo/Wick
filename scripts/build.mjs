import { cp, mkdir, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import './install-oauth-page.mjs';

await rm('dist', { recursive: true, force: true });
await mkdir('dist/renderer', { recursive: true });
await mkdir('dist/electron', { recursive: true });
await Promise.all(['index.html', 'task-workspace.js', 'task-detail.js', 'model-settings.js', 'settings.js', 'provider-list.js', 'icons.js', 'lucide-LICENSE.txt', 'style.css', 'favicon.svg'].map(file => cp(`web/${file}`, `dist/renderer/${file}`)));
await build({
  entryPoints: ['src/electron/main.ts'],
  outfile: 'dist/electron/main.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['electron'],
  sourcemap: true,
});
await build({
  entryPoints: ['src/pi-worker.ts'],
  outfile: 'dist/electron/pi-worker.mjs',
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
});
await build({
  entryPoints: ['src/electron/preload.ts'],
  outfile: 'dist/electron/preload.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
});
console.log('Built GoalLead Electron app into dist/.');
