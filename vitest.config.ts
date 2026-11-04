import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/ui/setup.ts'],
    include: ['test/ui/**/*.test.tsx'],
    restoreMocks: true,
    clearMocks: true,
  },
});
