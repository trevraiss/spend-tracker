// SPDX-License-Identifier: AGPL-3.0-only

import { buildInfo } from '@spend-tracker/app-config';
import type { AuthState } from '@spend-tracker/auth';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, routes } from './App';
import type { AppServices } from './services';

afterEach(cleanup);

const renderAt = (path: string, state: AuthState) => {
  const services = {
    auth: { state, subscribe: () => () => undefined, signIn: vi.fn(async () => undefined), signOut: vi.fn() },
    api: { GET: vi.fn(async () => ({ data: { id: 1, email: 'member@example.test', displayName: null, role: 'member' } })) },
    queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  } as unknown as AppServices;
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AppProviders services={services}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { router, services };
};

describe('React shell', () => {
  it('sends signed-out users to sign-in and remembers where they were going', async () => {
    const { router } = renderAt('/?tab=1', { status: 'signed-out' });

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeDefined();
    expect(router.state.location.pathname).toBe('/signin');
    expect(router.state.location.state).toEqual({ returnPath: '/?tab=1' });
  });

  it('shows the AGPL source link on the sign-in page', async () => {
    renderAt('/signin', { status: 'signed-out' });

    const link = await screen.findByRole('link', { name: 'Source code' });
    expect(link.getAttribute('href')).toBe(buildInfo.sourceUrl);
  });

  it('shows the signed-in user from /api/me', async () => {
    renderAt('/', { status: 'signed-in', user: { subject: 's', email: 'member@example.test' } });

    expect(await screen.findByText('member@example.test')).toBeDefined();
  });
});
