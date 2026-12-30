// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/react/src/accounts.test.tsx: both apps must behave the same.

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ApiClient } from '@spend-tracker/api-client';
import type { AuthClient } from '@spend-tracker/auth';
import { routes } from './app.routes';
import { AppRuntime } from './core/app-runtime';

const everyday = {
  id: 1, name: 'Everyday', institution: 'Example Bank', type: 'transaction', currency: 'AUD',
  openingBalance: 1234.5, openingBalanceDate: '2026-01-31', archived: false,
};
const old = { ...everyday, id: 2, name: 'Old card', type: 'credit', openingBalance: null, openingBalanceDate: null, archived: true };

const openAt = async (path: string, role: 'admin' | 'member' = 'admin', accounts: unknown[] = [everyday, old]) => {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter(routes, withComponentInputBinding())] });
  const auth = { state: { status: 'signed-in', user: { subject: 's', email: 'a@example.test' } }, subscribe: () => () => undefined, signOut: vi.fn() };
  const api = {
    GET: vi.fn(async (url: string) => ({
      data: url === '/api/me' ? { id: 1, email: 'a@example.test', displayName: null, role } : accounts,
    })),
    POST: vi.fn(async (): Promise<unknown> => ({ data: everyday })),
    PUT: vi.fn(async (): Promise<unknown> => ({ data: everyday })),
  };
  TestBed.inject(AppRuntime).useForTesting(auth as unknown as AuthClient, api as unknown as ApiClient);
  const harness = await RouterTestingHarness.create(path);
  const page = () => harness.routeNativeElement!;
  const find = <T extends Element = HTMLElement>(selector: string) => page().querySelector<T>(selector);
  const waitForText = (text: string) => vi.waitFor(() => expect(page().textContent).toContain(text));
  const waitFor = (selector: string) => vi.waitFor(() => expect(find(selector)).not.toBeNull());
  const fill = (id: string, value: string) => {
    const control = find<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
  };
  const click = (selector: string) => find(selector)!.click();
  return { api, router: TestBed.inject(Router), page, find, waitForText, waitFor, fill, click };
};
const saveButton = 'button[type=submit]';

describe('accounts list', () => {
  it('hides archived accounts until asked, and lets an admin change them', async () => {
    const { api, page, waitFor, waitForText, click } = await openAt('/accounts');

    await waitFor('[aria-label="Archive Everyday"]');
    const text = page().textContent;
    for (const expected of ['Everyday', 'Example Bank', '$1,234.50', '31 Jan 2026']) expect(text).toContain(expected);
    expect(text).not.toContain('Old card');

    click('input[type=checkbox]');
    await waitForText('Old card');
    click('[aria-label="Restore Old card"]');
    await vi.waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/admin/accounts/{id}/restore', { params: { path: { id: 2 } } }));
    await waitFor('[aria-label="Archive Everyday"]:not([disabled])');
    click('[aria-label="Archive Everyday"]');
    await vi.waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/admin/accounts/{id}/archive', { params: { path: { id: 1 } } }));
  });

  it('shows a member the accounts without any way to change them', async () => {
    const { page, find, waitForText } = await openAt('/accounts', 'member');

    await waitForText('Everyday');
    expect(page().textContent).not.toContain('Add account');
    expect(find('[aria-label="Archive Everyday"]')).toBeNull();
  });

  it('says when there are none', async () => {
    const { waitForText } = await openAt('/accounts', 'admin', []);

    await waitForText('No accounts yet.');
  });

  it('says when a change fails', async () => {
    const { api, waitFor, waitForText, click } = await openAt('/accounts');
    api.POST.mockResolvedValue({ error: {} });

    await waitFor('[aria-label="Archive Everyday"]');
    click('[aria-label="Archive Everyday"]');

    await waitForText("We couldn't change the account");
  });
});

describe('account form', () => {
  it('points out missing fields without calling the API, then saves and returns to the list', async () => {
    const { api, router, find, waitFor, waitForText, fill, click } = await openAt('/accounts/new');
    await waitFor(saveButton);

    click(saveButton);
    await waitForText('Enter a name.');
    expect(find('#currency')?.getAttribute('aria-invalid')).toBe('true');
    expect(api.POST).not.toHaveBeenCalled();

    fill('name', 'Savings');
    fill('type', 'savings');
    fill('currency', 'EUR');
    fill('openingBalance', '1,000.50');
    fill('openingBalanceDate', '2026-01-31');
    click(saveButton);
    await vi.waitFor(() => expect(router.url).toBe('/accounts'));
    expect(api.POST).toHaveBeenCalledWith('/api/admin/accounts', {
      body: { name: 'Savings', institution: null, type: 'savings', currency: 'EUR', openingBalance: 1000.5, openingBalanceDate: '2026-01-31' },
    });
  });

  it("starts an edit with the account's details and shows the API's field errors", async () => {
    const { api, find, waitFor, waitForText, fill, click } = await openAt('/accounts/1/edit');
    api.PUT.mockResolvedValueOnce({ error: { status: 400, errors: { name: ['Name already used.'] } } });

    await waitFor(saveButton);
    expect(find<HTMLSelectElement>('#currency')?.value).toBe('AUD');
    fill('name', 'Taken');
    click(saveButton);

    await waitForText('Name already used.');
    expect(api.PUT).toHaveBeenCalledWith('/api/admin/accounts/{id}', {
      params: { path: { id: 1 } },
      body: { name: 'Taken', institution: 'Example Bank', type: 'transaction', currency: 'AUD', openingBalance: 1234.5, openingBalanceDate: '2026-01-31' },
    });
  });

  it('keeps what was typed when saving fails', async () => {
    const { api, find, waitFor, waitForText, fill, click } = await openAt('/accounts/new');
    api.POST.mockRejectedValueOnce(new Error('offline'));
    await waitFor(saveButton);
    fill('name', 'Savings');
    fill('currency', 'EUR');
    click(saveButton);

    await waitForText("We couldn't save the account");
    expect(find<HTMLInputElement>('#name')?.value).toBe('Savings');
  });

  it('is only for admins', async () => {
    const { waitForText } = await openAt('/accounts/new', 'member');

    await waitForText('Only an admin can change accounts.');
  });

  it('is only for accounts that exist', async () => {
    const { waitForText } = await openAt('/accounts/99/edit');

    await waitForText("This account doesn't exist.");
  });
});
