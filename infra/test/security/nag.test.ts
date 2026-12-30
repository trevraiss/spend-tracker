// SPDX-License-Identifier: AGPL-3.0-only
// SEC-9: cdk-nag (AWS Solutions pack) reports nothing unacknowledged, and every acknowledgment is specific and reasoned.

import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Stack, Validations } from 'aws-cdk-lib';
import { Bucket } from 'aws-cdk-lib/aws-s3';
import { AwsSolutionsChecks } from 'cdk-nag';
import type { IConstruct } from 'constructs';
import { beforeAll, describe, expect, it } from 'vitest';
import { minimumReasonLength, suppress } from '../../src/security.ts';
import { prodConfig, synth, type Synth } from './synth.ts';

const srcDir = fileURLToPath(new URL('../../src/', import.meta.url));
let dev: Synth;
beforeAll(() => {
  dev = synth();
});

function acknowledgments(root: IConstruct): Array<{ path: string; id: string; reason: string }> {
  const found: Array<{ path: string; id: string; reason: string }> = [];
  for (const construct of root.node.findAll()) {
    for (const entry of construct.node.metadata) {
      if (entry.type !== Validations.ACKNOWLEDGED_RULES_METADATA_KEY) continue;
      for (const [key, reason] of Object.entries(entry.data as Record<string, string>)) {
        found.push({ path: construct.node.path, id: key.replace(/^annotation::/i, ''), reason: String(reason) });
      }
    }
  }
  return found;
}

/** Rule IDs in cdk-nag's own documentation for the AwsSolutions pack, so renamed or removed rules are caught. */
function awsSolutionsRuleIds(): Set<string> {
  const require = createRequire(import.meta.url);
  const rules = readFileSync(join(dirname(require.resolve('cdk-nag/package.json')), 'RULES.md'), 'utf8');
  return new Set(rules.match(/AwsSolutions-[A-Z]+[0-9]+/g) ?? []);
}

describe('SEC-9: cdk-nag', () => {
  it.each([
    ['dev', () => dev],
    ['prod', () => synth(prodConfig())],
    // Deploys synthesise with the account known, which changes the finding IDs that acknowledgments must match.
    ['dev in a known account', () => synth(undefined, { env: { CDK_DEFAULT_ACCOUNT: '111122223333' } })],
    ['prod in a known account', () => synth(prodConfig(), { env: { CDK_DEFAULT_ACCOUNT: '111122223333' } })],
  ])('reports no unacknowledged findings for %s', (_name, get) => {
    const report = new AwsSolutionsChecks().validateScope(get().built.app);
    expect(report.violations.map((v) => `${v.ruleName}: ${v.violatingResources.map((r) => r.constructPath).join(', ')}`)).toEqual([]);
  });

  it('acknowledges findings only on specific constructs, never on a stack or the app', () => {
    for (const ack of acknowledgments(dev.built.app).filter((a) => a.id.startsWith('AwsSolutions-'))) {
      expect(ack.path.split('/').length, `${ack.id} on ${ack.path}`).toBeGreaterThan(1);
    }
  });

  it('gives every acknowledgment a written reason and an exact, existing rule ID', () => {
    const known = awsSolutionsRuleIds();
    const acks = acknowledgments(dev.built.app).filter((a) => a.id.startsWith('AwsSolutions-'));
    expect(acks.length).toBeGreaterThan(0);
    for (const ack of acks) {
      expect(ack.reason.trim().length, `${ack.id} on ${ack.path}`).toBeGreaterThanOrEqual(minimumReasonLength);
      expect(known, `${ack.id} is not an AwsSolutions rule (renamed or removed?)`).toContain(ack.id.replace(/\[.*$/, ''));
    }
  });

  it('never acknowledges IAM4 or IAM5 wholesale', () => {
    const blanket = acknowledgments(dev.built.app).filter((a) => /^AwsSolutions-IAM[45]$/.test(a.id));
    expect(blanket).toEqual([]);
  });

  it('acknowledges through suppress() only; other acknowledgments are aws-cdk-lib notes for the CloudFormation validator', () => {
    const other = acknowledgments(dev.built.app).filter((a) => !a.id.startsWith('AwsSolutions-'));
    for (const ack of other) expect(ack.id, ack.path).toMatch(/^CloudFormation-Validate::/);
    const sources = readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    const callers = sources.filter((f) => readFileSync(join(srcDir, f), 'utf8').includes('.acknowledge('));
    expect(callers.map((f) => f.replaceAll('\\', '/'))).toEqual(['security.ts']);
  });
});

describe('suppress()', () => {
  const bucket = () => new Bucket(new Stack(), 'B');
  const reason = 'A reason long enough to pass the minimum length rule here.';

  it.each([
    ['a short reason', [{ id: 'AwsSolutions-S1', reason: 'because' }]],
    ['a blanket IAM5', [{ id: 'AwsSolutions-IAM5', reason }]],
    ['a wildcard rule ID', [{ id: 'AwsSolutions-*', reason }]],
    ['a rule from another pack', [{ id: 'HIPAA.Security-S3BucketLoggingEnabled', reason }]],
  ])('rejects %s', (_name, suppressions) => {
    expect(() => suppress(bucket(), suppressions)).toThrow();
  });

  it('refuses to acknowledge on a whole stack', () => {
    expect(() => suppress(new Stack(), [{ id: 'AwsSolutions-S1', reason }])).toThrow(/specific construct/);
  });

  it('accepts a specific finding with a reason', () => {
    expect(() => suppress(bucket(), [{ id: 'AwsSolutions-IAM5[Resource::*]', reason }])).not.toThrow();
  });
});
