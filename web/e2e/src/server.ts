// SPDX-License-Identifier: AGPL-3.0-only
// Plays CloudFront, the web bucket and API Gateway for the browser suite. The routing code and security headers are
// the deployed ones, imported from infra, so a change there that breaks an app fails here.

import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { apiCsp, appCsp, permissionsPolicy } from '../../../infra/src/web/headers.ts';
import { routerFunctionCode } from '../../../infra/src/web/router.ts';
import { apiPort, cognito, sessionTimeoutMinutes, sitePort } from './environment.ts';

const originSecret = process.env['E2E_ORIGIN_SECRET'];
if (!originSecret) throw new Error('E2E_ORIGIN_SECRET is required');

const apps = {
  react: fileURLToPath(new URL('../../react/dist/', import.meta.url)),
  angular: fileURLToPath(new URL('../../angular/dist/browser/', import.meta.url)),
};
type App = keyof typeof apps;

const runtimeConfig = JSON.stringify({
  auth: { authority: `${cognito.idp}/pool`, clientId: cognito.clientId, logoutUrl: `${cognito.domain}/logout` },
  sessionTimeoutMinutes,
});

/** Stands in for the imports bucket. No test uploads a file yet. */
const importsOrigin = 'https://imports.example.test';

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

type RouterResult = { uri: string } | { statusCode: number; headers: Record<string, { value: string }> };
const route = runInNewContext(`${routerFunctionCode(['react', 'angular'], 'react')}\nhandler`) as (event: { request: { uri: string } }) => RouterResult;

const securityHeaders = (csp: string) => ({
  'content-security-policy': csp,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': permissionsPolicy,
  'cross-origin-opener-policy': 'same-origin',
});

async function serveApp(path: string, response: ServerResponse): Promise<void> {
  const result = route({ request: { uri: path } });
  if ('statusCode' in result) {
    response.writeHead(result.statusCode, Object.fromEntries(Object.entries(result.headers).map(([name, { value }]) => [name, value])));
    response.end();
    return;
  }

  const [, app, ...rest] = result.uri.split('/') as [string, App, ...string[]];
  const file = rest.join('/');
  const headers = securityHeaders(appCsp(app, { cognitoIdp: cognito.idp, cognitoDomain: cognito.domain, imports: importsOrigin }));
  const inside = normalize(join(apps[app], file)).startsWith(normalize(apps[app]));
  const body = file === 'config.json' ? runtimeConfig : inside ? await readFile(join(apps[app], file)).catch(() => undefined) : undefined;
  response.writeHead(body === undefined ? 404 : 200, { ...headers, 'content-type': contentTypes[extname(file)] ?? 'application/octet-stream' });
  response.end(body);
}

/** The subject of a pretend Cognito access token. API Gateway would check the signature too; these tokens have none. */
function subjectOf(request: IncomingMessage): string | undefined {
  const payload = /^Bearer [^.]+\.([^.]+)\./.exec(request.headers.authorization ?? '')?.[1];
  if (!payload) return undefined;
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { sub?: string; token_use?: string };
  return claims.token_use === 'access' ? claims.sub : undefined;
}

async function forwardToApi(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const subject = subjectOf(request);
  const headers = { ...securityHeaders(apiCsp), 'content-type': 'application/json' };
  if (!subject) {
    response.writeHead(401, headers).end('{"message":"Unauthorized"}');
    return;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const answer = await fetch(`http://127.0.0.1:${String(apiPort)}${request.url ?? ''}`, {
    method: request.method ?? 'GET',
    // Only these: a caller's own x-test-authorizer-sub or x-origin-verify never gets through.
    headers: {
      'content-type': request.headers['content-type'] ?? 'application/json',
      'x-origin-verify': originSecret!,
      'x-test-authorizer-sub': subject,
    },
    ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
  response.writeHead(answer.status, { ...headers, 'content-type': answer.headers.get('content-type') ?? 'application/json' });
  response.end(Buffer.from(await answer.arrayBuffer()));
}

createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  (path.startsWith('/api/') ? forwardToApi(request, response) : serveApp(path, response)).catch((error: unknown) => {
    console.error(error);
    if (!response.headersSent) response.writeHead(502);
    response.end();
  });
}).listen(sitePort, 'localhost');
