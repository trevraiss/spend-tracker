// SPDX-License-Identifier: AGPL-3.0-only
// Dev server only. The Angular builder refuses asset paths outside web/angular, so this copies the shared
// web/dev-config/config.json (gitignored, real Cognito IDs) to web/angular/.dev-config/ (also gitignored)
// before `ng serve`. Production builds never contain config.json; the deploy job writes it (solution design §3.1).

import { copyFile, mkdir, rm } from 'node:fs/promises';

const source = new URL('../web/dev-config/config.json', import.meta.url);
const targetDir = new URL('../web/angular/.dev-config/', import.meta.url);

await rm(targetDir, { recursive: true, force: true });
await mkdir(targetDir, { recursive: true });
try {
  await copyFile(source, new URL('config.json', targetDir));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.warn('No web/dev-config/config.json: copy web/config.example.json there to run the dev server.');
}
