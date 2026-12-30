// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  accountErrorsFromApi,
  accountTypeLabel,
  currencyCodes,
  currencyOptions,
  emptyAccountForm,
  formatDate,
  parseAmount,
  readAccountForm,
  toAccountForm,
  type AccountDetails,
} from './index';

const details: AccountDetails = {
  name: 'Everyday',
  institution: null,
  type: 'credit',
  currency: 'AUD',
  openingBalance: -200.5,
  openingBalanceDate: '2026-01-31',
};

describe('account form', () => {
  it('gives back what it was filled with', () => {
    expect(readAccountForm(toAccountForm(details))).toEqual({ ok: true, details });
  });

  it('trims text and sends empty optional fields as null', () => {
    const result = readAccountForm({ ...emptyAccountForm, name: ' Savings ', institution: '  ', currency: 'EUR' });
    expect(result).toEqual({
      ok: true,
      details: { name: 'Savings', institution: null, type: 'transaction', currency: 'EUR', openingBalance: null, openingBalanceDate: null },
    });
  });

  it('asks for a name and a currency', () => {
    expect(readAccountForm(emptyAccountForm)).toEqual({ ok: false, errors: { name: 'Enter a name.', currency: 'Choose a currency.' } });
  });

  it.each([
    [{ openingBalance: 'lots' }, 'openingBalance'],
    [{ openingBalance: '' }, 'openingBalance'],
    [{ openingBalanceDate: '' }, 'openingBalanceDate'],
  ])('refuses %j', (change, field) => {
    const result = readAccountForm({ ...toAccountForm(details), ...change });
    expect(result.ok ? [] : Object.keys(result.errors)).toEqual([field]);
  });
});

describe('parseAmount', () => {
  it.each([['1234.5', 1234.5], ['-1,234,567.89', -1234567.89], ['0', 0]])('reads %s', (text, amount) => expect(parseAmount(text)).toBe(amount));
  it.each(['', '1,5', '1,23,456', '$5', '1.23456', '1e5', '--1', '.'])('refuses %j', (text) => expect(parseAmount(text)).toBeUndefined());
});

describe('accountErrorsFromApi', () => {
  it('keeps the first message for each field on the form', () => {
    expect(accountErrorsFromApi({ status: 400, errors: { name: ['Taken.', 'Other.'], unknown: ['x'] } })).toEqual({ name: 'Taken.' });
  });
  it.each([undefined, null, {}, { errors: {} }, { errors: { name: 'not a list' } }])('finds nothing in %j', (problem) =>
    expect(accountErrorsFromApi(problem)).toBeUndefined());
});

describe('currencies', () => {
  it('are the ones the API accepts', () => {
    const source = readFileSync(new URL('../../../../backend/src/SpendTracker.Data/Accounts/Currencies.cs', import.meta.url), 'utf8');
    expect(currencyCodes).toEqual(source.match(/\b[A-Z]{3}\b(?=[A-Z ]*")/g));
  });
  it('are listed with their names', () => {
    expect(currencyOptions()).toContainEqual({ code: 'AUD', label: 'AUD – Australian Dollar' });
  });
});

describe('labels', () => {
  it('names account types and dates', () => {
    expect(accountTypeLabel('credit')).toBe('Credit card');
    expect(formatDate('2026-01-31')).toBe('31 Jan 2026');
  });
});
