// SPDX-License-Identifier: AGPL-3.0-only
// SEC-6: the imports bucket and who may write to it. SpendTracker.SecurityTests checks the signed upload form itself.

import { beforeAll, describe, expect, it } from 'vitest';
import { asArray, exampleConfig, identityStatements, prodConfig, synth, type Json, type Synth } from './synth.ts';

let s: Synth;
beforeAll(() => {
  s = synth(exampleConfig({ rawFileRetentionDays: 45 }));
});

const importsBucket = (from: Synth): Json => {
  const found = from.resources('AWS::S3::Bucket').filter(([where]) => where.startsWith('app/Imports'));
  expect(found).toHaveLength(1);
  return found[0]?.[1]['Properties'] as Json;
};

describe('SEC-6: imports bucket', () => {
  it("encrypts every file with the app's data key", () => {
    const [rule] = (importsBucket(s)['BucketEncryption'] as Json)['ServerSideEncryptionConfiguration'] as Json[];
    expect(rule).toMatchObject({ BucketKeyEnabled: true, ServerSideEncryptionByDefault: { SSEAlgorithm: 'aws:kms' } });
    expect(JSON.stringify(rule)).toContain('DataKey');
  });

  it('deletes files after the configured time, and old versions a day later', () => {
    expect((importsBucket(s)['LifecycleConfiguration'] as Json)['Rules']).toEqual([
      expect.objectContaining({ Status: 'Enabled', ExpirationInDays: 45, NoncurrentVersionExpiration: { NoncurrentDays: 1 } }),
    ]);
  });

  it('accepts browser uploads from the deployed site only, plus local development in dev', () => {
    const cors = (from: Synth) => (importsBucket(from)['CorsConfiguration'] as Json)['CorsRules'] as Json[];
    const [dev, ...others] = cors(s);
    expect(others).toEqual([]);
    expect(dev?.['AllowedMethods']).toEqual(['POST']);
    expect(asArray(dev?.['AllowedOrigins'])).toHaveLength(1 + exampleConfig().devServerOrigins.length);

    const [prod] = cors(synth(prodConfig()));
    expect(asArray(prod?.['AllowedOrigins'])).toHaveLength(1);
    expect(JSON.stringify(prod?.['AllowedOrigins'])).toContain('Distribution');
  });

  it('lets only the API write, only under imports/, and lets nothing read yet', () => {
    const touching = identityStatements(s).filter(
      ({ statement }) => statement.Effect === 'Allow' && /"Imports[0-9A-F]{8}"/.test(JSON.stringify(statement.Resource)),
    );
    expect(touching).toHaveLength(1);
    expect(touching[0]?.where).toMatch(/^app\/ApiFunctionRole/);
    expect(touching[0]?.statement.Action).toBe('s3:PutObject');
    expect(JSON.stringify(touching[0]?.statement.Resource)).toContain('/imports/*');
  });

  it('lets the API create data keys only through S3', () => {
    const [grant, ...others] = identityStatements(s).filter(
      ({ where, statement }) => where.startsWith('app/ApiFunctionRole') && asArray(statement.Action).includes('kms:GenerateDataKey'),
    );
    expect(others).toEqual([]);
    expect(JSON.stringify(grant?.statement.Condition)).toMatch(/kms:ViaService.*s3\./);
  });
});
