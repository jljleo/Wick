import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

execFileSync(process.execPath, ['v2/scripts/check-pi-sdk.mjs'], { stdio: 'inherit' });

export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      outDir: 'v2/dist/main',
      rollupOptions: {
        input: {
          index: resolve('v2/main/index.ts'), sdk: resolve('v2/pi/sdk.ts'),
          models: resolve('v2/main/models.ts'), 'model-host': resolve('v2/main/model-host.ts'),
          home: resolve('v2/pi/home.ts'), 'home-process': resolve('v2/main/home-process.ts'),
          'model-service': resolve('v2/main/model-service.ts'),
          'voice-engine': resolve('v2/main/voice-engine.ts'), 'voice-worker': resolve('v2/native/voice-worker.ts'),
        },
        external: [/^@earendil-works\/pi-/],
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
      },
    },
  },
  preload: {
    build: {
      isolatedEntries: true,
      externalizeDeps: false,
      outDir: 'v2/dist/preload',
      rollupOptions: {
        input: { index: resolve('v2/preload/index.ts'), drag: resolve('v2/preload/drag.ts'), settings: resolve('v2/preload/settings.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve('v2/renderer'),
    plugins: [react()],
    build: {
      outDir: resolve('v2/dist/renderer'),
      rollupOptions: {
        input: { index: resolve('v2/renderer/index.html'), drag: resolve('v2/renderer/drag.html'), settings: resolve('v2/renderer/settings.html') },
      },
    },
  },
});
