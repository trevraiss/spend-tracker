// SPDX-License-Identifier: AGPL-3.0-only
// AOT smoke test (solution design §9 CI step 2): starts the published API binary on loopback, outside Lambda, and
// checks that the origin check, routing, JSON serialisation and authentication all survived trimming.
//
//   node ci/src/smoke-api.ts <path-to-binary>
//
// No database or AWS access is needed. The API is configured for the Data API, as in Lambda, with placeholder ARNs:
// the SDK client is constructed (proving it survives trimming) but nothing called here runs a query.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export interface Check {
  readonly name: string;
  readonly path: string;
  readonly withOriginHeader: boolean;
  readonly expectStatus: number;
  readonly expectBody?: unknown;
}

export const originHeader = 'x-origin-verify';

export const checks: readonly Check[] = [
  { name: 'health answers through the origin check', path: '/api/health', withOriginHeader: true, expectStatus: 200, expectBody: { status: 'ok' } },
  { name: 'requests without the origin secret are refused', path: '/api/health', withOriginHeader: false, expectStatus: 403 },
  { name: 'authenticated routes refuse anonymous callers', path: '/api/me', withOriginHeader: true, expectStatus: 401 },
  // Deny by default (ADR-0011): the fallback policy demands authentication before routing reveals anything.
  { name: 'unknown routes are denied by default', path: '/api/does-not-exist', withOriginHeader: true, expectStatus: 401 },
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(binary: string | undefined): Promise<void> {
  if (!binary) throw new Error('usage: smoke-api.ts <path-to-binary>');
  const secret = randomBytes(32).toString('hex');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const base = `http://127.0.0.1:${String(port)}`;
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'],
    SYSTEMROOT: process.env['SYSTEMROOT'],
    ASPNETCORE_URLS: base,
    ASPNETCORE_ENVIRONMENT: 'Production',
    OriginVerify__Secret: secret,
    AWS_REGION: 'us-east-1',
    AWS_EC2_METADATA_DISABLED: 'true',
    Database__Provider: 'DataApi',
    Database__ResourceArn: 'arn:aws:rds:us-east-1:000000000000:cluster:smoke-test',
    Database__SecretArn: 'arn:aws:secretsmanager:us-east-1:000000000000:secret:smoke-test',
    Database__Name: 'spend_tracker',
  };
  const child = spawn(binary, [], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  let exited = false;
  child.on('exit', () => (exited = true));

  const request = (path: string, withOriginHeader: boolean) =>
    fetch(`${base}${path}`, { headers: withOriginHeader ? { [originHeader]: secret } : {} });

  try {
    const deadline = Date.now() + 30_000;
    for (;;) {
      if (exited) throw new Error('the API exited during start-up');
      try {
        if ((await request('/api/health', true)).ok) break;
      } catch {
        // Not listening yet.
      }
      if (Date.now() > deadline) throw new Error('the API did not answer /api/health within 30 seconds');
      await sleep(250);
    }

    const failures: string[] = [];
    for (const check of checks) {
      const response = await request(check.path, check.withOriginHeader);
      const ok =
        response.status === check.expectStatus &&
        (check.expectBody === undefined || JSON.stringify(await response.json()) === JSON.stringify(check.expectBody));
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${check.name} (${check.path} -> ${String(response.status)})`);
      if (!ok) failures.push(check.name);
    }
    if (failures.length > 0) throw new Error(`smoke test failed: ${failures.join('; ')}`);
  } finally {
    child.kill();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv[2]);
}
