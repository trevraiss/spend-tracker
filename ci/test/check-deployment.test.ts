// SPDX-License-Identifier: AGPL-3.0-only
// The post-deploy check passes a healthy app, fails a broken one, and never prints addresses or bodies (G2).

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { addressesFrom, checkDeployment } from '../src/check-deployment.ts';

type Route = readonly [status: number, body: string, headers?: Record<string, string>];

const healthyApi: Record<string, Route> = { '/api/health': [403, ''], '/api/me': [401, '{"message":"Unauthorized"}'] };
const healthySite: Record<string, Route> = {
  '/api/health': [200, '{"status":"ok"}'],
  '/': [302, '', { location: '/react/' }],
  '/react/': [200, '<!doctype html>', { 'content-type': 'text/html', 'content-security-policy': "default-src 'self'", 'strict-transport-security': 'max-age=1' }],
  '/react/config.json': [200, '{"auth":{"clientId":"abc"}}'],
};
const countryBlock: Route = [403, '<H2>The Amazon CloudFront distribution is configured to block access from your country.</H2>'];

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function serve(routes: Record<string, Route>): Promise<string> {
  const server = createServer((request, response) => {
    const [status, body, headers] = routes[request.url ?? ''] ?? [404, 'private-body'];
    response.writeHead(status, headers);
    response.end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
}

async function run(api: Record<string, Route>, site: Record<string, Route>) {
  const lines: string[] = [];
  const failures = await checkDeployment(
    { api: await serve(api), site: await serve(site) },
    { attempts: 2, delayMs: 1, log: (line) => lines.push(line) },
  );
  return { failures, log: lines.join('\n') };
}

describe('check-deployment', () => {
  it('passes a healthy app', async () => {
    const { failures, log } = await run(healthyApi, healthySite);
    expect(failures).toEqual([]);
    expect(log.match(/^ok /gm)).toHaveLength(6);
  });

  it.each<[string, Record<string, Route>, Record<string, Route>, RegExp]>([
    ['the API cannot start', { ...healthyApi, '/api/health': [500, '{"message":"Internal Server Error"}'] }, healthySite, /API runs/],
    ['API Gateway refuses, so the API itself was never reached', { ...healthyApi, '/api/health': [403, '{"message":"Forbidden"}'] }, healthySite, /API runs/],
    ['the API accepts direct requests', { ...healthyApi, '/api/health': [200, '{"status":"ok"}'] }, healthySite, /API runs/],
    ['the API accepts anonymous callers', { ...healthyApi, '/api/me': [200, '{}'] }, healthySite, /anonymous/],
    ['CloudFront sends the wrong origin secret', healthyApi, { ...healthySite, '/api/health': [403, ''] }, /through CloudFront/],
    ['the app page is missing', healthyApi, { ...healthySite, '/react/': [404, ''] }, /default app loads/],
    ['the app page has no security headers', healthyApi, { ...healthySite, '/react/': [200, '', { 'content-type': 'text/html' }] }, /default app loads/],
    ['the sign-in settings are missing', healthyApi, { ...healthySite, '/react/config.json': [200, '<!doctype html>'] }, /sign-in settings/],
  ])('fails when %s', async (_name, api, site, expected) => {
    const { failures } = await run(api, site);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(expected);
  });

  it('reports a site it cannot see from this country as not checked, but still checks the API', async () => {
    const blocked = { '/api/health': countryBlock };
    const healthy = await run(healthyApi, blocked);
    expect(healthy.failures).toEqual([]);
    expect(healthy.log).toMatch(/::notice::.*not checked/);
    expect(healthy.log).toMatch(/^skip the API answers through CloudFront$/m);
    expect(healthy.log).not.toMatch(/^ok +the API answers through CloudFront$/m);
    expect((await run({ ...healthyApi, '/api/health': [500, ''] }, blocked)).failures).toHaveLength(1);
  });

  it('never prints an address or a response body, even when nothing answers', async () => {
    const lines: string[] = [];
    const gone = 'http://unreachable-host.invalid/';
    await checkDeployment({ api: gone, site: await serve({}) }, { attempts: 1, log: (line) => lines.push(line) });
    expect(lines.join('\n')).toMatch(/FAIL/);
    expect(lines.join('\n')).not.toMatch(/unreachable-host|127\.0\.0\.1|private-body/);
  });

  it('reads the addresses from the App stack only', () => {
    const app = { ApiUrl: 'https://api.example/', SiteUrl: 'https://site.example/' };
    expect(addressesFrom(JSON.stringify({ 'SpendTracker-dev-Data': { X: 'y' }, 'SpendTracker-dev-App': app }))).toEqual({ api: app.ApiUrl, site: app.SiteUrl });
    expect(() => addressesFrom(JSON.stringify({ 'SpendTracker-dev-App': { SiteUrl: 'https://site.example/' } }))).toThrow(/no ApiUrl/);
  });
});
