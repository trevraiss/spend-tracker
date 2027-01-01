// SPDX-License-Identifier: AGPL-3.0-only
// AOT smoke test of the API (solution design §9 CI step 6): runs the published binary as Lambda does and checks that
// loading, start-up, the origin check, routing, JSON serialisation and authentication all work.
//
//   node ci/src/smoke-api.ts [--lambda-image] <path-to-binary>     (see lambda-sandbox.ts)
//
// The API gets the same settings as in Lambda (infra/test/security/iam.test.ts keeps the two lists equal), with
// placeholder ARNs, and fetches the origin secret from a stand-in for Secrets Manager. No check here runs a query.

import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runInLambda } from './lambda-sandbox.ts';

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

const originSecretArn = 'arn:aws:secretsmanager:us-east-1:000000000000:secret:smoke-test-origin';

/** The API's own settings. The names must be exactly those the App stack gives the Lambda. */
export const lambdaEnvironment: Readonly<Record<string, string>> = {
  BaseCurrency: 'AUD',
  Database__Provider: 'DataApi',
  Database__ResourceArn: 'arn:aws:rds:us-east-1:000000000000:cluster:smoke-test',
  Database__SecretArn: 'arn:aws:secretsmanager:us-east-1:000000000000:secret:smoke-test',
  Database__Name: 'spend_tracker',
  Imports__Bucket: 'smoke-test',
  Imports__ImporterFunction: 'smoke-test',
  Imports__KeyArn: 'arn:aws:kms:us-east-1:000000000000:key/smoke-test',
  OriginVerify__SecretArn: originSecretArn,
};

/** An API Gateway HTTP API request (payload format 2.0), as Lambda delivers it. */
export function gatewayEvent(check: Check, secret: string): Record<string, unknown> {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: check.path,
    rawQueryString: '',
    headers: { host: 'smoke.test', ...(check.withOriginHeader ? { [originHeader]: secret } : {}) },
    requestContext: {
      accountId: '000000000000',
      apiId: 'smoke',
      domainName: 'smoke.test',
      http: { method: 'GET', path: check.path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'smoke-test' },
      requestId: 'smoke',
      routeKey: '$default',
      stage: '$default',
      timeEpoch: 0,
    },
    isBase64Encoded: false,
  };
}

/** True if the Lambda proxy response has the status and body the check expects. */
export function passes(check: Check, response: unknown): boolean {
  const { statusCode, body, isBase64Encoded } = response as { statusCode?: number; body?: string; isBase64Encoded?: boolean };
  if (statusCode !== check.expectStatus) return false;
  if (check.expectBody === undefined) return true;
  const text = isBase64Encoded === true ? Buffer.from(body ?? '', 'base64').toString('utf8') : (body ?? '');
  return text === JSON.stringify(check.expectBody);
}

async function main(args: readonly string[]): Promise<void> {
  const secret = randomBytes(32).toString('hex');
  const failures: string[] = [];
  await runInLambda({
    args,
    environment: lambdaEnvironment,
    events: () => checks.map((check) => gatewayEvent(check, secret)),
    onServiceRequest: ({ target, body }) =>
      target === 'secretsmanager.GetSecretValue' && (JSON.parse(body) as { SecretId?: unknown }).SecretId === originSecretArn
        ? { status: 200, body: { ARN: originSecretArn, SecretString: secret } }
        : { status: 400, body: { __type: 'ResourceNotFoundException' } },
    onResult: (index, result) => {
      const check = checks[index];
      if (check === undefined) return;
      const response = JSON.parse(result) as { statusCode?: number };
      const ok = passes(check, response);
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${check.name} (${check.path} -> ${String(response.statusCode)})`);
      if (!ok) failures.push(check.name);
    },
  });
  if (failures.length > 0) throw new Error(`smoke test failed: ${failures.join('; ')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv.slice(2));
}
