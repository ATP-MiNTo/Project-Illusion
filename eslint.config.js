import js from '@eslint/js';
import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const FORBIDDEN_IN_PACKAGES = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'requestAnimationFrame',
  'fetch',
  'process',
  'Buffer',
  'performance',
];

export default defineConfig(
  {
    ignores: [
      'dist',
      'node_modules',
      'playwright-report',
      'test-results',
      '.start-cache',
      'src-tauri/target',
      'src-tauri/gen',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [...tseslint.configs.recommendedTypeChecked, ...tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/non-nullable-type-assertion-style': 'off',
    },
  },
  {
    // Packages are pure: no DOM, no Node, no Three.js, no storage, no clock.
    files: ['packages/*/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['three', 'three/*'], message: 'packages/* must not use Three.js.' },
            {
              group: ['node:*', 'fs', 'os', 'path', 'child_process'],
              message: 'packages/* must not use Node APIs.',
            },
            { group: ['vite', 'vite/*'], message: 'packages/* must not use the build tool.' },
            {
              group: ['**/apps/**', '**/services/**'],
              message: 'packages/* must not import app code.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...FORBIDDEN_IN_PACKAGES.map((name) => ({
          name,
          message: 'packages/* are pure: no DOM, Node, storage or clock. Pass time in.',
        })),
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Pass time in.' },
        { object: 'Math', property: 'random', message: 'packages/* are deterministic.' },
        { object: 'os', property: 'loadavg', message: 'Always zero on Windows.' },
      ],
    },
  },
  {
    // Only persistence/ touches storage.
    files: ['apps/web/src/**/*.ts'],
    ignores: ['apps/web/src/persistence/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'Only persistence/ touches storage.' },
        { name: 'sessionStorage', message: 'Only persistence/ touches storage.' },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'localStorage',
          message: 'Only persistence/ touches storage.',
        },
        {
          object: 'window',
          property: 'sessionStorage',
          message: 'Only persistence/ touches storage.',
        },
      ],
    },
  },
  {
    // Backgrounds read InputSource, never DOM events.
    files: ['apps/web/src/backgrounds/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='addEventListener']",
          message: 'Backgrounds read InputSource, never DOM events.',
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'document', message: 'Backgrounds read InputSource.' },
        { name: 'window', message: 'Backgrounds read InputSource.' },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: [
      'services/**/*.ts',
      'vite.config.ts',
      'vitest.config.ts',
      'playwright.config.ts',
      'e2e/**/*.ts',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.mjs', 'eslint.config.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
);
