import { defineConfig } from 'vitest/config';
import react            from '@vitejs/plugin-react';
import path             from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    globals:     true,
    environment: 'happy-dom',
    include:     ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude:     ['node_modules', 'e2e', '.next'],
    setupFiles:  ['./src/app/app/__tests__/setup.ts'],
    // Coverage floor (C-41 Phase-0 gate), measured by `npm run test:coverage` in CI.
    coverage: {
      provider:   'v8',
      reporter:   ['text', 'json-summary'],
      thresholds: { lines: 60, functions: 60, statements: 60, branches: 50 },
      exclude:    ['**/*.test.*', '**/*.spec.*', 'src/lib/i18n/**', 'e2e/**'],
    },
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
});
