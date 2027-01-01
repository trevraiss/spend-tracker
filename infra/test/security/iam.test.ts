// SPDX-License-Identifier: AGPL-3.0-only
// SEC-9 (excess IAM permissions), SEC-19b (permissions boundary) and SEC-2d (only this API may invoke the API Lambda).

import { beforeAll, describe, expect, it } from 'vitest';
import { lambdaEnvironment } from '../../../ci/src/smoke-api.ts';
import { importerEnvironment } from '../../../ci/src/smoke-importer.ts';
import { migratorEnvironment } from '../../../ci/src/smoke-migrator.ts';
import { asArray, identityStatements, synth, type Json, type Synth } from './synth.ts';

let s: Synth;
beforeAll(() => {
  s = synth();
});

/** Actions allowed on Resource "*" because the service can't scope them further. Each needs a reason. */
const resourceStarExceptions: Record<string, string> = {
  'cloudfront:CreateInvalidation': 'CDK BucketDeployment; CloudFront invalidation is not scoped by this construct',
  'cloudfront:GetInvalidation': 'CDK BucketDeployment; same as above',
};

const forbiddenActions = [/^\*$/, /^iam:/, /^kms:\*$/, /^s3:\*$/, /^secretsmanager:\*$/, /^rds-data:\*$/, /^sts:/, /^organizations:/];

describe('SEC-19b: permissions boundary', () => {
  it('is on every IAM role, including roles inside CDK-provided constructs', () => {
    const roles = s.resources('AWS::IAM::Role');
    expect(roles.length).toBeGreaterThan(0);
    for (const [where, role] of roles) {
      expect(JSON.stringify((role['Properties'] as Json)['PermissionsBoundary']), where).toContain(':policy/SpendTrackerBoundary');
    }
  });

  it('creates no IAM users, groups or access keys', () => {
    for (const type of ['AWS::IAM::User', 'AWS::IAM::Group', 'AWS::IAM::AccessKey', 'AWS::IAM::ManagedPolicy']) {
      expect(s.resources(type), type).toEqual([]);
    }
  });
});

describe('SEC-9: least privilege', () => {
  it('grants no forbidden or service-wide actions', () => {
    for (const { where, statement } of identityStatements(s)) {
      if (statement.Effect !== 'Allow') continue;
      for (const action of asArray(statement.Action) as string[]) {
        for (const pattern of forbiddenActions) expect(action, `${where}: ${action}`).not.toMatch(pattern);
      }
    }
  });

  it('allows Resource "*" only for documented exceptions', () => {
    for (const { where, statement } of identityStatements(s)) {
      if (statement.Effect !== 'Allow' || !asArray(statement.Resource).includes('*')) continue;
      for (const action of asArray(statement.Action) as string[]) {
        expect(Object.keys(resourceStarExceptions), `${where} allows ${action} on *`).toContain(action);
      }
    }
  });

  it('lets only the API, importer and migrator roles read secrets, and only the migrator the database admin secret', () => {
    const readers = identityStatements(s).filter(
      ({ statement }) => statement.Effect === 'Allow' && asArray(statement.Action).includes('secretsmanager:GetSecretValue'),
    );
    expect(readers).toHaveLength(3);
    const resourcesOf = (role: RegExp) => JSON.stringify(readers.find((r) => role.test(r.where))?.statement.Resource);
    const api = resourcesOf(/^app\/ApiFunctionRole/);
    expect(api).toContain('AppUser');
    expect(api).toContain('OriginVerify');
    expect(api).not.toContain('ClusterSecret');
    const importer = resourcesOf(/^app\/ImporterRole/);
    expect(importer).toContain('AppUser');
    expect(importer).not.toMatch(/OriginVerify|ClusterSecret/);
    const migrator = resourcesOf(/^migrations\/MigratorRole/);
    expect(migrator).toContain('AppUser');
    expect(migrator).toContain('ClusterSecret');
    expect(migrator).not.toContain('OriginVerify');
  });

  it('lets the migrator only run statements on the one cluster and look users up in the one pool', () => {
    const actions = identityStatements(s).filter((r) => r.where.startsWith('migrations/MigratorRole')).flatMap((r) => asArray(r.statement.Action));
    expect(actions.sort()).toEqual([
      'cognito-idp:AdminGetUser',
      'kms:Decrypt',
      'logs:CreateLogStream',
      'logs:PutLogEvents',
      'rds-data:ExecuteStatement',
      'secretsmanager:GetSecretValue',
    ]);
  });

  it('scopes the Data API to the one cluster, and KMS decrypt to Secrets Manager only', () => {
    const api = identityStatements(s).filter((r) => r.where.startsWith('app/ApiFunctionRole')).map((r) => r.statement);
    const dataApi = api.find((st) => asArray(st.Action).includes('rds-data:ExecuteStatement'));
    expect(asArray(dataApi?.Resource)).toHaveLength(1);
    expect(JSON.stringify(dataApi?.Resource)).toContain('Cluster');
    const kms = api.find((st) => asArray(st.Action).includes('kms:Decrypt'));
    expect(asArray(kms?.Action)).toEqual(['kms:Decrypt']);
    expect(JSON.stringify(kms?.Condition)).toContain('kms:ViaService');
  });

  it('makes every bucket deny requests that are not over TLS', () => {
    const buckets = s.resources('AWS::S3::Bucket').map(([where]) => where);
    const policies = s.resources('AWS::S3::BucketPolicy');
    for (const bucket of buckets) {
      const [stack, logicalId] = bucket.split('/');
      const policy = policies.find(
        ([where, p]) => where.startsWith(`${stack}/`) && JSON.stringify((p['Properties'] as Json)['Bucket']).includes(logicalId ?? '-'),
      );
      expect(policy, `${bucket} has no bucket policy`).toBeDefined();
      const statements = asArray(((policy?.[1]['Properties'] as Json)['PolicyDocument'] as Json)['Statement']) as Json[];
      expect(
        statements.some((st) => st['Effect'] === 'Deny' && JSON.stringify(st['Condition']).includes('"aws:SecureTransport":"false"')),
        `${bucket} does not deny insecure transport`,
      ).toBe(true);
    }
  });

  it('blocks all public access on every bucket', () => {
    for (const [where, bucket] of s.resources('AWS::S3::Bucket')) {
      expect((bucket['Properties'] as Json)['PublicAccessBlockConfiguration'], where).toEqual({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      });
    }
  });

  it('puts no secret values in Lambda environment variables, only ARNs and names', () => {
    for (const [where, fn] of s.resources('AWS::Lambda::Function')) {
      const vars = (((fn['Properties'] as Json)['Environment'] as Json | undefined)?.['Variables'] ?? {}) as Json;
      for (const [name, value] of Object.entries(vars)) {
        expect(name, where).not.toMatch(/secret$|password|token|key$/i);
        expect(JSON.stringify(value), `${where} ${name}`).not.toContain('resolve:secretsmanager');
      }
    }
  });
});

describe('SEC-2d: API Lambda invocation', () => {
  it.each([
    ['API', 'app/ApiFunction', lambdaEnvironment],
    ['importer', 'app/ImporterFunction', importerEnvironment],
    ['migrator', 'migrations/Migrator', migratorEnvironment],
  ])('gives the %s exactly the settings the build smoke test starts it with', (_name, prefix, tested) => {
    const [, fn] = s.resources('AWS::Lambda::Function').find(([where]) => where.startsWith(prefix)) ?? [];
    const variables = ((fn?.['Properties'] as Json)['Environment'] as Json)['Variables'] as Json;
    expect(Object.keys(variables).sort()).toEqual(Object.keys(tested).sort());
  });

  it.each([
    ['API', 'ApiFunction', 'apigateway.amazonaws.com', /HttpApi/],
    ['importer', 'ImporterFunction', 'events.amazonaws.com', /ImporterFileArrived|ImporterDailyRates/],
  ])('lets one AWS service invoke the %s, from known sources', (_name, target, service, source) => {
    const permissions = Object.values(s.templates.app.findResources('AWS::Lambda::Permission')).map((p) => (p as Json)['Properties'] as Json);
    const entries = permissions.filter((p) => JSON.stringify(p['FunctionName']).includes(`"${target}`));
    expect(entries.length).toBeGreaterThan(0);
    for (const permission of entries) {
      expect(permission['Principal']).toBe(service);
      expect(JSON.stringify(permission['SourceArn'])).toMatch(source);
    }
    expect(permissions.every((p) => /"(ApiFunction|ImporterFunction)/.test(JSON.stringify(p['FunctionName'])))).toBe(true);
  });

  it('lets only the API role invoke a function, and only the importer', () => {
    const [grant, ...others] = identityStatements(s).filter(({ statement }) => (asArray(statement.Action) as string[]).some((a) => a.startsWith('lambda:')));
    expect(others).toEqual([]);
    expect(grant?.where).toMatch(/^app\/ApiFunctionRole/);
    expect(grant?.statement.Action).toBe('lambda:InvokeFunction');
    expect(JSON.stringify(grant?.statement.Resource)).toMatch(/^\{"Fn::GetAtt":\["ImporterFunction[0-9A-F]+","Arn"\]\}$/);
  });

  it('has no function URL', () => {
    expect(s.resources('AWS::Lambda::Url')).toEqual([]);
  });
});
