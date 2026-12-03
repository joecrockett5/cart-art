import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

// GitHub Pages serves the site under /<repo>/ unless a custom domain is set; BASE_PATH overrides.
const base = process.env.BASE_PATH ?? './';

export default defineConfig({
  root: 'web',
  base,
  publicDir: 'public',
  plugins: [preact()],
  worker: { format: 'es' },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    root: import.meta.dirname,
    include: ['web/src/**/*.test.ts', 'web/src/**/*.test.tsx', 'proxy/**/*.test.ts'],
    environment: 'jsdom',
    setupFiles: ['web/src/test/setup.ts'],
    passWithNoTests: true,
  },
});
