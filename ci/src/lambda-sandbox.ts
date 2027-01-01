// SPDX-License-Identifier: AGPL-3.0-only
// Runs a Lambda binary the way Lambda does, for the AOT smoke tests (smoke-api.ts, smoke-migrator.ts, smoke-importer.ts).
//
// With --lambda-image the binary runs inside Lambda's own OS image (needs Docker on arm64), which is what the build
// uses: a binary can run on the build machine and still not load on Lambda, whose system libraries are older.
// Without it, the binary runs directly on this machine. Either way, no AWS access is needed: one server on loopback
// stands in for the Lambda runtime API, which hands the binary its events, and for the AWS services it calls.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve as resolvePath } from 'node:path';

/** Lambda's provided.al2023 arm64 image, tag al2023.2026.12.10.13-arm64. Bump by hand, at least 14 days after release. */
export const lambdaImage =
  'public.ecr.aws/lambda/provided@sha256:fc6d87637f53e3b0b35a8344e2c225a8f3fa2b0e1d9122a03c4b37f6f4a95473';

export interface ServiceRequest {
  readonly method: string;
  readonly path: string;
  /** The AWS operation, for services that name it in the x-amz-target header. */
  readonly target: string | undefined;
  readonly body: string;
}

export interface ServiceAnswer {
  readonly status: number;
  /** Sent as JSON. */
  readonly body?: unknown;
  /** Sent as it is, instead of a body. */
  readonly text?: string;
  readonly headers?: Record<string, string>;
}

export interface LambdaRun {
  /** Command line: [--lambda-image] <path-to-binary>. */
  readonly args: readonly string[];
  /** The function's own settings, as its stack configures them. `{stand-in}` becomes the stand-in server's address. */
  readonly environment: Readonly<Record<string, string>>;
  /** Events to send, one at a time. Built once the stand-in's address is known. */
  readonly events: (baseUrl: string) => readonly unknown[];
  /** Answers the function's calls to AWS services and to URLs in its events. */
  readonly onServiceRequest: (request: ServiceRequest) => ServiceAnswer;
  /** Called with what the function returned for each event. */
  readonly onResult: (index: number, result: string) => void;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const answer = (response: ServerResponse, { status, body, text, headers }: ServiceAnswer) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(text ?? JSON.stringify(body));
};

const runtimeApi = '/2018-06-01/runtime';

/** Resolves once the function has handled every event; rejects if it can't start, reports an error or stops. */
export async function runInLambda(run: LambdaRun): Promise<void> {
  const inImage = run.args[0] === '--lambda-image';
  const binary = run.args[inImage ? 1 : 0];
  if (!binary) throw new Error('usage: [--lambda-image] <path-to-binary>');

  let finish: (error?: Error) => void = () => undefined;
  const finished = new Promise<void>((resolve, reject) => {
    finish = (error) => (error ? reject(error) : resolve());
  });
  let events: readonly unknown[] = [];
  let next = 0;

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = await readBody(request);
    const path = request.url ?? '';
    if (path === `${runtimeApi}/invocation/next`) {
      // After the last event, leave the request open, as Lambda does while a function is idle.
      if (next >= events.length) return;
      answer(response, {
        status: 200,
        body: events[next],
        headers: {
          'lambda-runtime-aws-request-id': String(next),
          'lambda-runtime-deadline-ms': String(Date.now() + 60_000),
          'lambda-runtime-invoked-function-arn': 'arn:aws:lambda:us-east-1:000000000000:function:smoke-test',
        },
      });
    } else if (path === `${runtimeApi}/invocation/${String(next)}/response`) {
      answer(response, { status: 202, body: { status: 'OK' } });
      run.onResult(next, body);
      next += 1;
      if (next === events.length) finish();
    } else if (path.startsWith(runtimeApi)) {
      answer(response, { status: 202, body: { status: 'OK' } });
      finish(new Error(`the function reported an error to Lambda: ${body}`));
    } else {
      const target = request.headers['x-amz-target'];
      answer(response, run.onServiceRequest({ method: request.method ?? '', path, target: typeof target === 'string' ? target : undefined, body }));
    }
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => finish(error instanceof Error ? error : new Error(String(error))));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  events = run.events(`http://${address}`);

  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(run.environment).map(([name, value]) => [name, value.replace('{stand-in}', `http://${address}`)])),
    AWS_LAMBDA_FUNCTION_NAME: 'smoke-test',
    AWS_LAMBDA_FUNCTION_VERSION: '$LATEST',
    AWS_LAMBDA_FUNCTION_MEMORY_SIZE: '512',
    AWS_LAMBDA_RUNTIME_API: address,
    AWS_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: 'smoke-test',
    AWS_SECRET_ACCESS_KEY: 'smoke-test',
    AWS_ENDPOINT_URL: `http://${address}`,
    AWS_EC2_METADATA_DISABLED: 'true',
  };
  const container = `smoke-test-${randomBytes(6).toString('hex')}`;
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
  child.on('exit', (code) => finish(new Error(`the function exited before handling every event (exit code ${String(code)})`)));
  // Allows for pulling the image; the binary itself starts in well under a second.
  const timer = setTimeout(() => finish(new Error('the function did not handle every event in time')), inImage ? 120_000 : 30_000);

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
