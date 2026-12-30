// SPDX-License-Identifier: AGPL-3.0-only
// SEC-9: resource policies let an AWS service in only on behalf of this account or trail (confused deputy), and
// CloudTrail has what it needs to create the trail. Access Analyzer blocks a deploy on the same problems.

import { describe, expect, it } from 'vitest';
import { asArray, prodConfig, synth, type Json, type Statement } from './synth.ts';

const policyProperty = { 'AWS::KMS::Key': 'KeyPolicy', 'AWS::S3::BucketPolicy': 'PolicyDocument', 'AWS::SNS::TopicPolicy': 'PolicyDocument' };
/** Condition keys are case-insensitive, and CDK writes AWS:SourceArn for CloudFront. */
const keysOf = (s: Statement) => Object.values(s.Condition ?? {}).flatMap((c) => Object.keys(c as Json).map((k) => k.toLowerCase()));
const isFor = (s: Statement, service: string) => JSON.stringify((s.Principal as Json)['Service'] ?? '').includes(service);

describe.each([
  ['dev', synth()],
  ['prod', synth(prodConfig())],
])('service principals in resource policies (%s)', (environment, s) => {
  const statements = Object.entries(policyProperty).flatMap(([type, property]) =>
    s.resources(type).flatMap(([where, r]) =>
      (asArray(((r['Properties'] as Json)[property] as Json)['Statement']) as Statement[])
        .filter((statement) => statement.Effect === 'Allow' && typeof statement.Principal === 'object' && 'Service' in (statement.Principal as Json))
        .map((statement) => ({ where, type, statement })),
    ),
  );

  it('always name their source', () => {
    expect(statements.length).toBeGreaterThan(4);
    const source = ['aws:sourcearn', 'aws:sourceaccount', 'kms:encryptioncontext:aws:logs:arn'];
    for (const { where, statement } of statements) expect(keysOf(statement).some((k) => source.includes(k)), `${where}: ${JSON.stringify(statement)}`).toBe(true);
  });

  it('give CloudTrail access for this trail only, and never put DescribeKey behind an encryption context', () => {
    const cloudTrail = statements.filter(({ statement }) => isFor(statement, 'cloudtrail'));
    for (const { statement } of cloudTrail) {
      expect(JSON.stringify((statement.Condition?.['StringEquals'] as Json)['aws:SourceArn'])).toContain(`:trail/spend-tracker-${environment}`);
      if (asArray(statement.Action).includes('kms:DescribeKey')) expect(keysOf(statement)).toEqual(['aws:sourcearn']);
    }
    const actions = cloudTrail.flatMap(({ statement }) => asArray(statement.Action)).sort();
    expect(actions).toEqual(['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey*', 's3:GetBucketAcl', 's3:PutObject']);
  });

  it('create the trail under that name, after its bucket policy', () => {
    const [[, trail] = []] = s.resources('AWS::CloudTrail::Trail');
    const policies = s.resources('AWS::S3::BucketPolicy').map(([where]) => where.split('/')[1]);
    expect((trail?.['Properties'] as Json)['TrailName']).toBe(`spend-tracker-${environment}`);
    expect(policies.some((id) => asArray(trail?.['DependsOn']).includes(id))).toBe(true);
  });
});
