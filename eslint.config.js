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
      'no-restricted-globals': [
        'error',
        { name: 'XMLHttpRequest', message: 'Use web/src/net.ts.' },
        { name: 'fetch', message: 'Network requests go through web/src/net.ts only (brief §5.4).' },
        { name: 'WebSocket', message: 'No network except the art host, through web/src/net.ts.' },
        { name: 'EventSource', message: 'No network except the art host, through web/src/net.ts.' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'globalThis', property: 'fetch', message: 'Use web/src/net.ts.' },
        { object: 'window', property: 'fetch', message: 'Use web/src/net.ts.' },
        { object: 'self', property: 'fetch', message: 'Use web/src/net.ts.' },
        { object: 'navigator', property: 'sendBeacon', message: 'No tracking or beacons.' },
      ],
    },
  },
  {
    // The one module that talks to the art host, the proxy (a server), and tests that mock fetch.
    files: ['web/src/net.ts', 'proxy/**', '**/*.test.ts', '**/*.test.tsx', '**/*.testing.ts', 'e2e/**'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off' },
  },
  { files: ['scripts/**', '*.config.*', 'e2e/**'], languageOptions: { globals: globals.node } },
  prettier,
);
