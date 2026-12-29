// SPDX-License-Identifier: AGPL-3.0-only
// SEC-9: no change to access without review (solution design §7.2).
//
// Every IAM policy, trust policy, resource policy and Lambda permission in the synthesised stacks and in
// deploy/aws-setup.yaml must match the reviewed snapshot in reference-policies/. Any difference, including one
// caused by a CDK upgrade, fails until the snapshot is updated in the same PR, so the reviewer sees exactly what
// access changed. To update after reviewing the diff:
//
//   npm run test:update-policies -w infra
//
// In CI (CI=true) Vitest never writes snapshots, so a missing or stale snapshot always fails there.
// Before cdk deploy, the deploy workflow also sends these documents to IAM Access Analyzer.

import { describe, expect, it } from 'vitest';
import { extractPolicies } from '../../src/policies.ts';
import { loadSetupTemplate } from './setup-template.ts';
import { synth } from './synth.ts';

const snapshot = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

describe('reference policies (SEC-9)', () => {
  const built = synth();

  it.each(Object.entries(built.built.stacks).map(([key, stack]) => [stack.stackName, key] as const))(
    '%s matches its reviewed snapshot',
    async (stackName, key) => {
      const template = built.templates[key as keyof typeof built.templates].toJSON();
      const policies = extractPolicies(template as Parameters<typeof extractPolicies>[0]);
      await expect(snapshot(policies)).toMatchFileSnapshot(`reference-policies/${stackName}.json`);
    },
  );

  it('deploy/aws-setup.yaml matches its reviewed snapshot', async () => {
    const policies = extractPolicies(loadSetupTemplate() as Parameters<typeof extractPolicies>[0]);
    await expect(snapshot(policies)).toMatchFileSnapshot('reference-policies/aws-setup.json');
  });

  it('finds the policies it should, so an empty snapshot cannot pass', () => {
    const all = Object.values(built.templates).flatMap((t) =>
      extractPolicies(t.toJSON() as Parameters<typeof extractPolicies>[0]),
    );
    const types = new Set(all.map((p) => p.resourceType));
    for (const type of ['AWS::IAM::Role', 'AWS::IAM::Policy', 'AWS::KMS::Key', 'AWS::S3::BucketPolicy', 'AWS::Lambda::Permission']) {
      expect(types).toContain(type);
    }
    expect(all.filter((p) => p.policyType.kind === 'identity').length).toBeGreaterThan(3);
  });
});
