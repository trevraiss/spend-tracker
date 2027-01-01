// SPDX-License-Identifier: AGPL-3.0-only
// The import screens' rules and wording, shared so both apps accept, refuse and say exactly the same things.

export type ImportStatus =
  | 'awaiting_upload'
  | 'awaiting_format'
  | 'reading'
  | 'ready_for_review'
  | 'committed'
  | 'rolled_back'
  | 'failed'
  | 'cancelled';

const statusLabels: Record<ImportStatus, string> = {
  awaiting_upload: 'Waiting for the file',
  awaiting_format: 'Needs a format',
  reading: 'Reading the file',
  ready_for_review: 'Ready to review',
  committed: 'Imported',
  rolled_back: 'Undone',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function importStatusLabel(status: ImportStatus): string {
  return statusLabels[status];
}

/** Whether the import will move on by itself, so the page should keep checking. */
export function isImportWorking(status: ImportStatus): boolean {
  return status === 'awaiting_upload' || status === 'reading';
}

/** How often to check an import that is working. */
export const importPollMilliseconds = 2_000;

const maximumFileBytes = 10 * 1024 * 1024;

/** What's wrong with a chosen file, or undefined. S3 enforces the same limits. */
export function importFileProblem(file: { readonly size: number } | null | undefined): string | undefined {
  if (!file) return 'Choose a CSV file.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > maximumFileBytes) return 'This file is larger than 10 MB. Split it into smaller files.';
  return undefined;
}

export type ImportAmountMode = 'signed' | 'debit_credit' | 'amount_indicator';

/** How to read a file, as the API sends and receives it. Columns count from 0. */
export interface ImportFormat {
  readonly encoding: string;
  readonly delimiter: string;
  readonly quote: string;
  readonly skipLines: number;
  readonly hasHeader: boolean;
  readonly dateFormat: string;
  readonly decimalSeparator: string;
  readonly thousandsSeparator: string | null;
  readonly columns: {
    readonly date: number;
    readonly description: number[];
    readonly amount: {
      readonly mode: ImportAmountMode;
      readonly amount: number | null;
      readonly invert: boolean;
      readonly debit: number | null;
      readonly credit: number | null;
      readonly indicator: number | null;
      readonly debitValue: string | null;
      readonly creditValue: string | null;
    };
    readonly currency: number | null;
    readonly balance: number | null;
    readonly reference: number | null;
  };
}

/** What the file looks like. The names and rows are untrusted text from the file. */
export interface DetectedFormat {
  readonly encoding: string;
  readonly delimiter: string;
  readonly skipLines: number;
  readonly columnNames: readonly string[];
  readonly sampleRows: readonly (readonly string[])[];
  readonly suggestion: ImportFormat | null;
  readonly dayAndMonthUnclear: boolean;
}

export interface Option {
  readonly value: string;
  readonly label: string;
}

/** Must match ImportFormat.cs; a test compares them. */
export const importDelimiters: readonly Option[] = [
  { value: ',', label: 'Comma ,' },
  { value: ';', label: 'Semicolon ;' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Vertical bar |' },
];

/** Must match ImportFormat.cs; a test compares them. */
export const importEncodings: readonly Option[] = [
  { value: 'utf-8', label: 'UTF-8 (most files)' },
  { value: 'windows-1252', label: 'Western European (Windows-1252)' },
  { value: 'windows-1257', label: 'Baltic (Windows-1257)' },
  { value: 'iso-8859-1', label: 'Western European (ISO 8859-1)' },
  { value: 'iso-8859-4', label: 'Baltic and Nordic (ISO 8859-4)' },
  { value: 'iso-8859-13', label: 'Baltic (ISO 8859-13)' },
  { value: 'iso-8859-15', label: 'Western European with € (ISO 8859-15)' },
];

/** Must match ImportFormat.cs; a test compares them. */
export const importDateFormats: readonly Option[] = [
  { value: 'yyyy-M-d', label: '2026-01-31' },
  { value: 'd/M/yyyy', label: '31/01/2026 (day first)' },
  { value: 'd.M.yyyy', label: '31.01.2026' },
  { value: 'd-M-yyyy', label: '31-01-2026' },
  { value: 'yyyy/M/d', label: '2026/01/31' },
  { value: 'yyyyMMdd', label: '20260131' },
  { value: 'd MMM yyyy', label: '31 Jan 2026' },
  { value: 'd-MMM-yyyy', label: '31-Jan-2026' },
  { value: 'd/M/yy', label: '31/01/26 (day first)' },
  { value: 'd.M.yy', label: '31.01.26' },
  { value: 'd-MMM-yy', label: '31-Jan-26' },
  { value: 'M/d/yyyy', label: '01/31/2026 (month first)' },
  { value: 'M/d/yy', label: '01/31/26 (month first)' },
];

export const importDecimalSeparators: readonly Option[] = [
  { value: '.', label: 'Dot, as in 4.50' },
  { value: ',', label: 'Comma, as in 4,50' },
];

export const importThousandsSeparators: readonly Option[] = [
  { value: '', label: 'None' },
  { value: ',', label: 'Comma, as in 1,000' },
  { value: '.', label: 'Dot, as in 1.000' },
  { value: ' ', label: 'Space, as in 1 000' },
  { value: "'", label: "Apostrophe, as in 1'000" },
];

export const importQuotes: readonly Option[] = [
  { value: '"', label: 'Double quote "' },
  { value: "'", label: "Single quote '" },
];

export const importAmountModes: readonly { readonly value: ImportAmountMode; readonly label: string }[] = [
  { value: 'signed', label: 'In one column' },
  { value: 'debit_credit', label: 'In two columns: money out and money in' },
  { value: 'amount_indicator', label: 'In one column, with another that says which way' },
];

/** What the form's controls hold. Columns are text, and '' means none is chosen. */
export interface ImportFormatForm {
  readonly encoding: string;
  readonly delimiter: string;
  readonly quote: string;
  readonly skipLines: string;
  readonly hasHeader: boolean;
  readonly dateFormat: string;
  readonly decimalSeparator: string;
  readonly thousandsSeparator: string;
  readonly date: string;
  /** In the order they're joined. */
  readonly description: readonly string[];
  readonly amountMode: ImportAmountMode;
  readonly amount: string;
  readonly invert: boolean;
  readonly debit: string;
  readonly credit: string;
  readonly indicator: string;
  readonly debitValue: string;
  readonly creditValue: string;
  readonly currency: string;
  readonly balance: string;
  readonly reference: string;
}

/** The fields whose control holds text, for a generic change handler. */
export type ImportFormatTextField = {
  [Field in keyof ImportFormatForm]: string extends ImportFormatForm[Field] ? Field : never;
}[keyof ImportFormatForm];

export type ImportFormatErrors = { readonly [Field in keyof ImportFormatForm]?: string };

const columnText = (column: number | null) => (column === null ? '' : String(column));

/** Fills the form from a format, or from what the file looks like if no format is known. */
export function toImportFormatForm(format: ImportFormat | null, detected: DetectedFormat | null): ImportFormatForm {
  const known = format ?? detected?.suggestion ?? null;
  const amount = known?.columns.amount;
  return {
    encoding: known?.encoding ?? detected?.encoding ?? 'utf-8',
    delimiter: known?.delimiter ?? detected?.delimiter ?? ',',
    quote: known?.quote ?? '"',
    skipLines: String(known?.skipLines ?? detected?.skipLines ?? 0),
    hasHeader: known?.hasHeader ?? (detected ? detected.columnNames.length > 0 : true),
    dateFormat: known?.dateFormat ?? '',
    decimalSeparator: known?.decimalSeparator ?? '.',
    thousandsSeparator: known?.thousandsSeparator ?? '',
    date: columnText(known?.columns.date ?? null),
    description: known?.columns.description.map(String) ?? [],
    amountMode: amount?.mode ?? 'signed',
    amount: columnText(amount?.amount ?? null),
    invert: amount?.invert ?? false,
    debit: columnText(amount?.debit ?? null),
    credit: columnText(amount?.credit ?? null),
    indicator: columnText(amount?.indicator ?? null),
    debitValue: amount?.debitValue ?? '',
    creditValue: amount?.creditValue ?? '',
    currency: columnText(known?.columns.currency ?? null),
    balance: columnText(known?.columns.balance ?? null),
    reference: columnText(known?.columns.reference ?? null),
  };
}

/** Adds a description column at the end, or removes it. */
export function toggleDescriptionColumn(form: ImportFormatForm, column: string): ImportFormatForm {
  const description = form.description.includes(column) ? form.description.filter((c) => c !== column) : [...form.description, column];
  return { ...form, description };
}

export type ImportFormatResult =
  | { readonly ok: true; readonly format: ImportFormat }
  | { readonly ok: false; readonly errors: ImportFormatErrors };

/** Checks what is needed to build a format. The API checks everything else. */
export function readImportFormatForm(form: ImportFormatForm): ImportFormatResult {
  const errors: { -readonly [Field in keyof ImportFormatErrors]: ImportFormatErrors[Field] } = {};
  const column = (field: 'date' | 'amount' | 'debit' | 'credit' | 'indicator') => {
    if (form[field] === '') errors[field] = 'Choose a column.';
    return Number(form[field]);
  };
  const optional = (value: string) => (value === '' ? null : Number(value));
  const text = (field: 'debitValue' | 'creditValue') => {
    const value = form[field].trim();
    if (value === '') errors[field] = 'Enter the text used in the file.';
    return value;
  };

  const mode = form.amountMode;
  const amount = {
    mode,
    amount: mode === 'debit_credit' ? null : column('amount'),
    invert: mode === 'signed' && form.invert,
    debit: mode === 'debit_credit' ? column('debit') : null,
    credit: mode === 'debit_credit' ? column('credit') : null,
    indicator: mode === 'amount_indicator' ? column('indicator') : null,
    debitValue: mode === 'amount_indicator' ? text('debitValue') : null,
    creditValue: mode === 'amount_indicator' ? text('creditValue') : null,
  };
  const date = column('date');
  if (form.description.length === 0) errors.description = 'Choose at least one column.';
  if (form.dateFormat === '') errors.dateFormat = 'Choose how dates are written.';
  if (!/^\d{1,3}$/.test(form.skipLines.trim())) errors.skipLines = 'Enter a number, such as 0.';
  if (form.thousandsSeparator === form.decimalSeparator) errors.thousandsSeparator = 'This must be different from the decimal separator.';

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    format: {
      encoding: form.encoding,
      delimiter: form.delimiter,
      quote: form.quote,
      skipLines: Number(form.skipLines),
      hasHeader: form.hasHeader,
      dateFormat: form.dateFormat,
      decimalSeparator: form.decimalSeparator,
      thousandsSeparator: form.thousandsSeparator || null,
      columns: {
        date,
        description: form.description.map(Number),
        amount,
        currency: optional(form.currency),
        balance: optional(form.balance),
        reference: optional(form.reference),
      },
    },
  };
}

const columnsWithoutSample = 20;
const sampleLength = 30;

/** The name for a column's heading: its own, or its position. */
export function importColumnName(detected: DetectedFormat, column: number): string {
  return detected.columnNames[column]?.trim() || `Column ${String(column + 1)}`;
}

/** The columns to choose from, each with a value from the file. Without a matching sample, only their positions. */
export function importColumnOptions(form: ImportFormatForm, detected: DetectedFormat | null): Option[] {
  const chosen = [form.date, ...form.description, form.amount, form.debit, form.credit, form.indicator, form.currency, form.balance, form.reference];
  const needed = Math.max(...chosen.map((c) => Number(c) + 1));
  // The sample was split with the detected separator, so it says nothing about the columns for another one.
  if (detected && form.delimiter === detected.delimiter) {
    const width = Math.max(needed, detected.columnNames.length, ...detected.sampleRows.map((r) => r.length));
    return Array.from({ length: width }, (_, i) => {
      const sample = detected.sampleRows.map((r) => r[i]?.trim() ?? '').find((v) => v !== '');
      const short = sample && sample.length > sampleLength ? `${sample.slice(0, sampleLength)}…` : sample;
      return { value: String(i), label: short ? `${importColumnName(detected, i)} (${short})` : importColumnName(detected, i) };
    });
  }

  return Array.from({ length: Math.max(needed, columnsWithoutSample) }, (_, i) => ({ value: String(i), label: `Column ${String(i + 1)}` }));
}

/**
 * The API's reasons for refusing a request, from its field errors or its detail (RFC 9457). Empty if it gave none,
 * so the page should show its own message.
 */
export function problemMessages(problem: unknown): string[] {
  const { errors, detail } = (problem ?? {}) as { errors?: Record<string, unknown>; detail?: unknown };
  const messages = Object.values(errors ?? {}).flat().filter((m) => typeof m === 'string');
  return messages.length > 0 ? messages : typeof detail === 'string' ? [detail] : [];
}

export interface ImportCounts {
  readonly transactions: number;
  readonly duplicates: number;
  readonly unreadable: number;
}

/** "1 row", "2 rows", "1,234 rows". */
export function count(number: number, one: string, many = `${one}s`): string {
  return `${number.toLocaleString('en-AU')} ${number === 1 ? one : many}`;
}

/** One line for each thing the admin should know about what was found. */
export function importSummary(counts: ImportCounts, status: ImportStatus): string[] {
  const lines = [`${count(counts.transactions, 'transaction')} ${status === 'ready_for_review' ? 'to import' : 'imported'}`];
  if (counts.duplicates > 0) lines.push(`${count(counts.duplicates, 'duplicate')} left out`);
  if (counts.unreadable > 0) lines.push(`${count(counts.unreadable, 'row')} couldn't be read`);
  return lines;
}
