// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  formatDateTime,
  importColumnOptions,
  importDateFormats,
  importDelimiters,
  importEncodings,
  importFileProblem,
  importSummary,
  problemMessages,
  readImportFormatForm,
  toggleDescriptionColumn,
  toImportFormatForm,
  type DetectedFormat,
  type ImportFormat,
} from './index';

const format: ImportFormat = {
  encoding: 'windows-1252', delimiter: ';', quote: '"', skipLines: 2, hasHeader: true, dateFormat: 'd.M.yyyy', decimalSeparator: ',', thousandsSeparator: '.',
  columns: {
    date: 0, description: [3, 1],
    amount: { mode: 'signed', amount: 2, invert: true, debit: null, credit: null, indicator: null, debitValue: null, creditValue: null },
    currency: null, balance: 4, reference: null,
  },
};
const detected: DetectedFormat = {
  encoding: 'utf-8', delimiter: ',', skipLines: 0, columnNames: [], dayAndMonthUnclear: false, suggestion: null,
  sampleRows: [['31/01/2026', '', '-4.50'], ['30/01/2026', 'A SHOP WITH A VERY LONG NAME THAT GOES ON', '-1.00']],
};
const withAmount = (amount: Partial<ImportFormat['columns']['amount']>): ImportFormat => ({
  ...format,
  columns: { ...format.columns, amount: { ...format.columns.amount, amount: null, invert: false, ...amount } },
});

describe('import format form', () => {
  it.each([
    ['one column', format],
    ['two columns', withAmount({ mode: 'debit_credit', debit: 5, credit: 6 })],
    ['a marked column', withAmount({ mode: 'amount_indicator', amount: 2, indicator: 5, debitValue: 'D', creditValue: 'C' })],
  ])('keeps everything about a format with %s', (_, original) => {
    expect(readImportFormatForm(toImportFormatForm(original, null))).toEqual({ ok: true, format: original });
  });

  it('starts from what was found when there is no suggestion, and points out what is missing', () => {
    const form = toImportFormatForm(null, detected);
    expect(form).toMatchObject({ delimiter: ',', hasHeader: false, date: '', dateFormat: '' });
    const result = readImportFormatForm({ ...form, skipLines: 'x', thousandsSeparator: '.' });
    expect(Object.keys(result.ok ? {} : result.errors).sort()).toEqual(['amount', 'date', 'dateFormat', 'description', 'skipLines', 'thousandsSeparator']);

    const marked = readImportFormatForm({ ...form, amountMode: 'amount_indicator' });
    expect(marked.ok ? {} : marked.errors).toMatchObject({ indicator: 'Choose a column.', debitValue: 'Enter the text used in the file.' });
  });

  it('drops the fields that the chosen way of showing amounts does not use', () => {
    const result = readImportFormatForm({ ...toImportFormatForm(format, null), amountMode: 'debit_credit', debit: '2', credit: '5' });
    expect(result.ok && result.format.columns.amount).toEqual({
      mode: 'debit_credit', amount: null, invert: false, debit: 2, credit: 5, indicator: null, debitValue: null, creditValue: null,
    });
  });

  it('joins description columns in the order they were chosen', () => {
    const form = toImportFormatForm(format, null);
    expect(toggleDescriptionColumn(form, '0').description).toEqual(['3', '1', '0']);
    expect(toggleDescriptionColumn(form, '3').description).toEqual(['1']);
  });
});

describe('import column choices', () => {
  it('show a value from the file', () => {
    const form = toImportFormatForm(null, detected);
    expect(importColumnOptions(form, detected).map((o) => o.label)).toEqual(['Column 1 (31/01/2026)', 'Column 2 (A SHOP WITH A VERY LONG NAME T…)', 'Column 3 (-4.50)']);
    expect(importColumnOptions(form, { ...detected, columnNames: ['Date', '', 'Amount'] })[2]?.label).toBe('Amount (-4.50)');
  });

  it('are only positions when the separator differs, and always include the chosen ones', () => {
    expect(importColumnOptions({ ...toImportFormatForm(null, detected), delimiter: ';' }, detected)).toHaveLength(20);
    expect(importColumnOptions({ ...toImportFormatForm(null, detected), balance: '30' }, null)).toHaveLength(31);
    expect(importColumnOptions({ ...toImportFormatForm(null, detected), balance: '4' }, detected)[4]?.label).toBe('Column 5');
  });
});

describe('import choices', () => {
  const source = readFileSync(new URL('../../../../backend/src/SpendTracker.Domain/Importing/ImportFormat.cs', import.meta.url), 'utf8');

  it('are the ones the API accepts', () => {
    const values = (options: readonly { value: string }[]) => options.map((o) => o.value);
    expect(values(importEncodings)).toEqual([...source.matchAll(/\["([a-z0-9-]+)"\] = \d+/g)].map((m) => m[1]));
    const dates = /DateFormats \{ get; \} =\s*\[(.*?)\]/s.exec(source)?.[1] ?? '';
    expect(values(importDateFormats)).toEqual([...dates.matchAll(/"(.*?)"/g)].map((m) => m[1]));
    const delimiters = /Delimiters \{ get; \} = \[(.*?)\];/s.exec(source)?.[1] ?? '';
    expect(values(importDelimiters)).toEqual([...delimiters.matchAll(/'(.*?)'/g)].map((m) => m[1]?.replace('\\t', '\t')));
  });
});

describe('import messages', () => {
  it('say what is wrong with a file', () => {
    expect(importFileProblem(null)).toBe('Choose a CSV file.');
    expect(importFileProblem({ size: 0 })).toBe('This file is empty.');
    expect(importFileProblem({ size: 10 * 1024 * 1024 + 1 })).toContain('larger than 10 MB');
    expect(importFileProblem({ size: 10 * 1024 * 1024 })).toBeUndefined();
  });

  it('sum up what was found', () => {
    expect(importSummary({ transactions: 1234, duplicates: 1, unreadable: 0 }, 'ready_for_review')).toEqual(['1,234 transactions to import', '1 duplicate left out']);
    expect(importSummary({ transactions: 1, duplicates: 0, unreadable: 2 }, 'committed')).toEqual(['1 transaction imported', "2 rows couldn't be read"]);
  });

  it("use the API's reasons when it gives any", () => {
    expect(problemMessages({ errors: { format: ['One.', 'Two.'] }, detail: 'Other.' })).toEqual(['One.', 'Two.']);
    expect(problemMessages({ detail: 'Moved on.' })).toEqual(['Moved on.']);
    for (const nothing of [undefined, null, '', { errors: { format: [1] } }]) expect(problemMessages(nothing)).toEqual([]);
  });

  it('show times in words', () => {
    expect(formatDateTime('2026-01-15T12:00:00Z')).toMatch(/^1[56] Jan 2026, \d{1,2}:\d\d\s[ap]m$/);
  });
});
