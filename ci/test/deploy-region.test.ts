// SPDX-License-Identifier: AGPL-3.0-only
// The region reader never repeats the config in its errors (G2).

import { describe, expect, it } from 'vitest';
import { regionFrom } from '../src/deploy-region.ts';

describe('deploy-region', () => {
  it('reads the region', () => {
    expect(regionFrom(JSON.stringify({ region: 'ap-southeast-2', adminEmail: 'admin@example.com' }))).toBe('ap-southeast-2');
    expect(regionFrom(JSON.stringify({ region: 'us-gov-west-1' }))).toBe('us-gov-west-1');
  });

  it.each([
    ['missing', undefined, /not set/],
    ['not JSON', 'secret-value-that-must-not-leak{', /not valid JSON/],
    ['no region', JSON.stringify({ adminEmail: 'x' }), /no valid "region"/],
    ['an injected region', JSON.stringify({ region: 'ap-southeast-2\nevil=1' }), /no valid "region"/],
  ])('rejects a config that is %s, without quoting it', (_name, input, message) => {
    let error: unknown;
    try {
      regionFrom(input);
    } catch (e) {
      error = e;
    }
    expect(String(error)).toMatch(message);
    if (input) expect(String(error)).not.toContain(input.slice(0, 12));
  });
});
