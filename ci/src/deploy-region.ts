// SPDX-License-Identifier: AGPL-3.0-only
// Reads the AWS region from the DEPLOY_CONFIG environment secret and writes it to $GITHUB_OUTPUT, so the deploy
// and bootstrap jobs can sign in to the right region before cdk validates the whole config.
//
//   DEPLOY_CONFIG=... node ci/src/deploy-region.ts
//
// Never echoes the config: a JSON parse error message quotes the input, so errors here are generic (G2).

import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const regionPattern = /^[a-z]{2}(?:-gov)?-[a-z]+-\d$/;

export function regionFrom(config: string | undefined): string {
  if (!config) throw new Error('DEPLOY_CONFIG is not set: add it as a secret of this GitHub environment');
  let parsed: unknown;
  try {
    parsed = JSON.parse(config);
  } catch {
    throw new Error('DEPLOY_CONFIG is not valid JSON');
  }
  const region = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>)['region'] : undefined;
  if (typeof region !== 'string' || !regionPattern.test(region)) throw new Error('DEPLOY_CONFIG has no valid "region"');
  return region;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = process.env['GITHUB_OUTPUT'];
  if (!output) throw new Error('GITHUB_OUTPUT must be set (GitHub Actions only)');
  const region = regionFrom(process.env['DEPLOY_CONFIG']);
  appendFileSync(output, `region=${region}\n`);
  console.log(`region: ${region}`);
}
