// SPDX-License-Identifier: AGPL-3.0-only
// Installs a CI-only native tool from ci/tools.json: downloads the pinned release, refuses it unless its SHA-256
// matches, extracts only the named binary, and puts it on the job's PATH (solution design §9.2).
//
//   node ci/src/install-tool.ts actionlint
//
// Runs on the Linux CI runners only. Needs RUNNER_TEMP and GITHUB_PATH, which GitHub Actions sets.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Tool {
  version: string;
  url: string;
  sha256: string;
  binary: string;
}

export const manifestUrl = new URL('../tools.json', import.meta.url);

export function loadTools(): Record<string, Tool> {
  return (JSON.parse(readFileSync(manifestUrl, 'utf8')) as { tools: Record<string, Tool> }).tools;
}

/** Throws unless the bytes hash to the pinned digest. */
export function verify(bytes: Uint8Array, expected: string): void {
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) throw new Error(`SHA-256 mismatch: expected ${expected}, got ${actual}`);
}

async function main(name: string | undefined): Promise<void> {
  const tools = loadTools();
  const tool = name ? tools[name] : undefined;
  if (!name || !tool) throw new Error(`usage: install-tool.ts <${Object.keys(tools).join('|')}>`);
  const runnerTemp = process.env['RUNNER_TEMP'];
  const githubPath = process.env['GITHUB_PATH'];
  if (!runnerTemp || !githubPath) throw new Error('RUNNER_TEMP and GITHUB_PATH must be set (GitHub Actions only)');
  if (!tool.url.startsWith('https://github.com/')) throw new Error(`refusing non-GitHub download: ${tool.url}`);

  const response = await fetch(tool.url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`download failed: HTTP ${String(response.status)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  verify(bytes, tool.sha256);

  const work = join(runnerTemp, 'ci-tools', name);
  const bin = join(runnerTemp, 'ci-tools', 'bin');
  mkdirSync(work, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const archive = join(work, 'archive.tar.gz');
  writeFileSync(archive, bytes);
  // Extract only the binary, then copy it into bin under the tool's name.
  execFileSync('tar', ['-xzf', archive, '-C', work, tool.binary], { stdio: 'inherit' });
  const target = join(bin, name);
  writeFileSync(target, readFileSync(join(work, tool.binary)));
  chmodSync(target, 0o755);
  appendFileSync(githubPath, `${bin}\n`);
  console.log(`Installed ${name} ${tool.version} (sha256 ${tool.sha256.slice(0, 12)}...)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv[2]);
}
