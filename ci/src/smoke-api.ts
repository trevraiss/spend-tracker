// SPDX-License-Identifier: AGPL-3.0-only
// AOT smoke test (solution design §9 CI step 6): runs the published API binary the way Lambda does and checks that
// loading, start-up, the origin check, routing, JSON serialisation and authentication all work.
//
//   node ci/src/smoke-api.ts --lambda-image <path-to-binary>   inside Lambda's own OS image (needs Docker on arm64)
//   node ci/src/smoke-api.ts <path-to-binary>                  directly on this machine
//
// The build uses --lambda-image: a binary can run on the build machine and still not load on Lambda, whose system
// libraries are older. No AWS access is needed. This script stands in for the two AWS services the API calls:
// the Lambda runtime API, which hands it requests, and Secrets Manager, which holds the origin secret. The API gets
// the same settings as in Lambda (infra/test/security/iam.test.ts keeps the two lists equal), with placeholder ARNs.
// Nothing called here runs a query.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Lambda's provided.al2023 arm64 image, tag al2023.2026.12.10.13-arm64. Bump by hand, at least 14 days after release. */
export const lambdaImage =
  'public.ecr.aws/lambda/provided@sha256:fc6d87637f53e3b0b35a8344e2c225a8f3fa2b0e1d9122a03c4b37f6f4a95473';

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
  Database__Provider: 'DataApi',
  Database__ResourceArn: 'arn:aws:rds:us-east-1:000000000000:cluster:smoke-test',
  Database__SecretArn: 'arn:aws:secretsmanager:us-east-1:000000000000:secret:smoke-test',
  Database__Name: 'spend_tracker',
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

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const json = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
};

const runtimeApi = '/2018-06-01/runtime';

async function main(args: readonly string[]): Promise<void> {
  const inImage = args[0] === '--lambda-image';
  const binary = args[inImage ? 1 : 0];
  if (!binary) throw new Error('usage: smoke-api.ts [--lambda-image] <path-to-binary>');
  const secret = randomBytes(32).toString('hex');

  let finish: (error?: Error) => void = () => undefined;
  const finished = new Promise<void>((resolve, reject) => {
    finish = (error) => (error ? reject(error) : resolve());
  });
  const failures: string[] = [];
  let next = 0;

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = await readBody(request);
    const url = request.url ?? '';
    if (request.headers['x-amz-target'] === 'secretsmanager.GetSecretValue') {
      const known = (JSON.parse(body) as { SecretId?: unknown }).SecretId === originSecretArn;
      json(response, known ? 200 : 400, known ? { ARN: originSecretArn, SecretString: secret } : { __type: 'ResourceNotFoundException' });
      return;
    }
    if (url === `${runtimeApi}/invocation/next`) {
      const check = checks[next];
      // After the last check, leave the request open, as Lambda does while a function is idle.
      if (check === undefined) return;
      json(response, 200, gatewayEvent(check, secret), {
        'lambda-runtime-aws-request-id': String(next),
        'lambda-runtime-deadline-ms': String(Date.now() + 15_000),
        'lambda-runtime-invoked-function-arn': 'arn:aws:lambda:us-east-1:000000000000:function:smoke-test',
      });
      return;
    }
    json(response, 202, { status: 'OK' });
    const check = checks[next];
    if (check !== undefined && url === `${runtimeApi}/invocation/${String(next)}/response`) {
      const answer = JSON.parse(body) as unknown;
      const ok = passes(check, answer);
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${check.name} (${check.path} -> ${String((answer as { statusCode?: number }).statusCode)})`);
      if (!ok) failures.push(check.name);
      next += 1;
      if (next === checks.length) finish(failures.length > 0 ? new Error(`smoke test failed: ${failures.join('; ')}`) : undefined);
    } else if (url.endsWith('/error')) {
      finish(new Error(`the API reported an error to Lambda: ${body}`));
    }
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => finish(error instanceof Error ? error : new Error(String(error))));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  const env: Record<string, string> = {
    ...lambdaEnvironment,
    AWS_LAMBDA_FUNCTION_NAME: 'smoke-test',
    AWS_LAMBDA_FUNCTION_VERSION: '$LATEST',
    AWS_LAMBDA_FUNCTION_MEMORY_SIZE: '512',
    AWS_LAMBDA_RUNTIME_API: address,
    AWS_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: 'smoke-test',
    AWS_SECRET_ACCESS_KEY: 'smoke-test',
    AWS_ENDPOINT_URL_SECRETS_MANAGER: `http://${address}`,
    AWS_EC2_METADATA_DISABLED: 'true',
  };
  const container = `smoke-api-${randomBytes(6).toString('hex')}`;
  const child = inImage
    ? spawn(
        'docker',
        [
          ...['run', '--rm', '--name', container, '--network', 'host', '--read-only', '--tmpfs', '/tmp'],
          ...['--volume', `${resolvePath(binary)}:/var/task/bootstrap:ro`, '--entrypoint', '/var/task/bootstrap'],
          ...Object.entries(env).flatMap(([name, value]) => ['--env', `${name}=${value}`]),
          lambdaImage,
        ],
        { stdio: ['ignore', 'inherit', 'inherit'] },
      )
    : spawn(binary, [], { env: { ...env, SYSTEMROOT: process.env['SYSTEMROOT'] }, stdio: ['ignore', 'inherit', 'inherit'] });
  child.on('error', finish);
  child.on('exit', (code) => finish(new Error(`the API exited before answering every check (exit code ${String(code)})`)));
  // Allows for pulling the image; the binary itself starts in well under a second.
  const timer = setTimeout(() => finish(new Error('the API did not answer every check in time')), inImage ? 120_000 : 30_000);

  try {
    await finished;
  } finally {
    clearTimeout(timer);
    child.kill();
    if (inImage) spawn('docker', ['rm', '--force', container], { stdio: 'ignore' }).on('error', () => undefined);
    server.close();
    server.closeAllConnections();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv.slice(2));
}
