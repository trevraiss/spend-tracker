// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/angular/src/app/transactions.spec.ts: both apps must behave the same.

import { QueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, routes } from './App';
import type { AppServices } from './services';

afterEach(cleanup);

const everyday = {
  id: 1, name: 'Everyday', institution: null, type: 'transaction', currency: 'AUD',
  openingBalance: null, openingBalanceDate: null, archived: false,
};
const old = { ...everyday, id: 2, name: 'Old card', currency: 'EUR', archived: true };
const salary = { id: 12, accountId: 1, date: '2026-01-31', description: 'SALARY', amount: 2000, currency: 'AUD', baseAmount: 2000 };
const cafe = { id: 11, accountId: 2, date: '2026-01-30', description: 'CAFE', amount: -4.5, currency: 'EUR', baseAmount: -7.4 };
const book = { id: 10, accountId: 1, date: '2026-01-29', description: 'BOOK', amount: -12, currency: 'AUD', baseAmount: -12 };

type Query = { accountId?: number; afterId?: number };
const answer = ({ accountId, afterId }: Query) => {
  if (accountId === 2) return { transactions: [cafe], more: false, baseCurrency: 'AUD' };
  return afterId === undefined ? { transactions: [salary, cafe], more: true, baseCurrency: 'AUD' } : { transactions: [book], more: false, baseCurrency: 'AUD' };
};

const renderAt = (path: string, list: (query: Query) => unknown = answer) => {
  const state = { status: 'signed-in', user: { subject: 's', email: 'a@example.test' } };
  const asked: Query[] = [];
  const api = {
    GET: vi.fn(async (url: string, options?: { params: { query: Query } }) => {
      if (url === '/api/me') return { data: { id: 1, email: 'a@example.test', displayName: null, role: 'member' } };
      if (url === '/api/accounts') return { data: [everyday, old] };
      asked.push(options!.params.query);
      return { data: list(options!.params.query) };
    }),
  };
  const services = {
    auth: { state, subscribe: () => () => undefined, signOut: vi.fn() },
    api,
    queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  } as unknown as AppServices;
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AppProviders services={services}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { asked, router };
};

describe('transactions', () => {
  it('lists every account, and loads more from where the page ended', async () => {
    const { asked } = renderAt('/transactions');

    const row = await screen.findByRole('row', { name: /CAFE/ });
    for (const expected of ['30 Jan 2026', 'Old card', '-€4.50', '≈ -$7.40 AUD']) expect(row.textContent).toContain(expected);
    expect(screen.getByRole('row', { name: /SALARY/ }).textContent).not.toContain('≈');
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));

    await screen.findByRole('row', { name: /BOOK/ });
    expect(screen.getByRole('row', { name: /SALARY/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(asked).toEqual([{}, { afterDate: '2026-01-30', afterId: 11 }]);
  });

  it('shows one account, and keeps the choice in the address', async () => {
    const { asked, router } = renderAt('/transactions');
    await screen.findByText('SALARY');

    fireEvent.change(screen.getByLabelText('Account'), { target: { value: '2' } });

    await waitFor(() => expect(screen.queryByText('SALARY')).toBeNull());
    await screen.findByText('CAFE');
    expect(router.state.location.search).toBe('?account=2');
    expect(asked.at(-1)).toEqual({ accountId: 2 });
    expect(screen.getByRole('row', { name: /CAFE/ }).textContent).not.toContain('Old card');
  });

  it('starts with the account in the address, or all of them if it has no such account', async () => {
    const first = renderAt('/transactions?account=2');
    await screen.findByText('CAFE');
    expect(first.asked).toEqual([{ accountId: 2 }]);
    expect(screen.getByLabelText<HTMLSelectElement>('Account').value).toBe('2');
    cleanup();

    const second = renderAt('/transactions?account=99');
    await screen.findByText('SALARY');
    expect(second.asked).toEqual([{}]);
    expect(screen.getByLabelText<HTMLSelectElement>('Account').value).toBe('');
  });

  it('says when there are none', async () => {
    renderAt('/transactions?account=1', () => ({ transactions: [], more: false, baseCurrency: 'AUD' }));

    expect(await screen.findByText('This account has no transactions yet.')).toBeDefined();
  });

  it('can try again after a failure, and keeps the rows it has', async () => {
    let fail = true;
    renderAt('/transactions', (query) => (fail ? undefined : answer(query)));
    expect((await screen.findByRole('alert')).textContent).toContain("We couldn't load the transactions");

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('SALARY');
    expect(screen.queryByRole('alert')).toBeNull();

    fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await screen.findByRole('alert');
    expect(screen.getByText('SALARY')).toBeDefined();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await screen.findByText('BOOK');
    expect(screen.getAllByText('SALARY')).toHaveLength(1);
  });
});
