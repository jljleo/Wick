import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'v2/dist/main',
      rollupOptions: { input: resolve('v2/main/index.ts'), output: { entryFileNames: 'index.mjs' } },
    },
  },
  preload: {
    build: {
      outDir: 'v2/dist/preload',
      rollupOptions: { input: resolve('v2/preload/index.ts'), output: { format: 'cjs', entryFileNames: 'index.cjs' } },
    },
  },
  renderer: {
    root: resolve('v2/renderer'),
    plugins: [react()],
    build: {
      outDir: resolve('v2/dist/renderer'),
      rollupOptions: { input: resolve('v2/renderer/index.html') },
    },
  },
});
