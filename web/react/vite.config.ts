// SPDX-License-Identifier: AGPL-3.0-only
/// <reference types="vitest/config" />

import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const base = '/react/';

/**
 * Dev server only: serves /react/config.json from web/dev-config/config.json (gitignored).
 * Production builds never contain config.json; the deploy job writes it (solution design §3.1).
 */
function devRuntimeConfig(): Plugin {
  const file = fileURLToPath(new URL('../dev-config/config.json', import.meta.url));
  return {
    name: 'spend-tracker-dev-runtime-config',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(`${base}config.json`, (_req, res) => {
        readFile(file, 'utf8').then(
          (json) => {
            res.setHeader('content-type', 'application/json');
            res.setHeader('cache-control', 'no-store');
            res.end(json);
          },
          () => {
            res.statusCode = 404;
            res.end('Copy web/config.example.json to web/dev-config/config.json');
          },
        );
      });
    },
  };
}

export default defineConfig({
  base,
  plugins: [react(), devRuntimeConfig()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No data: URIs (CSP img-src/font-src 'self') and no source maps in deployable bundles.
    assetsInlineLimit: 0,
    sourcemap: false,
  },
  server: { port: 5173, strictPort: true },
  test: {
    environment: 'jsdom',
  },
});
