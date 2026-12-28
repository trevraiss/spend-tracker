// SPDX-License-Identifier: AGPL-3.0-only

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ApiClient } from '@spend-tracker/api-client';
import { buildInfo } from '@spend-tracker/app-config';
import type { AuthClient, AuthState } from '@spend-tracker/auth';
import { routes } from './app.routes';
import { AppRuntime } from './core/app-runtime';
import { Footer } from './components/footer';

const setup = async (state: AuthState) => {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter(routes)] });
  const auth = { state, subscribe: () => () => undefined, signIn: vi.fn(async () => undefined), signOut: vi.fn() };
  const api = { GET: vi.fn(async () => ({ data: { id: 1, email: 'member@example.test', displayName: null, role: 'member' } })) };
  TestBed.inject(AppRuntime).useForTesting(auth as unknown as AuthClient, api as unknown as ApiClient);
  return { harness: await RouterTestingHarness.create(), router: TestBed.inject(Router) };
};

describe('Angular shell', () => {
  it('sends signed-out users to sign-in and remembers where they were going', async () => {
    const { harness, router } = await setup({ status: 'signed-out' });

    await harness.navigateByUrl('/?tab=1');

    expect(router.url).toBe('/signin?returnPath=%2F%3Ftab%3D1');
    expect(harness.routeNativeElement?.textContent).toContain('Sign in');
  });

  it('shows the signed-in user from /api/me', async () => {
    const { harness } = await setup({ status: 'signed-in', user: { subject: 's', email: 'member@example.test' } });

    await harness.navigateByUrl('/');
    await vi.waitFor(() => expect(harness.routeNativeElement?.textContent).toContain('member@example.test'));
  });

  it('shows the AGPL source link', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(Footer);
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector('a');
    expect(link?.textContent).toBe('Source code');
    expect(link?.getAttribute('href')).toBe(buildInfo.sourceUrl);
  });
});
