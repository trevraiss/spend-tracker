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

  it('lets only the API write and only the importer read, and only under imports/', () => {
    const touching = identityStatements(s).filter(
      ({ statement }) => statement.Effect === 'Allow' && /"Imports[0-9A-F]{8}"/.test(JSON.stringify(statement.Resource)),
    );
    const [api, importer, ...others] = touching.sort((a, b) => a.where.localeCompare(b.where));
    expect(others).toEqual([]);
    expect(api?.where).toMatch(/^app\/ApiFunctionRole/);
    expect(api?.statement.Action).toBe('s3:PutObject');
    expect(importer?.where).toMatch(/^app\/ImporterRole/);
    // Versions only, so a second upload to the same key can't be read in place of the first.
    expect(importer?.statement.Action).toEqual(['s3:DeleteObjectVersion', 's3:GetObjectVersion']);
    for (const { statement } of touching) expect(JSON.stringify(statement.Resource)).toContain('/imports/*');
  });

  it('starts the importer for files under imports/ in this bucket only', () => {
    expect(importsBucket(s)['NotificationConfiguration']).toEqual({ EventBridgeConfiguration: { EventBridgeEnabled: true } });
    const rules = s.resources('AWS::Events::Rule').filter(([where, r]) => where.startsWith('app/') && 'EventPattern' in (r['Properties'] as Json));
    expect(rules).toHaveLength(1);
    const properties = rules[0]?.[1]['Properties'] as Json;
    expect(properties['EventPattern']).toMatchObject({ source: ['aws.s3'], 'detail-type': ['Object Created'], detail: { object: { key: [{ prefix: 'imports/' }] } } });
    expect(JSON.stringify(properties['EventPattern'])).toMatch(/"bucket":\{"name":\[\{"Ref":"Imports[0-9A-F]{8}"\}\]\}/);
    expect(JSON.stringify(properties['Targets'])).toContain('ImporterFunction');
  });

  it('fetches exchange rates on working days, with no other input', () => {
    const rules = s.resources('AWS::Events::Rule').filter(([where, r]) => where.startsWith('app/') && 'ScheduleExpression' in (r['Properties'] as Json));
    expect(rules).toHaveLength(1);
    const properties = rules[0]?.[1]['Properties'] as Json;
    expect(properties['ScheduleExpression']).toBe('cron(30 16 ? * MON-FRI *)');
    expect(properties['Targets']).toEqual([expect.objectContaining({ Input: '{"refreshRates":true}' })]);
  });

  it('lets the API create data keys only through S3', () => {
    const [grant, ...others] = identityStatements(s).filter(
      ({ where, statement }) => where.startsWith('app/ApiFunctionRole') && asArray(statement.Action).includes('kms:GenerateDataKey'),
    );
    expect(others).toEqual([]);
    expect(JSON.stringify(grant?.statement.Condition)).toMatch(/kms:ViaService.*s3\./);
  });
});
