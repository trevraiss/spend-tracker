// SPDX-License-Identifier: AGPL-3.0-only
// Checks the live app straight after cdk deploy, which only proves that AWS accepted the resources (solution design
// §9 CI step 7). Fails the deploy job if the API doesn't start or refuses the wrong things.
//
//   node ci/src/check-deployment.ts <stack-outputs.json>
//
// 1. The API, called directly. The API itself must refuse this with an empty 403, because the request has no origin
//    secret (SEC-2b). That proves it started: API Gateway answers 500 when it can't, and its own 403s have a body.
// 2. The site through CloudFront. GitHub's runners are usually outside allowedCountries; then this part is reported
//    as not checked, and doesn't fail.
//
// The job log is public, so addresses and response bodies are never printed (G2).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Addresses {
  readonly api: string;
  readonly site: string;
}

/** Finds the App stack's addresses in the file written by `cdk deploy --outputs-file`. */
export function addressesFrom(outputs: string): Addresses {
  const stacks = Object.entries(JSON.parse(outputs) as Record<string, Record<string, string>>);
  const app = stacks.find(([name]) => name.endsWith('-App'))?.[1];
  const api = app?.['ApiUrl'];
  const site = app?.['SiteUrl'];
  if (!api || !site) throw new Error('the stack outputs have no ApiUrl or SiteUrl');
  return { api, site };
}

interface Reply {
  readonly status: number;
  readonly headers: Headers;
  readonly body: string;
}

/** The reply says nothing about the app, because CloudFront refused this runner's country. */
const notVisible = Symbol('not visible from this country');

/** Returns what's wrong, or undefined if the reply is as expected. Must not quote the reply. */
type Expectation = (reply: Reply) => string | typeof notVisible | undefined;

const status = (expected: number, also: Expectation = () => undefined): Expectation => (reply) =>
  reply.status === expected ? also(reply) : `expected ${String(expected)}, got ${String(reply.status)}`;

const isJson = (reply: Reply, test: (value: Record<string, unknown>) => boolean): boolean => {
  try {
    return test(JSON.parse(reply.body) as Record<string, unknown>);
  } catch {
    return false;
  }
};

const blockedByCountry = (reply: Reply): boolean => reply.status === 403 && /block access from your country/i.test(reply.body);

export interface Options {
  readonly attempts?: number;
  readonly delayMs?: number;
  readonly log?: (line: string) => void;
}

/** Runs every check and returns the names of those that failed. */
export async function checkDeployment({ api, site }: Addresses, options: Options = {}): Promise<string[]> {
  const { attempts = 6, delayMs = 10_000, log = console.log } = options;
  const failures: string[] = [];
  let blocked = false;

  const get = async (base: string, path: string): Promise<Reply> => {
    const response = await fetch(new URL(path, base), { redirect: 'manual', signal: AbortSignal.timeout(35_000) });
    return { status: response.status, headers: response.headers, body: await response.text() };
  };
  // A new version can take a moment to reach every server, so each check gets several attempts.
  const check = async (name: string, base: string, path: string, expected: Expectation): Promise<Reply | undefined> => {
    let problem = '';
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, delayMs));
      try {
        const reply = await get(base, path);
        const wrong = expected(reply);
        if (wrong === undefined) {
          log(`ok   ${name}`);
          return reply;
        }
        if (wrong === notVisible) {
          log(`skip ${name}`);
          blocked = true;
          return undefined;
        }
        problem = wrong;
      } catch (error) {
        // The message can contain the address.
        problem = `no answer (${error instanceof Error ? error.name : 'unknown error'})`;
      }
    }
    log(`FAIL ${name}: ${problem}`);
    failures.push(name);
    return undefined;
  };

  await check('the API runs and refuses requests that bypass CloudFront', api, '/api/health',
    status(403, (r) => (r.body === '' ? undefined : 'the 403 came from API Gateway, not from the API')));
  await check('the API refuses anonymous callers', api, '/api/me', status(401));

  await check('the API answers through CloudFront', site, '/api/health', (reply) =>
    blockedByCountry(reply)
      ? notVisible
      : status(200, (r) => (isJson(r, (v) => v['status'] === 'ok') ? undefined : 'unexpected body'))(reply));
  if (blocked) {
    log('::notice::The site was not checked through CloudFront: this runner is outside allowedCountries.');
    return failures;
  }

  const home = await check('the site redirects to the default app', site, '/', (r) =>
    [301, 302, 307, 308].includes(r.status) && /^\/[a-z]+\/$/.test(new URL(r.headers.get('location') ?? '', site).pathname)
      ? undefined
      : `expected a redirect, got ${String(r.status)}`);
  const app = home === undefined ? undefined : new URL(home.headers.get('location') ?? '', site).pathname;
  if (app !== undefined) {
    await check('the default app loads with its security headers', site, app, status(200, (r) =>
      r.headers.get('content-type')?.startsWith('text/html') !== true
        ? 'not HTML'
        : ['content-security-policy', 'strict-transport-security'].every((h) => r.headers.has(h)) ? undefined : 'a security header is missing'));
    await check('the default app has its sign-in settings', site, `${app}config.json`, status(200, (r) =>
      isJson(r, (v) => typeof (v['auth'] as Record<string, unknown> | undefined)?.['clientId'] === 'string') ? undefined : 'no client ID'));
  }
  return failures;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2];
  if (!file) throw new Error('usage: check-deployment.ts <stack-outputs.json>');
  const failures = await checkDeployment(addressesFrom(readFileSync(file, 'utf8')));
  if (failures.length > 0) {
    console.log(`::error::The deploy finished, but the live app failed ${String(failures.length)} check(s).`);
    process.exitCode = 1;
  }
}
