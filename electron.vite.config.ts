import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

const development = process.env.NODE_ENV_ELECTRON_VITE === 'development';
const devCspNonce = development ? process.env.WICK_DEV_CSP_NONCE ?? randomUUID() : '';
if (development) process.env.WICK_DEV_CSP_NONCE = devCspNonce;

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'dist/electron',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          main: resolve('src/electron/main.ts'),
          'pi-control-worker': resolve('src/pi/pi-control-worker.ts'),
          'pi-session-worker': resolve('src/pi/pi-session-worker.ts'),
          'codex-relay': resolve('src/codex/codex-relay.ts'),
          'voice-worker': resolve('src/voice/voice-worker.ts'),
        },
        output: { entryFileNames: '[name].mjs' },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'dist/electron',
      emptyOutDir: false,
      rollupOptions: {
        input: resolve('src/electron/preload.ts'),
        output: { format: 'cjs', entryFileNames: 'preload.cjs' },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias: { '@': resolve('src/renderer') } },
    plugins: [react(), tailwindcss()],
    ...(development ? { html: { cspNonce: devCspNonce } } : {}),
    server: { fs: { allow: [resolve('.')] } },
    build: {
      outDir: resolve('dist/renderer'),
      emptyOutDir: true,
      rollupOptions: { input: resolve('src/renderer/index.html') },
    },
  },
});
