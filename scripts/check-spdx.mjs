// SPDX-License-Identifier: AGPL-3.0-only
// Fails if a web, infra, CI, script, workflow or deploy-template file doesn't start with the SPDX licence header (ADR-0015).
// C# files are checked by the compiler (IDE0073). Cross-platform: plain Node, no shell.

import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const roots = ['web', 'infra', 'ci', 'scripts', 'deploy', '.github', 'eslint.config.mjs'];
const extensions = new Set(['.ts', '.tsx', '.mts', '.mjs', '.js', '.css', '.html', '.yml', '.yaml', '.guard']);
const skipDirs = new Set(['node_modules', 'dist', '.angular', 'coverage', 'generated', 'cdk.out']);
const header = 'SPDX-License-Identifier: AGPL-3.0-only';

async function* walk(path) {
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOTDIR') {
      yield path;
      return;
    }
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) yield* walk(join(path, entry.name));
    } else {
      yield join(path, entry.name);
    }
  }
}

const missing = [];
for (const start of roots) {
  for await (const file of walk(join(root, start))) {
    if (!extensions.has(extname(file)) || file.endsWith('.generated.ts')) continue;
    const firstLine = (await readFile(file, 'utf8')).split('\n').find((line) => line.trim().length > 0) ?? '';
    if (!firstLine.includes(header)) missing.push(relative(root, file).replaceAll('\\', '/'));
  }
}

if (missing.length > 0) {
  console.error(`These files don't start with "${header}":\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
console.log('SPDX headers: OK');
