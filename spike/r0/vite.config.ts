import { resolve } from 'node:path';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vite';

const repoRoot = resolve(import.meta.dirname, '../..');
const harnessMaxFileBytes = 10 * 1024 * 1024;

export default defineConfig({
  root: import.meta.dirname,
  base: '/canvas/',
  publicDir: false,
  resolve: {
    alias: {
      typescript: resolve(import.meta.dirname, 'node_modules/typescript/lib/typescript.js'),
    },
  },
  server: {
    fs: { allow: [repoRoot] },
    port: 4178,
  },
  preview: {
    port: 4179,
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: true,
    assetsInlineLimit: 0,
  },
  plugins: [
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      strategies: 'generateSW',
      scope: '/canvas/',
      manifest: {
        name: 'canvas-r0-spike',
        short_name: 'r0',
        start_url: '/canvas/',
        scope: '/canvas/',
        display: 'standalone',
      },
      showMaximumFileSizeToCacheInBytesWarning: true,
      workbox: {
        skipWaiting: false,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,wasm,webmanifest}'],
        // Harness-only allowance so the TypeScript compiler worker can be precached.
        // Production Canvas keeps the 3 MiB cap. Postbuild asserts that only the
        // approved compiler asset may exceed 3 MiB, and that it stays <= 10 MiB.
        maximumFileSizeToCacheInBytes: harnessMaxFileBytes,
        navigateFallback: '/canvas/index.html',
      },
    }),
  ],
});
