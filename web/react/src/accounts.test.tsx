// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/angular/src/app/accounts.spec.ts: both apps must behave the same.

import { QueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, routes } from './App';
import type { AppServices } from './services';

afterEach(cleanup);

const everyday = {
  id: 1, name: 'Everyday', institution: 'Example Bank', type: 'transaction', currency: 'AUD',
  openingBalance: 1234.5, openingBalanceDate: '2026-01-31', archived: false,
};
const old = { ...everyday, id: 2, name: 'Old card', type: 'credit', openingBalance: null, openingBalanceDate: null, archived: true };

const renderAt = (path: string, role: 'admin' | 'member' = 'admin', accounts: unknown[] = [everyday, old]) => {
  const state = { status: 'signed-in', user: { subject: 's', email: 'a@example.test' } };
  const api = {
    GET: vi.fn(async (url: string) => ({
      data: url === '/api/me' ? { id: 1, email: 'a@example.test', displayName: null, role } : accounts,
    })),
    POST: vi.fn(async (): Promise<unknown> => ({ data: everyday })),
    PUT: vi.fn(async (): Promise<unknown> => ({ data: everyday })),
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
  return { api, router };
};
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('accounts list', () => {
  it('hides archived accounts until asked, and lets an admin change them', async () => {
    const { api } = renderAt('/accounts');

    const row = await screen.findByRole('row', { name: /Everyday/ });
    expect(row.textContent).toContain('Example Bank');
    expect(row.textContent).toContain('$1,234.50');
    expect(row.textContent).toContain('31 Jan 2026');
    expect(screen.queryByText('Old card')).toBeNull();

    fireEvent.click(screen.getByLabelText('Show archived (1)'));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Old card' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/admin/accounts/{id}/restore', { params: { path: { id: 2 } } }));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Archive Everyday' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Archive Everyday' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/admin/accounts/{id}/archive', { params: { path: { id: 1 } } }));
  });

  it('shows a member the accounts without any way to change them', async () => {
    renderAt('/accounts', 'member');

    await screen.findByText('Everyday');
    expect(screen.queryByRole('link', { name: 'Add account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive Everyday' })).toBeNull();
  });

  it('says when there are none', async () => {
    renderAt('/accounts', 'admin', []);

    expect(await screen.findByText('No accounts yet.')).toBeDefined();
  });

  it('says when a change fails', async () => {
    const { api } = renderAt('/accounts');
    api.POST.mockResolvedValue({ error: {} });

    fireEvent.click(await screen.findByRole('button', { name: 'Archive Everyday' }));

    expect((await screen.findByRole('alert')).textContent).toContain("We couldn't change the account");
  });
});

describe('account form', () => {
  it('points out missing fields without calling the API, then saves and returns to the list', async () => {
    const { api, router } = renderAt('/accounts/new');
    await screen.findByLabelText('Name');

    save();
    expect(screen.getByText('Enter a name.')).toBeDefined();
    expect(screen.getByLabelText('Currency').getAttribute('aria-invalid')).toBe('true');
    expect(api.POST).not.toHaveBeenCalled();

    fill('Name', 'Savings');
    fill('Type', 'savings');
    fill('Currency', 'EUR');
    fill('Opening balance (optional)', '1,000.50');
    fill('Opening balance date', '2026-01-31');
    save();
    await waitFor(() => expect(router.state.location.pathname).toBe('/accounts'));
    expect(api.POST).toHaveBeenCalledWith('/api/admin/accounts', {
      body: { name: 'Savings', institution: null, type: 'savings', currency: 'EUR', openingBalance: 1000.5, openingBalanceDate: '2026-01-31' },
    });
  });

  it("starts an edit with the account's details and shows the API's field errors", async () => {
    const { api } = renderAt('/accounts/1/edit');
    api.PUT.mockResolvedValueOnce({ error: { status: 400, errors: { name: ['Name already used.'] } } });

    await screen.findByLabelText('Name');
    expect(screen.getByLabelText<HTMLSelectElement>('Currency').value).toBe('AUD');
    fill('Name', 'Taken');
    save();

    expect(await screen.findByText('Name already used.')).toBeDefined();
    expect(api.PUT).toHaveBeenCalledWith('/api/admin/accounts/{id}', {
      params: { path: { id: 1 } },
      body: { name: 'Taken', institution: 'Example Bank', type: 'transaction', currency: 'AUD', openingBalance: 1234.5, openingBalanceDate: '2026-01-31' },
    });
  });

  it('keeps what was typed when saving fails', async () => {
    const { api } = renderAt('/accounts/new');
    api.POST.mockRejectedValueOnce(new Error('offline'));
    await screen.findByLabelText('Name');
    fill('Name', 'Savings');
    fill('Currency', 'EUR');
    save();

    expect((await screen.findByRole('alert')).textContent).toContain("We couldn't save the account");
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Savings');
  });

  it('is only for admins and accounts that exist', async () => {
    renderAt('/accounts/new', 'member');
    expect(await screen.findByText('Only an admin can change accounts.')).toBeDefined();
    cleanup();
    renderAt('/accounts/99/edit');
    expect(await screen.findByText("This account doesn't exist.")).toBeDefined();
  });
});
