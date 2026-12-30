// SPDX-License-Identifier: AGPL-3.0-only
// SEC-9, deploy stage: the Access Analyzer step resolves CloudFormation intrinsics, sends the right documents to
// the right checks, blocks only on what should block, and no app role grants a forbidden action. AWS is never
// called here: the analyzer is a recording fake.

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareSnapshots,
  forbiddenActions,
  resolve,
  summarise,
  validateTemplates,
  type Analyzer,
  type ResolveContext,
} from '../../src/access-analyzer.ts';
import { extractPolicies } from '../../src/policies.ts';
import { identityStatements, synth, asArray } from './synth.ts';

// One synth for the whole file: synthesising is the slow part.
let cached: ReturnType<typeof synth> | undefined;
const synthOnce = () => (cached ??= synth());

const ctx = (template: ResolveContext['template'] = {}): ResolveContext => ({ account: '111122223333', region: 'ap-southeast-2', stackName: 'S', template });

describe('resolving intrinsics for Access Analyzer', () => {
  const template = {
    Resources: {
      Role: { Type: 'AWS::IAM::Role' },
      Bucket: { Type: 'AWS::S3::Bucket' },
      Topic: { Type: 'AWS::SNS::Topic' },
      Key: { Type: 'AWS::KMS::Key' },
    },
    Parameters: { Env: { Default: 'dev' } },
  };

  it.each<[string, unknown, unknown]>([
    ['pseudo parameters', { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:role/x-${AWS::Region}' }, 'arn:aws:iam::111122223333:role/x-ap-southeast-2'],
    ['Ref to a role (its name)', { Ref: 'Role' }, 'placeholder-role'],
    ['Ref to a topic (its ARN)', { Ref: 'Topic' }, 'arn:aws:sns:ap-southeast-2:111122223333:placeholder-topic'],
    ['Ref to a parameter (its default)', { Ref: 'Env' }, 'dev'],
    ['GetAtt Arn of a bucket', { 'Fn::GetAtt': ['Bucket', 'Arn'] }, 'arn:aws:s3:::placeholder-bucket'],
    ['GetAtt Arn of a key', { 'Fn::GetAtt': ['Key', 'Arn'] }, 'arn:aws:kms:ap-southeast-2:111122223333:key/placeholder-key'],
    ['Fn::Join', { 'Fn::Join': ['', [{ 'Fn::GetAtt': ['Bucket', 'Arn'] }, '/*']] }, 'arn:aws:s3:::placeholder-bucket/*'],
    ['Fn::Sub with a GetAtt and a variable', { 'Fn::Sub': ['${Bucket.Arn}/${Prefix}*', { Prefix: 'imports/' }] }, 'arn:aws:s3:::placeholder-bucket/imports/*'],
    ['Fn::Sub escapes', { 'Fn::Sub': '${!Literal}' }, '${Literal}'],
    ['Fn::Select over Fn::Split', { 'Fn::Select': [1, { 'Fn::Split': ['/', 'a/b/c'] }] }, 'b'],
    ['Fn::ImportValue', { 'Fn::ImportValue': 'SpendTracker-dev-Keys:ExportsOutputFnGetAttDataKey' }, 'placeholder-import-spendtracker-dev-keys:exportsoutputfngetattdatakey'],
    ['AWS::NoValue is dropped', { a: 1, b: { Ref: 'AWS::NoValue' } }, { a: 1 }],
  ])('resolves %s', (_name, input, output) => {
    expect(resolve(input as never, ctx(template))).toEqual(output);
  });

  it('resolves an import through the stack that exports it', () => {
    const templates = {
      Keys: { Resources: { Key: { Type: 'AWS::KMS::Key' } }, Outputs: { Out: { Value: { 'Fn::GetAtt': ['Key', 'Arn'] }, Export: { Name: 'Keys:Arn' } } } },
      Data: { Resources: { Login: { Type: 'AWS::SecretsManager::Secret' } }, Outputs: { Out: { Value: { Ref: 'Login' }, Export: { Name: 'Data:Login' } } } },
    };
    const at = (name: string) => resolve({ 'Fn::ImportValue': name }, { ...ctx(), templates });
    expect(at('Keys:Arn')).toBe('arn:aws:kms:ap-southeast-2:111122223333:key/placeholder-key');
    expect(at('Data:Login')).toBe('arn:aws:secretsmanager:ap-southeast-2:111122223333:secret:placeholder-login');
  });

  it('leaves no intrinsic in any policy of the real stacks', () => {
    const s = synthOnce();
    let checked = 0;
    for (const [name, t] of Object.entries(s.templates)) {
      const json = t.toJSON() as ResolveContext['template'];
      for (const policy of extractPolicies(json as never)) {
        const resolved = JSON.stringify(resolve(policy.document, { ...ctx(json), stackName: name }));
        expect(resolved, `${name}/${policy.id}`).not.toMatch(/"(Ref|Fn::[A-Za-z]+)"/);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe('the Access Analyzer step', () => {
  const recording = (responses: Partial<Record<string, Record<string, unknown>>> = {}) => {
    const calls: Array<{ operation: string; args: Record<string, string> }> = [];
    const analyze: Analyzer = (operation, args) => {
      calls.push({ operation, args });
      return (responses[operation] ?? (operation === 'validate-policy' ? { findings: [] } : { result: 'PASS' })) as never;
    };
    return { calls, analyze };
  };
  const templates = () => Object.fromEntries(Object.entries(synthOnce().templates).map(([k, t]) => [k, t.toJSON() as never]));

  it('validates every identity and resource policy, and checks every identity policy for forbidden actions', () => {
    const { calls, analyze } = recording();
    expect(validateTemplates(templates(), 'ap-southeast-2', analyze)).toEqual([]);
    const validate = calls.filter((c) => c.operation === 'validate-policy');
    const notGranted = calls.filter((c) => c.operation === 'check-access-not-granted');
    expect(validate.length).toBeGreaterThan(notGranted.length);
    expect(notGranted.length).toBeGreaterThan(0);
    for (const c of notGranted) {
      expect(c.args['policy-type']).toBe('IDENTITY_POLICY');
      expect(JSON.parse(c.args['access']!)).toEqual([{ actions: [...forbiddenActions] }]);
    }
    for (const c of validate) {
      expect(c.args['policy-document']).not.toMatch(/"(Ref|Fn::[A-Za-z]+)"/);
      const type = c.args['validate-policy-resource-type'];
      if (type) expect(['AWS::S3::Bucket', 'AWS::IAM::AssumeRolePolicyDocument']).toContain(type);
    }
  });

  it('sends only "*" or a valid ARN as each Resource, since Access Analyzer rejects anything else', () => {
    const { calls, analyze } = recording();
    validateTemplates(templates(), 'ap-southeast-2', analyze);
    const resources = calls
      .filter((c) => c.operation === 'validate-policy')
      .flatMap((c) => asArray((JSON.parse(c.args['policy-document']!) as { Statement: unknown }).Statement))
      .flatMap((statement) => asArray((statement as { Resource?: unknown }).Resource));
    expect(resources.length).toBeGreaterThan(10);
    for (const r of resources) expect(r).toMatch(/^(\*|arn:aws:[a-z0-9-]+:[a-z0-9-]*:(\d{12})?:.+)$/);
  });

  it('blocks on errors, security warnings and forbidden grants, and only reports plain warnings', () => {
    const { analyze } = recording({
      'validate-policy': { findings: [{ findingType: 'SECURITY_WARNING', issueCode: 'PASS_ROLE_WITH_STAR_IN_RESOURCE', findingDetails: 'x' }, { findingType: 'WARNING', issueCode: 'W', findingDetails: 'y' }, { findingType: 'SUGGESTION', issueCode: 'S', findingDetails: 'z' }] },
      'check-access-not-granted': { result: 'FAIL', message: 'grants iam:PassRole' },
    });
    const findings = validateTemplates(templates(), 'ap-southeast-2', analyze);
    expect(findings.some((f) => f.check === 'validate-policy' && f.blocking)).toBe(true);
    expect(findings.some((f) => f.check === 'validate-policy' && !f.blocking)).toBe(true);
    expect(findings.some((f) => f.message.includes('SUGGESTION'))).toBe(false);
    expect(findings.some((f) => f.check === 'check-access-not-granted' && f.blocking)).toBe(true);
    expect(summarise(findings, undefined).ok).toBe(false);
  });

  it('reports widenings since the previous deploy without blocking', () => {
    const doc = (actions: string[]) => [{ id: 'Role/inline/api', resourceType: 'AWS::IAM::Role', policyType: { kind: 'identity' }, document: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: actions, Resource: '*' }] } }];
    const previous = { 'S.json': JSON.stringify(doc(['s3:GetObject'])) };
    const current = { 'S.json': JSON.stringify([...doc(['s3:GetObject', 's3:PutObject']), { ...doc([])[0], id: 'Other/inline/x' }]) };
    const { calls, analyze } = recording({ 'check-no-new-access': { result: 'FAIL', message: 'grants s3:PutObject' } });
    const findings = compareSnapshots(previous, current, analyze);
    expect(calls.map((c) => c.operation)).toEqual(['check-no-new-access']);
    expect(findings.map((f) => [f.where, f.blocking])).toEqual([['S/Role/inline/api', false], ['S/Other/inline/x', false]]);
    expect(summarise(findings, 'v0.1.0')).toMatchObject({ ok: true });
    expect(compareSnapshots(previous, previous, analyze)).toEqual([]);
  });

  it('reports a policy it cannot compare instead of failing the deploy', () => {
    const snapshot = (action: string) => ({ 'S.json': JSON.stringify([{ id: 'P', resourceType: 'AWS::IAM::Policy', policyType: { kind: 'identity' }, document: { Statement: [{ Effect: 'Allow', Action: action, Resource: { Ref: 'Gone' } }] } }]) });
    const findings = compareSnapshots(snapshot('s3:GetObject'), snapshot('s3:PutObject'), () => {
      throw new Error('ValidationException');
    });
    expect(findings).toMatchObject([{ where: 'S/P', blocking: false }]);
  });

  it('can compare the committed reference policies', () => {
    const dir = new URL('./reference-policies/', import.meta.url);
    const snapshots = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
    const { calls, analyze } = recording();
    expect(compareSnapshots(snapshots, snapshots, analyze)).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('forbidden actions (offline mirror of check-access-not-granted)', () => {
  it('no app role grants a forbidden action, even through a wildcard', () => {
    const covers = (pattern: string, action: string) =>
      new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i').test(action);
    for (const { where, statement } of identityStatements(synthOnce())) {
      if (statement.Effect !== 'Allow') continue;
      for (const pattern of asArray(statement.Action).map(String)) {
        const hits = forbiddenActions.filter((a) => covers(pattern, a));
        expect(hits, `${where} allows ${pattern}`).toEqual([]);
      }
    }
  });
});
