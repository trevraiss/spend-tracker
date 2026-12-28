// SPDX-License-Identifier: AGPL-3.0-only

import type { User } from 'oidc-client-ts';
import { describe, expect, it, vi } from 'vitest';
import { AuthClient, type UserManagerPort } from './auth-client';
import { IdleTimer, type ActivitySource } from './idle-timer';
import { safeReturnPath } from './return-path';

describe('safeReturnPath', () => {
  it.each(['/', '/transactions', '/reports?month=2026-12#top'])('keeps in-app path %s', (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each([
    'https://evil.example/',
    '//evil.example',
    '/\\evil.example',
    '/\\/evil.example',
    // eslint-disable-next-line no-script-url -- deliberate attack input: must be rejected
    'javascript:alert(1)',
    'transactions',
    '/ok\u0000//evil',
    '/tab\there',
    '',
    undefined,
    42,
    `/${'a'.repeat(2048)}`,
  ])('rejects %j', (value) => {
    expect(safeReturnPath(value)).toBe('/');
  });
});

describe('IdleTimer', () => {
  const setup = (timeoutMs: number) => {
    let now = 0;
    let timer: { callback: () => void; at: number } | undefined;
    let notify: (() => void) | undefined;
    const clock = {
      now: () => now,
      setTimeout: (callback: () => void, ms: number) => (timer = { callback, at: now + ms }),
      clearTimeout: () => (timer = undefined),
    };
    const activity: ActivitySource = {
      subscribe(onActivity) {
        notify = onActivity;
        return () => (notify = undefined);
      },
    };
    const onIdle = vi.fn();
    const idle = new IdleTimer(timeoutMs, onIdle, activity, clock);
    const advance = (ms: number) => {
      now += ms;
      while (timer && timer.at <= now) {
        const due = timer;
        timer = undefined;
        due.callback();
      }
    };
    return { idle, onIdle, advance, act: () => notify?.() };
  };

  it('fires once after the timeout with no activity', () => {
    const { idle, onIdle, advance } = setup(1000);
    idle.start();
    advance(999);
    expect(onIdle).not.toHaveBeenCalled();
    advance(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
    advance(5000);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('activity postpones the timeout', () => {
    const { idle, onIdle, advance, act } = setup(1000);
    idle.start();
    advance(900);
    act();
    advance(900);
    expect(onIdle).not.toHaveBeenCalled();
    advance(100);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('stop cancels the timer and ignores later activity', () => {
    const { idle, onIdle, advance, act } = setup(1000);
    idle.start();
    idle.stop();
    act();
    advance(10_000);
    expect(onIdle).not.toHaveBeenCalled();
  });
});

describe('AuthClient', () => {
  const options = {
    authority: 'https://cognito-idp.ap-southeast-2.amazonaws.com/pool',
    clientId: 'client123',
    logoutUrl: 'https://example.auth.ap-southeast-2.amazoncognito.com/logout',
    redirectUri: 'https://app.example/react/auth/callback',
    postLogoutRedirectUri: 'https://app.example/react/signin',
    sessionTimeoutMinutes: 60,
  };

  const fakeManager = (user: Partial<User> | null) => {
    const manager = {
      signinRedirect: vi.fn(async () => undefined),
      signinRedirectCallback: vi.fn(async () => user as User),
      signoutRedirect: vi.fn(async () => undefined),
      getUser: vi.fn(async () => user as User | null),
      removeUser: vi.fn(async () => undefined),
      events: { addUserUnloaded: vi.fn(), addSilentRenewError: vi.fn() },
    };
    return manager as typeof manager & UserManagerPort;
  };
  const noActivity: ActivitySource = { subscribe: () => () => undefined };

  it('sends only a safe return path to the identity provider', async () => {
    const manager = fakeManager(null);
    const auth = new AuthClient(options, { userManager: manager, activity: noActivity });

    await auth.signIn('https://evil.example/');

    expect(manager.signinRedirect).toHaveBeenCalledWith({ state: { returnPath: '/' } });
  });

  it('re-validates the return path when sign-in completes', async () => {
    const manager = fakeManager({ profile: { sub: 'u1', email: 'a@example.test' } as User['profile'], state: { returnPath: '//evil.example' } });
    const auth = new AuthClient(options, { userManager: manager, activity: noActivity });

    await expect(auth.completeSignIn('https://app.example/react/auth/callback?code=x&state=y')).resolves.toBe('/');
    expect(auth.state).toEqual({ status: 'signed-in', user: { subject: 'u1', email: 'a@example.test' } });
  });

  it('returns no token when the user is expired or missing', async () => {
    const expired = new AuthClient(options, { userManager: fakeManager({ access_token: 't', expired: true }), activity: noActivity });
    const missing = new AuthClient(options, { userManager: fakeManager(null), activity: noActivity });
    const valid = new AuthClient(options, { userManager: fakeManager({ access_token: 't', expired: false }), activity: noActivity });

    await expect(expired.getAccessToken()).resolves.toBeUndefined();
    await expect(missing.getAccessToken()).resolves.toBeUndefined();
    await expect(valid.getAccessToken()).resolves.toBe('t');
  });

  it('clears local tokens before redirecting to Cognito logout', async () => {
    const manager = fakeManager({ profile: { sub: 'u1' } as User['profile'] });
    const auth = new AuthClient(options, { userManager: manager, activity: noActivity });
    const states: string[] = [];
    auth.subscribe((s) => states.push(s.status));

    await auth.completeSignIn('https://app.example/react/auth/callback?code=x');
    await auth.signOut();

    expect(manager.removeUser.mock.invocationCallOrder[0]).toBeLessThan(manager.signoutRedirect.mock.invocationCallOrder[0]!);
    expect(manager.signoutRedirect).toHaveBeenCalledWith({
      extraQueryParams: { client_id: 'client123', logout_uri: 'https://app.example/react/signin' },
    });
    expect(states).toEqual(['signed-in', 'signed-out']);
  });
});
