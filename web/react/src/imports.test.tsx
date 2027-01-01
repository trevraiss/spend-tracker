// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/angular/src/app/imports.spec.ts: both apps must behave the same.

import { QueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, routes } from './App';
import type { AppServices } from './services';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const account = { id: 1, name: 'Everyday', institution: null, type: 'transaction', currency: 'AUD', openingBalance: null, openingBalanceDate: null, archived: false };
const accounts = [account, { ...account, id: 2, name: 'Joint' }, { ...account, id: 3, name: 'Closed', archived: true }];
const format = {
  encoding: 'utf-8', delimiter: ',', quote: '"', skipLines: 0, hasHeader: true, dateFormat: 'd/M/yyyy', decimalSeparator: '.', thousandsSeparator: null,
  columns: {
    date: 0, description: [1],
    amount: { mode: 'signed', amount: 2, invert: false, debit: null, credit: null, indicator: null, debitValue: null, creditValue: null },
    currency: null, balance: null, reference: null,
  },
};
const detected = {
  encoding: 'utf-8', delimiter: ',', skipLines: 0, columnNames: ['Date', 'Details', 'Amount'], sampleRows: [['01/02/2026', 'CAFE', '-4.50']],
  suggestion: format, dayAndMonthUnclear: true,
};
const waiting = { id: 7, accountId: 1, fileName: 'jan.csv', status: 'reading', createdAt: '2026-02-01T00:00:00Z', counts: null, error: null, problems: [], format: null, detected: null };
const asking = { ...waiting, status: 'awaiting_format', detected };
const ready = {
  ...waiting, status: 'ready_for_review', format, detected, problems: [{ line: 9, reason: 'The date is wrong.' }],
  counts: { rows: 5, transactions: 3, duplicates: 1, possibleDuplicates: 1, unreadable: 1 },
};
const committed = { ...ready, status: 'committed', detected: null };
const plain = { id: 10, date: '2026-02-01', description: 'CAFE', amount: -4.5, possibleDuplicateOf: null };
const lookAlike = { ...plain, id: 11, description: 'RENT', amount: -500, possibleDuplicateOf: { date: '2026-01-30', description: 'RENT PENDING', amount: -500 } };
const last = { ...plain, id: 12, description: 'BOOKS' };

interface Request { params: { path: { id: number }; query?: { possibleDuplicates?: boolean; after?: number } } }

/** Imports answer in order, and the last one repeats. */
const renderAt = (path: string, imports: unknown[] = [ready], role: 'admin' | 'member' = 'admin') => {
  const api = {
    GET: vi.fn(async (url: string, request?: Request) => {
      const response = { ok: true, status: 200 };
      switch (url) {
        case '/api/me': return { data: { id: 1, email: 'a@example.test', displayName: null, role }, response };
        case '/api/accounts': return { data: accounts, response };
        case '/api/admin/imports': return { data: imports, response };
        case '/api/admin/import-formats': return { data: [{ accountId: 2, format: { ...format, dateFormat: 'M/d/yyyy' } }], response };
        case '/api/admin/imports/{id}': {
          const item = imports.length > 1 ? imports.shift() : imports[0];
          return item ? { data: item, response } : { error: {}, response: { ok: false, status: 404 } };
        }
        default: {
          // Two to a page.
          const { possibleDuplicates, after = 0 } = request?.params.query ?? {};
          return { data: [plain, lookAlike, last].filter((t) => t.id > after && (!possibleDuplicates || t.possibleDuplicateOf)).slice(0, 2), response };
        }
      }
    }),
    POST: vi.fn(async (): Promise<unknown> => ({ response: { ok: true, status: 204 } })),
    PUT: vi.fn(async (): Promise<unknown> => ({ response: { ok: true, status: 204 } })),
  };
  const services = {
    auth: { state: { status: 'signed-in', user: { subject: 's', email: 'a@example.test' } }, subscribe: () => () => undefined, signOut: vi.fn() },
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
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const chooseFile = (file: File) => fireEvent.change(screen.getByLabelText('CSV file from your bank'), { target: { files: [file] } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const params = { path: { id: 7 } };

describe('imports list', () => {
  it('shows each import with its account and result', async () => {
    renderAt('/imports', [committed, { ...waiting, id: 8, fileName: 'feb.csv' }]);

    const row = await screen.findByRole('row', { name: /jan\.csv/ });
    for (const expected of ['Everyday', 'Imported', "3 transactions imported, 1 duplicate left out, 1 row couldn't be read"]) expect(row.textContent).toContain(expected);
    expect(screen.getByRole('row', { name: /feb\.csv/ }).textContent).toContain('Reading the file');
    expect(screen.getByRole('link', { name: 'Imports' })).toBeDefined();
  });

  it('is only for admins', async () => {
    const { api } = renderAt('/imports', [committed], 'member');

    expect(await screen.findByText('Only an admin can import files.')).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Import a file' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Imports' })).toBeNull();
    expect(api.GET).not.toHaveBeenCalledWith('/api/admin/imports');
  });
});

describe('uploading a file', () => {
  const file = new File(['Date,Details,Amount'], 'jan.csv');

  it('sends the file to storage, then opens the import', async () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    const { api, router } = renderAt('/imports/new', [waiting]);
    api.POST.mockResolvedValue({ data: { id: 7, uploadUrl: 'https://bucket.example.test/', uploadFields: { key: 'k' } } });

    await screen.findByLabelText('Account');
    expect(screen.queryByRole('option', { name: 'Closed (AUD)' })).toBeNull();
    click('Upload');
    expect(await screen.findByText('Choose an account.')).toBeDefined();
    expect(screen.getByText('Choose a CSV file.')).toBeDefined();
    expect(api.POST).not.toHaveBeenCalled();

    choose('Account', '1');
    chooseFile(file);
    click('Upload');
    await waitFor(() => expect(router.state.location.pathname).toBe('/imports/7'));
    expect(api.POST).toHaveBeenCalledWith('/api/admin/imports', { body: { accountId: 1, fileName: 'jan.csv' } });
    expect(send).toHaveBeenCalledWith('https://bucket.example.test/', expect.objectContaining({ method: 'POST' }));
  });

  it("says why it can't start, or that the upload failed", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    const { api } = renderAt('/imports/new');
    await screen.findByLabelText('Account');
    choose('Account', '1');
    chooseFile(file);

    api.POST.mockResolvedValueOnce({ error: { errors: { accountId: ['This account has an unfinished import.'] } } });
    click('Upload');
    expect(await screen.findByText('This account has an unfinished import.')).toBeDefined();

    api.POST.mockResolvedValueOnce({ data: { id: 7, uploadUrl: 'https://bucket.example.test/', uploadFields: {} } });
    click('Upload');
    expect(await screen.findByText("We couldn't upload the file. Please try again.")).toBeDefined();
  });
});

describe('choosing a format', () => {
  it('starts from the suggestion, and keeps checking until the file has been read', async () => {
    const { api } = renderAt('/imports/7', [asking, waiting, ready]);

    await screen.findByText(/Check that we understood the file/);
    expect(screen.getByRole('cell', { name: 'CAFE' })).toBeDefined();
    expect(screen.getByText(/could be day first or month first/)).toBeDefined();
    choose('Dates are written like', 'M/d/yyyy');
    choose('Amount', '');
    click('Read the file');
    expect(screen.getByText('Choose a column.')).toBeDefined();
    expect(api.PUT).not.toHaveBeenCalled();

    choose('Amount', '2');
    click('Read the file');
    expect(await screen.findByText(/This usually takes a few seconds/)).toBeDefined();
    expect(api.PUT).toHaveBeenCalledWith('/api/admin/imports/{id}/format', { params, body: { ...format, dateFormat: 'M/d/yyyy' } });
    expect(await screen.findByRole('button', { name: 'Import 3 transactions' }, { timeout: 4_000 })).toBeDefined();
  });

  it('keeps what was chosen when it could not read the file', async () => {
    renderAt('/imports/7', [asking, { ...asking, error: 'No rows could be read with this format.' }]);
    await screen.findByLabelText('Dates are written like');
    choose('Dates are written like', 'yyyy-M-d');
    click('Read the file');

    expect(await screen.findByText('No rows could be read with this format.')).toBeDefined();
    expect(screen.getByLabelText<HTMLSelectElement>('Dates are written like').value).toBe('yyyy-M-d');
  });

  it("can start from another account's format", async () => {
    renderAt('/imports/7', [{ ...asking, detected: { ...detected, suggestion: null } }]);

    await screen.findByText(/We couldn't work out this file/);
    await screen.findByRole('option', { name: 'Joint' });
    choose('Use the format of another account (optional)', '2');

    expect(screen.getByLabelText<HTMLSelectElement>('Dates are written like').value).toBe('M/d/yyyy');
    expect(screen.getByLabelText<HTMLSelectElement>('Amount').value).toBe('2');
  });
});

describe('reviewing an import', () => {
  it('imports everything except the duplicates that were ticked', async () => {
    const { api } = renderAt('/imports/7', [ready, committed]);

    const duplicate = await screen.findByLabelText<HTMLInputElement>('Leave out RENT, 1 Feb 2026');
    expect(duplicate.checked).toBe(false);
    expect(screen.getByText('RENT PENDING')).toBeDefined();
    expect(screen.getByText('Line 9: The date is wrong.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Import 3 transactions' })).toBeDefined();
    fireEvent.click(duplicate);
    click('Import 2 transactions');

    expect(await screen.findByRole('button', { name: 'Undo import' })).toBeDefined();
    expect(api.POST).toHaveBeenCalledWith('/api/admin/imports/{id}/commit', { params, body: { skip: [11] } });
  });

  it('shows the transactions a page at a time', async () => {
    renderAt('/imports/7');

    expect(await screen.findByText('Showing 2 of 3 transactions')).toBeDefined();
    expect(screen.queryByText('BOOKS')).toBeNull();
    click('Show more');
    expect(await screen.findByText('BOOKS')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it("shows the API's reason when it refuses a change", async () => {
    const { api } = renderAt('/imports/7');
    api.POST.mockResolvedValue({ error: { detail: 'This import has moved on.' }, response: { ok: false, status: 409 } });

    await screen.findByLabelText('Leave out RENT, 1 Feb 2026');
    click('Leave out all');
    click('Import 2 transactions');

    expect(await screen.findByText('This import has moved on.')).toBeDefined();
  });

  it('can go back to the format', async () => {
    renderAt('/imports/7');
    fireEvent.click(await screen.findByRole('button', { name: 'Change how it was read' }));

    expect(screen.getByLabelText<HTMLSelectElement>('Dates are written like').value).toBe('d/M/yyyy');
    click('Back to review');
    expect(await screen.findByRole('button', { name: 'Import 3 transactions' })).toBeDefined();
  });
});

describe('a finished import', () => {
  it('can be undone, after a second question', async () => {
    const { api } = renderAt('/imports/7', [committed, { ...committed, status: 'rolled_back' }]);

    fireEvent.click(await screen.findByRole('button', { name: 'Undo import' }));
    expect(screen.getByText(/This deletes 3 transactions from Everyday/)).toBeDefined();
    expect(api.POST).not.toHaveBeenCalled();
    click('Delete them');

    expect(await screen.findByText(/This import was undone/)).toBeDefined();
    expect(api.POST).toHaveBeenCalledWith('/api/admin/imports/{id}/rollback', { params });
  });

  it('says why it failed, or that it does not exist', async () => {
    renderAt('/imports/7', [{ ...waiting, status: 'failed', error: "This isn't a plain CSV file." }]);
    expect(await screen.findByText("This isn't a plain CSV file.")).toBeDefined();
    cleanup();
    renderAt('/imports/99', [undefined]);
    expect(await screen.findByText("This import doesn't exist.")).toBeDefined();
  });
});
