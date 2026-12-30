// SPDX-License-Identifier: AGPL-3.0-only

import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { cognito, users, type UserName } from '../src/environment.ts';

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function tokensFor(name: UserName) {
  const { subject, email } = users[name];
  const now = Math.floor(Date.now() / 1000);
  const jwt = (claims: object) =>
    `${encode({ alg: 'none' })}.${encode({ iss: `${cognito.idp}/pool`, sub: subject, iat: now, exp: now + 900, ...claims })}.unsigned`;
  return {
    access_token: jwt({ token_use: 'access', client_id: cognito.clientId }),
    id_token: jwt({ token_use: 'id', aud: cognito.clientId, email }),
    refresh_token: `refresh-${randomUUID()}`,
    token_type: 'Bearer',
    expires_in: 900,
  };
}

/** Answers for Cognito inside the browser: discovery, a sign-in page with one link per user, tokens (PKCE checked), sign-out. */
async function pretendToBeCognito(context: BrowserContext): Promise<void> {
  const challenges = new Map<string, { user: UserName; challenge: string }>();
  const cors = { 'access-control-allow-origin': '*' };

  await context.route(`${cognito.idp}/pool/.well-known/openid-configuration`, (route) =>
    route.fulfill({
      headers: cors,
      json: {
        issuer: `${cognito.idp}/pool`,
        authorization_endpoint: `${cognito.domain}/oauth2/authorize`,
        token_endpoint: `${cognito.domain}/oauth2/token`,
        jwks_uri: `${cognito.idp}/pool/.well-known/jwks.json`,
      },
    }),
  );
  await context.route(`${cognito.domain}/oauth2/authorize?*`, (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(Object.fromEntries(query)).toMatchObject({ response_type: 'code', client_id: cognito.clientId, code_challenge_method: 'S256' });
    const links = (Object.keys(users) as UserName[]).map((user) => {
      const code = randomUUID();
      challenges.set(code, { user, challenge: query.get('code_challenge')! });
      const back = new URL(query.get('redirect_uri')!);
      back.search = new URLSearchParams({ code, state: query.get('state')! }).toString();
      return `<li><a href="${back.toString().replaceAll('&', '&amp;')}">${user}</a></li>`;
    });
    return route.fulfill({ contentType: 'text/html', body: `<h1>Pretend Cognito</h1><ul>${links.join('')}</ul>` });
  });
  await context.route(`${cognito.domain}/oauth2/token`, (route) => {
    const form = new URLSearchParams(route.request().postData() ?? '');
    const pending = challenges.get(form.get('code') ?? '');
    challenges.delete(form.get('code') ?? '');
    const verified = pending?.challenge === createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    return pending && verified
      ? route.fulfill({ headers: cors, json: tokensFor(pending.user) })
      : route.fulfill({ status: 400, headers: cors, json: { error: 'invalid_grant' } });
  });
  await context.route(`${cognito.domain}/logout?*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Pretend Cognito: signed out</h1>' }),
  );
}

/** Collects anything the page's Content Security Policy blocks (SEC-11c). */
async function watchPolicy(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction('reportPolicyViolation', (text: string) => void violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (globalThis as unknown as { reportPolicyViolation: (text: string) => void }).reportPolicyViolation;
      report(`${event.effectiveDirective} blocked ${event.blockedURI} on ${location.pathname}`);
    });
  });
  return violations;
}

interface Fixtures {
  /** What the policy blocked so far. Must be empty when the test ends. */
  policyViolations: string[];
  /** Opens a path in the app and signs in through the pretend Cognito, ending up on that path. */
  signIn: (user: UserName, path?: string) => Promise<void>;
  /** A name no other test uses: every test shares one API. */
  uniqueName: (label: string) => string;
}

export const test = base.extend<Fixtures>({
  policyViolations: [
    async ({ page }, use) => {
      const violations = await watchPolicy(page);
      await use(violations);
      expect(violations, 'blocked by the Content Security Policy').toEqual([]);
    },
    { auto: true },
  ],
  context: async ({ context }, use) => {
    await pretendToBeCognito(context);
    await use(context);
  },
  signIn: async ({ page }, use) => {
    await use(async (user, path = '') => {
      await page.goto(path);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByRole('link', { name: user }).click();
      await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    });
  },
  uniqueName: async ({ baseURL }, use) => {
    expect(baseURL).toBeDefined();
    await use((label) => `${label} ${randomUUID().slice(0, 8)}`);
  },
});

export { expect };
