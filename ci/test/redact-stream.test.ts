// SPDX-License-Identifier: AGPL-3.0-only
// SEC-18: cdk output is redacted before it reaches the public job log.

import { describe, expect, it } from 'vitest';
import { redactLine } from '../src/redact-stream.ts';

const account = ['1234', '5678', '9012'].join('');

describe('redact-stream (SEC-18)', () => {
  it.each([
    ['SpendTracker-dev-App.SiteUrl = https://d1a2b3c4d5e6f7.cloudfront.net', 'SpendTracker-dev-App.SiteUrl = ***'],
    ['SpendTracker-dev-App.ExportsOutputRefHttpApiF5A9A8A7 = a1b2c3d4e5', 'SpendTracker-dev-App.ExportsOutputRefHttpApiF5A9A8A7 = ***'],
    [`Stack ARN: arn:aws:cloudformation:ap-southeast-2:${account}:stack/SpendTracker-dev-App/x`, 'Stack ARN: ***stack/SpendTracker-dev-App/x'],
    ['issuer https://spend-tracker-dev-1a2b3c4d.auth.ap-southeast-2.amazoncognito.com', 'issuer https://***'],
    ['alarm to owner@gmail.com', 'alarm to ***'],
  ])('redacts %s', (input, output) => {
    expect(redactLine(input)).toBe(output);
  });

  it('leaves ordinary progress lines alone', () => {
    const line = 'SpendTracker-dev-App | 3/12 | 10:01:02 | CREATE_COMPLETE | AWS::Lambda::Function | ApiFunction';
    expect(redactLine(line)).toBe(line);
    expect(redactLine('notify admin@example.com')).toBe('notify admin@example.com');
  });
});
