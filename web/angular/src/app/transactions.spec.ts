// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/react/src/transactions.test.tsx: both apps must behave the same.

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ApiClient } from '@spend-tracker/api-client';
import type { AuthClient } from '@spend-tracker/auth';
import { routes } from './app.routes';
import { AppRuntime } from './core/app-runtime';

const everyday = {
  id: 1, name: 'Everyday', institution: null, type: 'transaction', currency: 'AUD',
  openingBalance: null, openingBalanceDate: null, archived: false,
};
const old = { ...everyday, id: 2, name: 'Old card', currency: 'EUR', archived: true };
const salary = { id: 12, accountId: 1, date: '2026-01-31', description: 'SALARY', amount: 2000, currency: 'AUD', baseAmount: 2000 };
const cafe = { id: 11, accountId: 2, date: '2026-01-30', description: 'CAFE', amount: -4.5, currency: 'EUR', baseAmount: -7.4 };
const book = { id: 10, accountId: 1, date: '2026-01-29', description: 'BOOK', amount: -12, currency: 'AUD', baseAmount: -12 };

type Query = { accountId?: number; afterId?: number };
const answer = ({ accountId, afterId }: Query): unknown => {
  if (accountId === 2) return { transactions: [cafe], more: false, baseCurrency: 'AUD' };
  return afterId === undefined ? { transactions: [salary, cafe], more: true, baseCurrency: 'AUD' } : { transactions: [book], more: false, baseCurrency: 'AUD' };
};

const openAt = async (path: string, list: (query: Query) => unknown = answer) => {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter(routes, withComponentInputBinding())] });
  const auth = { state: { status: 'signed-in', user: { subject: 's', email: 'a@example.test' } }, subscribe: () => () => undefined, signOut: vi.fn() };
  const asked: Query[] = [];
  const api = {
    GET: vi.fn(async (url: string, options?: { params: { query: Query } }) => {
      if (url === '/api/accounts') return { data: [everyday, old] };
      asked.push(options!.params.query);
      return { data: await list(options!.params.query) };
    }),
  };
  TestBed.inject(AppRuntime).useForTesting(auth as unknown as AuthClient, api as unknown as ApiClient);
  const harness = await RouterTestingHarness.create(path);
  const page = () => harness.routeNativeElement!;
  const button = (name: string) => [...page().querySelectorAll('button')].find((b) => b.textContent.trim() === name);
  const row = (text: string) => [...page().querySelectorAll('tbody tr')].find((r) => r.textContent.includes(text));
  const waitForText = (text: string) => vi.waitFor(() => expect(page().textContent).toContain(text));
  const select = () => page().querySelector<HTMLSelectElement>('#account')!;
  const choose = (value: string) => {
    select().value = value;
    select().dispatchEvent(new Event('change'));
  };
  return { asked, router: TestBed.inject(Router), page, button, row, waitForText, select, choose };
};

describe('transactions', () => {
  it('lists every account, and loads more from where the page ended', async () => {
    const { asked, button, row, waitForText } = await openAt('/transactions');

    await waitForText('CAFE');
    for (const expected of ['30 Jan 2026', 'Old card', '-€4.50', '≈ -$7.40 AUD']) expect(row('CAFE')?.textContent).toContain(expected);
    expect(row('SALARY')?.textContent).not.toContain('≈');
    button('Show more')!.click();

    await waitForText('BOOK');
    expect(row('SALARY')).toBeDefined();
    expect(button('Show more')).toBeUndefined();
    expect(asked).toEqual([{}, { afterDate: '2026-01-30', afterId: 11 }]);
  });

  it('shows one account, and keeps the choice in the address', async () => {
    const { asked, router, row, waitForText, choose } = await openAt('/transactions');
    await waitForText('SALARY');

    choose('2');

    await vi.waitFor(() => expect(row('SALARY')).toBeUndefined());
    await waitForText('CAFE');
    expect(router.url).toBe('/transactions?account=2');
    expect(asked.at(-1)).toEqual({ accountId: 2 });
    expect(row('CAFE')?.textContent).not.toContain('Old card');
  });

  it('starts with the account in the address', async () => {
    const { asked, waitForText, select } = await openAt('/transactions?account=2');

    await waitForText('CAFE');
    expect(asked).toEqual([{ accountId: 2 }]);
    expect(select().value).toBe('2');
  });

  it('starts with all accounts if the address has no such account', async () => {
    const { asked, waitForText, select } = await openAt('/transactions?account=99');

    await waitForText('SALARY');
    expect(asked).toEqual([{}]);
    expect(select().value).toBe('');
  });

  it('says when there are none', async () => {
    const { waitForText } = await openAt('/transactions?account=1', () => ({ transactions: [], more: false, baseCurrency: 'AUD' }));

    await waitForText('This account has no transactions yet.');
  });

  it('can try again after a failure, and keeps the rows it has', async () => {
    let fail = true;
    const { page, button, row, waitForText } = await openAt('/transactions', (query) => (fail ? undefined : answer(query)));
    await waitForText("We couldn't load the transactions");

    fail = false;
    button('Try again')!.click();
    await waitForText('SALARY');
    expect(page().querySelector('[role=alert]')).toBeNull();

    fail = true;
    button('Show more')!.click();
    await waitForText("We couldn't load the transactions");
    expect(row('SALARY')).toBeDefined();

    fail = false;
    button('Show more')!.click();
    await waitForText('BOOK');
    expect([...page().querySelectorAll('tbody tr')]).toHaveLength(3);
  });

  it('ignores a late answer for an account that is no longer chosen', async () => {
    let finish: (page: unknown) => void = () => undefined;
    const { asked, row, waitForText, choose } = await openAt('/transactions', (query) =>
      query.accountId === 2 ? answer(query) : new Promise((resolve) => (finish = resolve)),
    );
    await vi.waitFor(() => expect(asked).toEqual([{}]));
    choose('2');
    await waitForText('CAFE');

    finish({ transactions: [salary], more: true, baseCurrency: 'AUD' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(row('SALARY')).toBeUndefined();
  });
});
