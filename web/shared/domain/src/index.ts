// SPDX-License-Identifier: AGPL-3.0-only

/** ISO 4217 code: three upper-case letters. */
export function isCurrencyCode(value: string): boolean {
  return /^[A-Z]{3}$/.test(value);
}

/**
 * Formats an amount in its own currency, e.g. "-$12.50" (AUD) or "-€12.50" (EUR), so both apps show money
 * identically. Amounts arrive from the API as numbers (DECIMAL(19,4) fits safely below 2^53 cents).
 */
export function formatMoney(amount: number, currency: string, locale = 'en-AU'): string {
  if (!isCurrencyCode(currency)) throw new RangeError(`Not a currency code: ${currency}`);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    signDisplay: 'auto',
  }).format(amount);
}

/**
 * A transaction's amount in the household's base currency, e.g. "≈ -$7.40 AUD", or undefined if it's in that currency
 * already. Names the currency, because several share a symbol.
 */
export function formatBaseAmount(
  transaction: { readonly currency: string; readonly baseAmount: number | null },
  baseCurrency: string,
): string | undefined {
  if (transaction.currency === baseCurrency) return undefined;
  return transaction.baseAmount === null ? 'No exchange rate' : `≈ ${formatMoney(transaction.baseAmount, baseCurrency)} ${baseCurrency}`;
}

/** Shortens a commit SHA for display; "local" builds stay as they are. */
export function shortCommit(commit: string): string {
  return /^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 7) : commit;
}

/** Formats a yyyy-mm-dd date, e.g. "31 Jan 2026". The date has no time zone, so it never shifts by a day. */
export function formatDate(date: string, locale = 'en-AU'): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/** Formats a UTC timestamp in the reader's own time zone, e.g. "31 Jan 2026, 2:05 pm". */
export function formatDateTime(timestamp: string, locale = 'en-AU'): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp));
}

export * from './accounts';
export * from './currencies';
export * from './imports';
export * from './loading';
