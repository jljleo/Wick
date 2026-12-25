import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      outDir: 'v2/dist/main',
      rollupOptions: { input: resolve('v2/main/index.ts'), output: { entryFileNames: 'index.mjs' } },
    },
  },
  preload: {
    build: {
      outDir: 'v2/dist/preload',
      rollupOptions: { input: { index: resolve('v2/preload/index.ts'), drag: resolve('v2/preload/drag.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    root: resolve('v2/renderer'),
    plugins: [react()],
    build: {
      outDir: resolve('v2/dist/renderer'),
      rollupOptions: { input: { index: resolve('v2/renderer/index.html'), drag: resolve('v2/renderer/drag.html') } },
    },
  },
});
