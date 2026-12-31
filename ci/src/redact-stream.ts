// SPDX-License-Identifier: AGPL-3.0-only
// Copies stdin to stdout with anything the leak scanner would flag replaced by ***, line by line (SEC-18, G2).
// The deploy job pipes cdk's output through it: cdk prints stack outputs (such as the CloudFront host) and
// ARNs to the job log, which is public.
//
//   npx cdk deploy ... 2>&1 | node ci/src/redact-stream.ts

import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { rules } from './leak-scan.ts';

/** A stack output, as cdk prints it. Even an ID on its own can be enough to work out an address. */
const stackOutput = /^(SpendTracker-[\w-]+\.\w+ = ).+$/;

export function redactLine(line: string): string {
  let out = line.replace(stackOutput, '$1***');
  for (const { pattern, allow } of rules) {
    out = out.replace(new RegExp(pattern.source, pattern.flags), (match) => (allow?.(match) ? match : '***'));
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    process.stdout.write(`${redactLine(line)}\n`);
  }
}
