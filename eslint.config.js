import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'reference/**',
      'target/**',
      'web/src/render/pkg/**',
      'test-results/**',
      'playwright-report/**',
      'proxy/.wrangler/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // No analytics or third-party calls: fetch goes through web/src/net.ts only.
      'no-restricted-globals': ['error', { name: 'XMLHttpRequest', message: 'Use web/src/net.ts.' }],
    },
  },
  { files: ['scripts/**', '*.config.*', 'e2e/**'], languageOptions: { globals: globals.node } },
  prettier,
);
