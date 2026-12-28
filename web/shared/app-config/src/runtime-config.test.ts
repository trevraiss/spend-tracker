// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { loadRuntimeConfig, parseRuntimeConfig, RuntimeConfigError } from './runtime-config';

const valid = {
  auth: {
    authority: 'https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_Example1',
    clientId: 'abc123def456',
    logoutUrl: 'https://example.auth.ap-southeast-2.amazoncognito.com/logout',
  },
  sessionTimeoutMinutes: 60,
};

const withAuth = (auth: Partial<typeof valid.auth> & Record<string, unknown>) => ({ ...valid, auth: { ...valid.auth, ...auth } });

describe('parseRuntimeConfig', () => {
  it('accepts a valid config', () => {
    expect(parseRuntimeConfig(valid)).toEqual(valid);
  });

  it.each([
    ['http authority', withAuth({ authority: 'http://cognito-idp.example.com/pool' })],
    // eslint-disable-next-line no-script-url -- deliberate attack input: must be rejected
    ['javascript: logout URL', withAuth({ logoutUrl: 'javascript:alert(1)' })],
    ['credentials in URL', withAuth({ authority: 'https://user:pass@example.com/pool' })],
    ['relative URL', withAuth({ logoutUrl: '/logout' })],
    ['client ID with symbols', withAuth({ clientId: 'abc"><script>' })],
    ['unknown auth key', withAuth({ redirectUri: 'https://evil.example' })],
    ['unknown root key', { ...valid, apiBaseUrl: 'https://evil.example' }],
    ['missing auth', { sessionTimeoutMinutes: 60 }],
    ['timeout too short', { ...valid, sessionTimeoutMinutes: 1 }],
    ['timeout not an integer', { ...valid, sessionTimeoutMinutes: 30.5 }],
    ['timeout as string', { ...valid, sessionTimeoutMinutes: '60' }],
    ['array', [valid]],
    ['null', null],
  ])('rejects %s', (_name, config) => {
    expect(() => parseRuntimeConfig(config)).toThrow(RuntimeConfigError);
  });
});

describe('loadRuntimeConfig', () => {
  it('fetches config.json relative to the app base without caching or credentials', async () => {
    let request: { url: string; init: RequestInit | undefined } | undefined;
    const fetchFn = (async (url: URL, init?: RequestInit) => {
      request = { url: url.toString(), init };
      return new Response(JSON.stringify(valid), { status: 200 });
    }) as typeof fetch;

    await loadRuntimeConfig('https://app.example/react/', fetchFn);

    expect(request?.url).toBe('https://app.example/react/config.json');
    expect(request?.init).toMatchObject({ cache: 'no-store', credentials: 'omit' });
  });

  it('fails on HTTP errors', async () => {
    const fetchFn = (async () => new Response('nope', { status: 404 })) as typeof fetch;
    await expect(loadRuntimeConfig('https://app.example/react/', fetchFn)).rejects.toThrow(RuntimeConfigError);
  });
});
