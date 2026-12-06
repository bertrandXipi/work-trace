import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@work-trace/shared': fileURLToPath(new URL('./shared/src/index.ts', import.meta.url)),
      '@work-trace/host/lib': fileURLToPath(new URL('./host/src/lib.ts', import.meta.url)),
    },
  },
  test: {
    include: ['shared/test/**/*.test.ts', 'host/test/**/*.test.ts', 'extension/test/**/*.test.ts', 'worker/test/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
    // Tests Git et DOM lourds : marge sous charge (exécution parallèle).
    testTimeout: 30_000,
    hookTimeout: 60_000,
    reporters: ['default'],
  },
});
