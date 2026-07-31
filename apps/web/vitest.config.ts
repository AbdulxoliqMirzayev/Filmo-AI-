import { defineConfig } from 'vitest/config';

/**
 * Vitest must not pick up the Playwright specs in `e2e/` — they import
 * `@playwright/test`, which has no Vitest-compatible runner and fails at
 * collection time.
 *
 * `pnpm test` runs unit tests; `pnpm test:e2e` runs Playwright.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['node_modules/**', '.next/**', 'e2e/**', 'playwright-report/**', 'test-results/**'],
    passWithNoTests: true,
    environment: 'node',
  },
});
