// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/react/src/imports.test.tsx: both apps must behave the same.

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ApiClient } from '@spend-tracker/api-client';
import type { AuthClient } from '@spend-tracker/auth';
import { routes } from './app.routes';
import { AppRuntime } from './core/app-runtime';

afterEach(() => vi.unstubAllGlobals());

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
const openAt = async (path: string, imports: unknown[] = [ready], role: 'admin' | 'member' = 'admin') => {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter(routes, withComponentInputBinding())] });
  const auth = { state: { status: 'signed-in', user: { subject: 's', email: 'a@example.test' } }, subscribe: () => () => undefined, signOut: vi.fn() };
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
  TestBed.inject(AppRuntime).useForTesting(auth as unknown as AuthClient, api as unknown as ApiClient);
  const harness = await RouterTestingHarness.create(path);
  const page = () => harness.routeNativeElement!;
  const find = <T extends Element = HTMLElement>(selector: string) => page().querySelector<T>(selector);
  const waitForText = (text: string, timeout = 1_000) => vi.waitFor(() => expect(page().textContent).toContain(text), { timeout });
  const waitFor = (selector: string) => vi.waitFor(() => expect(find(selector)).not.toBeNull());
  const choose = (id: string, value: string) => {
    const select = find<HTMLSelectElement>(`#${id}`)!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  const chooseFile = (file: File) => {
    const input = find<HTMLInputElement>('#file')!;
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
  };
  const button = (text: string) => [...page().querySelectorAll('button')].find((b) => b.textContent.trim() === text);
  const click = async (text: string) => {
    await vi.waitFor(() => expect(button(text)?.disabled).toBe(false));
    button(text)!.click();
  };
  return { api, router: TestBed.inject(Router), page, find, waitForText, waitFor, choose, chooseFile, button, click };
};
const params = { path: { id: 7 } };

describe('imports list', () => {
  it('shows each import with its account and result', async () => {
    const { page, waitForText } = await openAt('/imports', [committed, { ...waiting, id: 8, fileName: 'feb.csv' }]);

    await waitForText('jan.csv');
    const text = page().textContent;
    for (const expected of ['Everyday', 'Imported', "3 transactions imported, 1 duplicate left out, 1 row couldn't be read", 'feb.csv', 'Reading the file']) expect(text).toContain(expected);
  });

  it('is only for admins', async () => {
    const { api, page, waitForText } = await openAt('/imports', [committed], 'member');

    await waitForText('Only an admin can import files.');
    expect(page().textContent).not.toContain('Import a file');
    expect(api.GET).not.toHaveBeenCalledWith('/api/admin/imports');
  });
});

describe('uploading a file', () => {
  const file = new File(['Date,Details,Amount'], 'jan.csv');

  it('sends the file to storage, then opens the import', async () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    const { api, router, page, waitFor, waitForText, choose, chooseFile, click } = await openAt('/imports/new', [waiting]);
    api.POST.mockResolvedValue({ data: { id: 7, uploadUrl: 'https://bucket.example.test/', uploadFields: { key: 'k' } } });

    await waitFor('#account');
    expect(page().textContent).not.toContain('Closed');
    await click('Upload');
    await waitForText('Choose an account.');
    await waitForText('Choose a CSV file.');
    expect(api.POST).not.toHaveBeenCalled();

    choose('account', '1');
    chooseFile(file);
    await click('Upload');
    await vi.waitFor(() => expect(router.url).toBe('/imports/7'));
    expect(api.POST).toHaveBeenCalledWith('/api/admin/imports', { body: { accountId: 1, fileName: 'jan.csv' } });
    expect(send).toHaveBeenCalledWith('https://bucket.example.test/', expect.objectContaining({ method: 'POST' }));
  });

  it("says why it can't start, or that the upload failed", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    const { api, waitFor, waitForText, choose, chooseFile, click } = await openAt('/imports/new');
    await waitFor('#account');
    choose('account', '1');
    chooseFile(file);

    api.POST.mockResolvedValueOnce({ error: { errors: { accountId: ['This account has an unfinished import.'] } } });
    await click('Upload');
    await waitForText('This account has an unfinished import.');

    api.POST.mockResolvedValueOnce({ data: { id: 7, uploadUrl: 'https://bucket.example.test/', uploadFields: {} } });
    await click('Upload');
    await waitForText("We couldn't upload the file. Please try again.");
  });
});

describe('choosing a format', () => {
  it('starts from the suggestion, and keeps checking until the file has been read', async () => {
    const { api, waitForText, choose, click } = await openAt('/imports/7', [asking, waiting, ready]);

    await waitForText('Check that we understood the file');
    await waitForText('CAFE');
    await waitForText('could be day first or month first');
    choose('dateFormat', 'M/d/yyyy');
    choose('amount', '');
    await click('Read the file');
    await waitForText('Choose a column.');
    expect(api.PUT).not.toHaveBeenCalled();

    choose('amount', '2');
    await click('Read the file');
    await waitForText('This usually takes a few seconds');
    expect(api.PUT).toHaveBeenCalledWith('/api/admin/imports/{id}/format', { params, body: { ...format, dateFormat: 'M/d/yyyy' } });
    await waitForText('Import 3 transactions', 4_000);
  });

  it('keeps what was chosen when it could not read the file', async () => {
    const { find, waitFor, waitForText, choose, click } = await openAt('/imports/7', [asking, { ...asking, error: 'No rows could be read with this format.' }]);
    await waitFor('#dateFormat');
    choose('dateFormat', 'yyyy-M-d');
    await click('Read the file');

    await waitForText('No rows could be read with this format.');
    expect(find<HTMLSelectElement>('#dateFormat')?.value).toBe('yyyy-M-d');
  });

  it("can start from another account's format", async () => {
    const { find, waitFor, waitForText, choose } = await openAt('/imports/7', [{ ...asking, detected: { ...detected, suggestion: null } }]);

    await waitForText("We couldn't work out this file");
    await waitFor('#copyFrom');
    choose('copyFrom', '2');

    await vi.waitFor(() => expect(find<HTMLSelectElement>('#dateFormat')?.value).toBe('M/d/yyyy'));
    expect(find<HTMLSelectElement>('#amount')?.value).toBe('2');
  });
});

describe('reviewing an import', () => {
  const rent = '[aria-label="Leave out RENT, 1 Feb 2026"]';

  it('imports everything except the duplicates that were ticked', async () => {
    const { api, page, find, waitFor, waitForText, click } = await openAt('/imports/7', [ready, committed]);

    await waitFor(rent);
    expect(find<HTMLInputElement>(rent)?.checked).toBe(false);
    for (const expected of ['RENT PENDING', 'Line 9: The date is wrong.', 'Import 3 transactions']) expect(page().textContent).toContain(expected);
    find(rent)!.click();
    await waitForText('Import 2 transactions');
    await click('Import 2 transactions');

    await waitForText('Undo import');
    expect(api.POST).toHaveBeenCalledWith('/api/admin/imports/{id}/commit', { params, body: { skip: [11] } });
  });

  it('shows the transactions a page at a time', async () => {
    const { page, button, waitForText, click } = await openAt('/imports/7');

    await waitForText('Showing 2 of 3 transactions');
    expect(page().textContent).not.toContain('BOOKS');
    await click('Show more');
    await waitForText('BOOKS');
    expect(button('Show more')).toBeUndefined();
  });

  it("shows the API's reason when it refuses a change", async () => {
    const { api, waitFor, waitForText, click } = await openAt('/imports/7');
    api.POST.mockResolvedValue({ error: { detail: 'This import has moved on.' }, response: { ok: false, status: 409 } });

    await waitFor(rent);
    await click('Leave out all');
    await waitForText('Import 2 transactions');
    await click('Import 2 transactions');

    await waitForText('This import has moved on.');
  });

  it('can go back to the format', async () => {
    const { find, waitFor, waitForText, click } = await openAt('/imports/7');
    await waitForText('Change how it was read');
    await click('Change how it was read');

    await waitFor('#dateFormat');
    expect(find<HTMLSelectElement>('#dateFormat')?.value).toBe('d/M/yyyy');
    await click('Back to review');
    await waitForText('Import 3 transactions');
  });
});

describe('a finished import', () => {
  it('can be undone, after a second question', async () => {
    const { api, waitForText, click } = await openAt('/imports/7', [committed, { ...committed, status: 'rolled_back' }]);

    await waitForText('Undo import');
    await click('Undo import');
    await waitForText('This deletes 3 transactions from Everyday');
    expect(api.POST).not.toHaveBeenCalled();
    await click('Delete them');

    await waitForText('This import was undone');
    expect(api.POST).toHaveBeenCalledWith('/api/admin/imports/{id}/rollback', { params });
  });

  it('says why it failed', async () => {
    const { waitForText } = await openAt('/imports/7', [{ ...waiting, status: 'failed', error: "This isn't a plain CSV file." }]);
    await waitForText("This isn't a plain CSV file.");
  });

  it('says when it does not exist', async () => {
    const { waitForText } = await openAt('/imports/99', [undefined]);
    await waitForText("This import doesn't exist.");
  });
});
