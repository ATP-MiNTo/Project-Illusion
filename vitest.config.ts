import { defineConfig } from 'vitest/config';

// Unit tests sit next to the code as `*.test.ts`. The web build never imports them, and `tsc`
// and eslint still cover them through `tsconfig.json`.
export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**'],
      exclude: ['**/*.test.ts'],
      reporter: ['text-summary', 'text'],
      // 90% of lines, for packages/* as a whole and for each package on its own.
      thresholds: {
        lines: 90,
        'packages/colour/src/**': { lines: 90 },
        'packages/geometry/src/**': { lines: 90 },
        'packages/pace/src/**': { lines: 90 },
        'packages/quality/src/**': { lines: 90 },
        'packages/schema/src/**': { lines: 90 },
      },
    },
  },
});
