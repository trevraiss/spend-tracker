// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { formatBaseAmount, formatMoney, isCurrencyCode, shortCommit } from './index';

describe('formatMoney', () => {
  it('formats AUD and EUR the same way in both apps', () => {
    expect(formatMoney(-12.5, 'AUD')).toBe('-$12.50');
    expect(formatMoney(1234.56, 'EUR')).toBe('€1,234.56');
  });

  it('rejects anything that is not a currency code', () => {
    expect(() => formatMoney(1, 'aud')).toThrow(RangeError);
    expect(() => formatMoney(1, 'AUDD')).toThrow(RangeError);
  });
});

describe('formatBaseAmount', () => {
  it.each([
    ['EUR', -4.625, '≈ -$4.63 AUD'],
    ['USD', 1000, '≈ $1,000.00 AUD'],
    ['VND', null, 'No exchange rate'],
    ['AUD', 10, undefined],
    ['AUD', null, undefined],
  ])('describes a transaction in %s', (currency, baseAmount, expected) => expect(formatBaseAmount({ currency, baseAmount }, 'AUD')).toBe(expected));
});

describe('isCurrencyCode', () => {
  it.each(['AUD', 'EUR'])('accepts %s', (code) => expect(isCurrencyCode(code)).toBe(true));
  it.each(['', 'A', 'eur', 'EU1', 'EURO'])('rejects %j', (code) => expect(isCurrencyCode(code)).toBe(false));
});

describe('shortCommit', () => {
  it('shortens full SHAs and leaves "local" alone', () => {
    expect(shortCommit('0123456789abcdef0123456789abcdef01234567')).toBe('0123456');
    expect(shortCommit('local')).toBe('local');
  });
});
