// SPDX-License-Identifier: AGPL-3.0-only
// SEC-19a: the one-time setup template (deploy/aws-setup.yaml) trusts only this repository's deploy and bootstrap
// workflows, pinned to immutable IDs (ADR-0019), and keeps every role it allows inside a boundary (ADR-0020).
// deploy/guard/aws-setup.guard checks the same properties with cfn-guard. Change both together.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse, type CollectionTag, type ScalarTag } from 'yaml';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Obj = Record<string, Json>;
interface Statement {
  Sid?: string;
  Effect: 'Allow' | 'Deny';
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: Json;
  Principal?: Json;
  Condition?: Record<string, Record<string, Json>>;
}

// CloudFormation short-form tags become their long form, as cfn-lint and cfn-guard read them.
const intrinsics = ['Ref', 'Sub', 'If', 'Equals', 'Not', 'GetAtt', 'Join', 'Select', 'Split', 'And', 'Or', 'Condition'];
const tags = intrinsics.flatMap((name): (ScalarTag | CollectionTag)[] => {
  const key = name === 'Ref' || name === 'Condition' ? name : `Fn::${name}`;
  const resolve = (value: unknown) => ({ [key]: value });
  return [
    { tag: `!${name}`, resolve },
    { tag: `!${name}`, collection: 'seq', resolve: (seq: { toJSON(): unknown }) => resolve(seq.toJSON()) },
    { tag: `!${name}`, collection: 'map', resolve: (map: { toJSON(): unknown }) => resolve(map.toJSON()) },
  ];
});

interface PolicyDocument {
  Statement: Statement[];
}
interface Props {
  ManagedPolicyName?: string;
  PolicyDocument?: PolicyDocument;
  AssumeRolePolicyDocument?: PolicyDocument;
  Policies?: { PolicyDocument: PolicyDocument }[];
  RoleName?: { 'Fn::Sub': string };
  PermissionsBoundary?: Json;
  MaxSessionDuration?: number;
  ClientIdList?: string[];
  ThumbprintList?: string[];
  EventPattern?: Json;
  Targets?: Json;
  KmsMasterKeyId?: Json;
}

const templateUrl = new URL('../../../deploy/aws-setup.yaml', import.meta.url);
const template = parse(readFileSync(templateUrl, 'utf8'), { customTags: tags }) as {
  Parameters: Record<string, { AllowedPattern?: string }>;
  Resources: Record<string, { Type: string; Condition?: string; Properties: Props }>;
};
const resources = template.Resources;
const props = (logicalId: string): Props => {
  const resource = resources[logicalId];
  if (!resource) throw new Error(`no resource ${logicalId}`);
  return resource.Properties;
};
const allowedPattern = (parameter: string) => new RegExp(template.Parameters[parameter]?.AllowedPattern ?? '(?!)');

const asArray = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const statements = (logicalId: string): Statement[] => {
  const doc = props(logicalId).PolicyDocument;
  if (!doc) throw new Error(`${logicalId} has no PolicyDocument`);
  return doc.Statement;
};
const inline = (logicalId: string): Statement[] =>
  (props(logicalId).Policies ?? []).flatMap((p) => p.PolicyDocument.Statement);
const roleIds = Object.keys(resources).filter((id) => resources[id]!.Type === 'AWS::IAM::Role');
const trust = (id: string): Statement[] => props(id).AssumeRolePolicyDocument?.Statement ?? [];
const subValues = (stmt: Statement): string[] => {
  const values = Object.values(stmt.Condition ?? {}).flatMap((op) =>
    asArray(op['token.actions.githubusercontent.com:sub'] as Json),
  );
  return values.flatMap((value) => {
    const v = value as Obj;
    if (typeof v['Fn::Sub'] === 'string') return [v['Fn::Sub']];
    const branches = v['Fn::If'] as [string, Obj, Obj] | undefined;
    if (branches) return [branches[1]['Fn::Sub'] as string, branches[2]['Fn::Sub'] as string];
    throw new Error(`sub must be built with Fn::Sub, found ${JSON.stringify(value)}`);
  });
};
const subOperator = (stmt: Statement): string =>
  Object.entries(stmt.Condition ?? {}).find(([, op]) => 'token.actions.githubusercontent.com:sub' in op)![0];

const pinned =
  /^repository_owner_id:\$\{GitHubOwnerId\}:repository_id:\$\{GitHubRepoId\}:environment:(dev|prod|\$\{Environment\}):job_workflow_ref:\$\{GitHubOwner\}\/\$\{GitHubRepo\}\/\.github\/workflows\/(deploy|bootstrap)\.yml@refs\/(heads\/main|tags\/v\*)$/;

describe('GitHub OIDC trust (SEC-19a, ADR-0019)', () => {
  it('has exactly the deploy and bootstrap roles, both trusting only GitHub web identity', () => {
    expect(roleIds.sort()).toEqual(['BootstrapRole', 'DeployRole']);
    for (const id of roleIds) {
      for (const stmt of trust(id)) {
        expect(stmt.Effect).toBe('Allow');
        expect(stmt.Action).toBe('sts:AssumeRoleWithWebIdentity');
        expect(Object.keys(stmt.Principal as Obj)).toEqual(['Federated']);
        expect(JSON.stringify(stmt.Principal)).toContain('token.actions.githubusercontent.com');
      }
    }
  });

  it.each(roleIds)('%s requires aud = sts.amazonaws.com', (id) => {
    for (const stmt of trust(id)) {
      expect(stmt.Condition?.['StringEquals']?.['token.actions.githubusercontent.com:aud']).toBe('sts.amazonaws.com');
    }
  });

  it.each(roleIds)('%s pins sub to numeric IDs, an environment and one workflow file', (id) => {
    for (const stmt of trust(id)) {
      const subs = subValues(stmt);
      expect(subs.length).toBeGreaterThan(0);
      for (const sub of subs) expect(sub).toMatch(pinned);
    }
  });

  it('lets only deploy.yml use the deploy role: main for dev, v* tags for prod', () => {
    const [stmt] = trust('DeployRole');
    expect(subValues(stmt!)).toEqual([
      expect.stringMatching(/:environment:prod:.*\/deploy\.yml@refs\/tags\/v\*$/),
      expect.stringMatching(/:environment:dev:.*\/deploy\.yml@refs\/heads\/main$/),
    ]);
  });

  it('lets only bootstrap.yml on main use the bootstrap role, with an exact match', () => {
    const [stmt] = trust('BootstrapRole');
    expect(subOperator(stmt!)).toBe('StringEquals');
    expect(subValues(stmt!)).toEqual([expect.stringMatching(/\/bootstrap\.yml@refs\/heads\/main$/)]);
  });

  it('uses a wildcard only for the release tag, never for the owner, repository, environment or workflow', () => {
    for (const id of roleIds) {
      for (const sub of trust(id).flatMap(subValues)) {
        expect(sub.replace(/@refs\/tags\/v\*$/, '')).not.toMatch(/[*?]/);
      }
    }
  });

  it('only accepts numeric owner and repository IDs', () => {
    for (const p of ['GitHubOwnerId', 'GitHubRepoId']) {
      const pattern = allowedPattern(p);
      expect(pattern.source).toBe('^[1-9][0-9]{0,19}$');
      expect(pattern.test('40707796')).toBe(true);
      for (const bad of ['some-owner', '*', '0', '12*', '']) expect(pattern.test(bad)).toBe(false);
    }
  });

  it.each(roleIds)('%s is named per environment, has a boundary and a one-hour session', (id) => {
    const role = props(id);
    expect(role.RoleName?.['Fn::Sub']).toMatch(/^SpendTracker(Deploy|Bootstrap)-\$\{Environment\}$/);
    expect(role.PermissionsBoundary).toEqual({ Ref: 'PermissionsBoundaryForDeployRoles' });
    expect(role.MaxSessionDuration).toBe(3600);
  });

  it('lets the deploy role assume only the CDK bootstrap roles', () => {
    const stmts = inline('DeployRole');
    expect(stmts.map((s) => s.Action)).toEqual(['sts:AssumeRole']);
    for (const r of asArray(stmts[0]!.Resource as Json)) {
      expect((r as Obj)['Fn::Sub']).toMatch(/:role\/cdk-hnb659fds-(deploy|file-publishing|lookup)-role-\$\{AWS::AccountId\}-\*$/);
    }
  });

  it('creates the OIDC provider without thumbprints, for sts.amazonaws.com only', () => {
    const provider = props('GitHubOidcProvider');
    expect(provider.ClientIdList).toEqual(['sts.amazonaws.com']);
    expect(provider.ThumbprintList).toBeUndefined();
  });
});

const actions = (s: Statement) => asArray(s.Action);
const allows = (id: string) => statements(id).filter((s) => s.Effect === 'Allow');
const denies = (id: string) => statements(id).filter((s) => s.Effect === 'Deny');

describe('permissions boundaries (G4, ADR-0020)', () => {
  it('names the policies the CDK app and the Bootstrap workflow expect', () => {
    expect(props('PermissionsBoundary').ManagedPolicyName).toBe('SpendTrackerBoundary');
    expect(props('ToolkitBoundary').ManagedPolicyName).toBe('SpendTrackerToolkitBoundary');
    expect(props('CfnExecutionPolicy').ManagedPolicyName).toBe('SpendTrackerCfnExecution');
  });

  it('never lets an app role do identity or account administration', () => {
    const allowed = allows('PermissionsBoundary').flatMap(actions);
    expect(allowed.filter((a) => a === '*' || /^(iam|organizations|account|sso|identitystore|sts):/.test(a))).toEqual([]);
    expect(denies('PermissionsBoundary').flatMap(actions)).toEqual(
      expect.arrayContaining(['iam:*', 'organizations:*', 'account:*', 'sts:AssumeRole', 'sso:*', 'identitystore:*']),
    );
  });

  it('lets CloudFormation create roles only when they carry the app boundary', () => {
    const roleWriters = ['iam:CreateRole', 'iam:PutRolePolicy', 'iam:AttachRolePolicy', 'iam:PutRolePermissionsBoundary'];
    const allowed = allows('CfnExecutionPolicy');
    expect(allowed.flatMap(actions).filter((a) => a === '*' || a === 'iam:*' || a.startsWith('sts:'))).toEqual([]);
    for (const stmt of allowed.filter((s) => actions(s).some((a) => roleWriters.includes(a)))) {
      expect(stmt.Condition?.['StringEquals']?.['iam:PermissionsBoundary']).toEqual({ Ref: 'PermissionsBoundary' });
      expect((stmt.Resource as Obj)['Fn::Sub']).toMatch(/:role\/SpendTracker-\*$/);
    }
    expect(allowed.flatMap(actions)).not.toContain('iam:PutRolePermissionsBoundary');
  });

  it('scopes PassRole by role name and service, since PassRole has no boundary condition key', () => {
    const pass = allows('CfnExecutionPolicy').filter((s) => actions(s).includes('iam:PassRole'));
    expect(pass).toHaveLength(1);
    expect((pass[0]!.Resource as Obj)['Fn::Sub']).toMatch(/:role\/SpendTracker-\*$/);
    expect(pass[0]!.Condition?.['StringEquals']?.['iam:PassedToService']).toBeDefined();
  });

  it.each(['CfnExecutionPolicy', 'ToolkitBoundary'])('%s protects the guard rails and the deploy roles', (id) => {
    const deny = denies(id);
    const guard = deny.find((s) => s.Sid === 'NoChangesToTheGuardRails')!;
    expect(actions(guard)).toEqual(expect.arrayContaining(['iam:CreatePolicyVersion', 'iam:SetDefaultPolicyVersion']));
    expect(JSON.stringify(guard.Resource)).toContain('policy/SpendTracker*');
    const roles = deny.find((s) => s.Sid === 'NoChangesToTheDeployRoles')!;
    expect(actions(roles)).toEqual(['iam:*']);
    expect(JSON.stringify(roles.Resource)).toMatch(/SpendTrackerDeploy-\*.*SpendTrackerBootstrap-\*/);
    expect(deny.flatMap(actions)).toEqual(
      expect.arrayContaining(['iam:CreateUser', 'iam:CreateAccessKey', 'iam:DeleteRolePermissionsBoundary']),
    );
  });

  it('makes roles created inside the CDK toolkit carry the narrow app boundary, not the toolkit one', () => {
    const stmt = denies('ToolkitBoundary').find((s) => s.Sid === 'NewRolesMustCarryTheAppBoundary')!;
    expect(actions(stmt)).toEqual(['iam:CreateRole', 'iam:PutRolePermissionsBoundary']);
    expect(stmt.Resource).toBe('*');
    expect(stmt.Condition?.['StringNotEquals']?.['iam:PermissionsBoundary']).toEqual({
      'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:policy/SpendTrackerBoundary',
    });
  });

  it('lets the bootstrap role create toolkit roles only with the toolkit boundary', () => {
    const stmts = inline('BootstrapRole');
    const create = stmts.filter((s) => actions(s).includes('iam:CreateRole'));
    expect(create).toHaveLength(1);
    expect(create[0]!.Condition?.['StringEquals']?.['iam:PermissionsBoundary']).toEqual({ Ref: 'ToolkitBoundary' });
    expect((create[0]!.Resource as Obj)['Fn::Sub']).toMatch(/:role\/cdk-hnb659fds-\*$/);
    for (const s of stmts) expect(actions(s)).not.toContain('*');
  });

  it('keeps the deploy and bootstrap roles inside the CDK toolkit services', () => {
    const notActions = asArray(denies('PermissionsBoundaryForDeployRoles').find((s) => s.NotAction)!.NotAction);
    expect(notActions.sort()).toEqual(['cloudformation:*', 'ecr:*', 'iam:*', 's3:*', 'ssm:*', 'sts:AssumeRole']);
    expect(denies('PermissionsBoundaryForDeployRoles').flatMap(actions)).toEqual(
      expect.arrayContaining(['iam:CreateUser', 'iam:PutRolePermissionsBoundary', 'iam:DeleteRolePermissionsBoundary']),
    );
  });
});

describe('deploy alarms (G1, SEC-21)', () => {
  const rules = Object.values(resources).filter((r) => r.Type === 'AWS::Events::Rule');

  it('raises an alarm on every use of either GitHub role', () => {
    const pattern = JSON.stringify(props('RoleAssumedRule').EventPattern);
    expect(pattern).toContain('AssumeRoleWithWebIdentity');
    for (const role of ['DeployRole', 'BootstrapRole']) expect(pattern).toContain(role);
  });

  it('sends every rule to the encrypted alarm topic', () => {
    expect(rules.length).toBeGreaterThanOrEqual(3);
    for (const r of rules) expect(JSON.stringify(r.Properties.Targets)).toContain('"Ref":"AlarmTopic"');
    expect(props('AlarmTopic').KmsMasterKeyId).toEqual({ Ref: 'AlarmTopicKey' });
  });
});
