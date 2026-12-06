import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': resolve('src/renderer') } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/ui/setup.ts'],
    include: ['test/ui/**/*.test.tsx'],
    restoreMocks: true,
    clearMocks: true,
  },
});
