// SPDX-License-Identifier: AGPL-3.0-only
// IAM Access Analyzer checks, run by deploy.yml after cdk synth and before cdk deploy (solution design §7.2, SEC-9).
//
//   node infra/src/access-analyzer.ts --templates infra/cdk.out --region <region> [--previous-ref <git-ref>]
//
// 1. validate-policy on every policy document in the templates being deployed: ERROR or SECURITY_WARNING fails.
// 2. check-access-not-granted on every identity policy against `forbiddenActions` below: any grant fails.
// 3. check-no-new-access on each reference policy (infra/test/security/reference-policies/) against the same
//    policy at --previous-ref (the release or commit deployed before): widenings are reported, not blocking,
//    in the job summary, where the prod reviewer sees them before approving.
//
// The templates hold CloudFormation intrinsics (Ref, Fn::Join, ...). Access Analyzer needs plain JSON, so they
// are resolved with placeholder values first, the same approach as AWS's cfn-policy-validator. The checks
// only read the documents sent to them, and the deploy role may call only these three APIs.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPolicies, type ExtractedPolicy } from './policies.ts';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
interface Template {
  Resources?: Record<string, { Type: string; Properties?: JsonObject }>;
  Parameters?: Record<string, { Default?: Json }>;
  Outputs?: Record<string, { Value?: Json; Export?: { Name?: Json } }>;
}

/** No app role may ever be granted these (SEC-9). Checked by Access Analyzer before every deploy. */
export const forbiddenActions = [
  'iam:CreateUser',
  'iam:CreateAccessKey',
  'iam:CreateLoginProfile',
  'iam:CreateRole',
  'iam:PassRole',
  'iam:PutRolePolicy',
  'iam:AttachRolePolicy',
  'iam:UpdateAssumeRolePolicy',
  'iam:PutRolePermissionsBoundary',
  'iam:DeleteRolePermissionsBoundary',
  'sts:AssumeRole',
  'organizations:LeaveOrganization',
  'kms:ScheduleKeyDeletion',
  'kms:PutKeyPolicy',
  'kms:DisableKey',
  'cloudtrail:StopLogging',
  'cloudtrail:DeleteTrail',
  'rds:DeleteDBCluster',
  'rds:ModifyDBCluster',
  's3:DeleteBucket',
  's3:PutBucketPolicy',
  'secretsmanager:DeleteSecret',
  'secretsmanager:PutResourcePolicy',
  'cognito-idp:DeleteUserPool',
  'logs:DeleteLogGroup',
] as const;

/** Resource types validate-policy accepts for --validate-policy-resource-type; others are validated generically. */
const validateResourceTypes = new Set(['AWS::S3::Bucket', 'AWS::S3::AccessPoint', 'AWS::IAM::AssumeRolePolicyDocument', 'AWS::DynamoDB::Table']);

export interface ResolveContext {
  readonly account: string;
  readonly region: string;
  readonly stackName: string;
  readonly template: Template;
  /** Every template in the deploy, so Fn::ImportValue resolves to what the exporting stack exports. */
  readonly templates?: Readonly<Record<string, Template>>;
}

const placeholder = (logicalId: string) => `placeholder-${logicalId.toLowerCase()}`;

function arnFor(ctx: ResolveContext, logicalId: string): string {
  const type = ctx.template.Resources?.[logicalId]?.Type ?? 'AWS::Unknown::Resource';
  const [, service = 'unknown', kind = 'resource'] = type.split('::');
  const { account: a, region: r } = ctx;
  const name = placeholder(logicalId);
  switch (type) {
    case 'AWS::IAM::Role':
      return `arn:aws:iam::${a}:role/${name}`;
    case 'AWS::IAM::ManagedPolicy':
      return `arn:aws:iam::${a}:policy/${name}`;
    case 'AWS::S3::Bucket':
      return `arn:aws:s3:::${name}`;
    case 'AWS::Lambda::Function':
      return `arn:aws:lambda:${r}:${a}:function:${name}`;
    case 'AWS::KMS::Key':
      return `arn:aws:kms:${r}:${a}:key/${name}`;
    case 'AWS::Logs::LogGroup':
      return `arn:aws:logs:${r}:${a}:log-group:${name}:*`;
    case 'AWS::RDS::DBCluster':
      return `arn:aws:rds:${r}:${a}:cluster:${name}`;
    case 'AWS::SecretsManager::Secret':
    case 'AWS::SecretsManager::SecretTargetAttachment':
      return `arn:aws:secretsmanager:${r}:${a}:secret:${name}`;
    case 'AWS::SNS::Topic':
      return `arn:aws:sns:${r}:${a}:${name}`;
    case 'AWS::CloudFront::Distribution':
      return `arn:aws:cloudfront::${a}:distribution/${name}`;
    case 'AWS::Cognito::UserPool':
      return `arn:aws:cognito-idp:${r}:${a}:userpool/${name}`;
    case 'AWS::ApiGatewayV2::Api':
      return `arn:aws:apigateway:${r}::/apis/${name}`;
    default:
      return `arn:aws:${service.toLowerCase()}:${r}:${a}:${kind.toLowerCase()}/${name}`;
  }
}

/** Types whose `Ref` is an ARN. For a secret's target attachment it's the ARN of the secret. */
const refIsArn = new Set([
  'AWS::IAM::ManagedPolicy',
  'AWS::SNS::Topic',
  'AWS::SecretsManager::Secret',
  'AWS::SecretsManager::SecretTargetAttachment',
]);

/** What `Ref` returns: an ARN for the types where CloudFormation returns one, otherwise a name or ID. */
function ref(ctx: ResolveContext, name: string): Json | undefined {
  switch (name) {
    case 'AWS::AccountId':
      return ctx.account;
    case 'AWS::Region':
      return ctx.region;
    case 'AWS::Partition':
      return 'aws';
    case 'AWS::URLSuffix':
      return 'amazonaws.com';
    case 'AWS::StackName':
      return ctx.stackName;
    case 'AWS::NoValue':
      return undefined;
  }
  const param = ctx.template.Parameters?.[name];
  if (param) return param.Default ?? placeholder(name);
  const type = ctx.template.Resources?.[name]?.Type;
  if (type && refIsArn.has(type)) return arnFor(ctx, name);
  return placeholder(name);
}

function getAtt(ctx: ResolveContext, logicalId: string, attribute: string): string {
  return attribute === 'Arn' || attribute.endsWith('.Arn') ? arnFor(ctx, logicalId) : `${placeholder(logicalId)}-${attribute.toLowerCase()}`;
}

/**
 * The value another stack exports under this name. Resolving it there keeps ARNs valid: Access Analyzer rejects
 * a policy whose Resource isn't an ARN.
 */
function imported(ctx: ResolveContext, name: string): Json | undefined {
  for (const [stackName, template] of Object.entries(ctx.templates ?? {})) {
    for (const output of Object.values(template.Outputs ?? {})) {
      if (output.Export?.Name === name && output.Value !== undefined) return resolve(output.Value, { ...ctx, stackName, template });
    }
  }
  return placeholder(`import-${name}`);
}

/** Replaces CloudFormation intrinsics with placeholder values; returns undefined for AWS::NoValue. */
export function resolve(value: Json, ctx: ResolveContext): Json | undefined {
  if (Array.isArray(value)) return value.map((v) => resolve(v, ctx)).filter((v): v is Json => v !== undefined);
  if (value === null || typeof value !== 'object') return value;
  const keys = Object.keys(value);
  if (keys.length === 1) {
    const [key] = keys as [string];
    const arg = value[key] as Json;
    const str = (v: Json) => String(resolve(v, ctx) ?? '');
    switch (key) {
      case 'Ref':
        return ref(ctx, String(arg));
      case 'Fn::GetAtt': {
        const [id, attr] = Array.isArray(arg) ? arg.map(String) : String(arg).split(/\.(.*)/s);
        return getAtt(ctx, id ?? '', attr ?? '');
      }
      case 'Fn::Join': {
        const [sep, list] = arg as [string, Json[]];
        return (resolve(list, ctx) as Json[]).map(String).join(sep);
      }
      case 'Fn::Sub': {
        const [text, vars] = (Array.isArray(arg) ? arg : [arg, {}]) as [string, JsonObject];
        return text.replace(/\$\{([^}]+)\}/g, (whole, name: string) => {
          if (name.startsWith('!')) return `\${${name.slice(1)}}`;
          if (name in vars) return str(vars[name]!);
          const [id, attr] = name.split(/\.(.*)/s) as [string, string | undefined];
          return attr ? getAtt(ctx, id, attr) : String(ref(ctx, id) ?? whole);
        });
      }
      case 'Fn::Select': {
        const [index, list] = arg as [Json, Json];
        const items = resolve(list, ctx);
        return Array.isArray(items) ? (items[Number(resolve(index, ctx))] ?? '') : placeholder('select');
      }
      case 'Fn::Split': {
        const [sep, text] = arg as [string, Json];
        return str(text).split(sep);
      }
      case 'Fn::ImportValue':
        return imported(ctx, str(arg));
      case 'Fn::If': {
        const [, whenTrue] = arg as [string, Json, Json];
        return resolve(whenTrue, ctx);
      }
    }
  }
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(value)) {
    const resolved = resolve(v, ctx);
    if (resolved !== undefined) out[k] = resolved;
  }
  return out;
}

export interface Finding {
  readonly where: string;
  readonly check: 'validate-policy' | 'check-access-not-granted' | 'check-no-new-access';
  readonly blocking: boolean;
  readonly message: string;
}

/** Runs one Access Analyzer API call and returns its parsed JSON output. Injected so tests don't call AWS. */
export type Analyzer = (operation: string, args: Record<string, string>) => JsonObject;

export const awsCliAnalyzer =
  (region: string): Analyzer =>
  (operation, args) => {
    const flags = Object.entries(args).flatMap(([k, v]) => [`--${k}`, v]);
    const out = execFileSync('aws', ['accessanalyzer', operation, ...flags, '--region', region, '--output', 'json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    return JSON.parse(out) as JsonObject;
  };

const policyType = (p: ExtractedPolicy) => (p.policyType.kind === 'identity' ? 'IDENTITY_POLICY' : 'RESOURCE_POLICY');

export function validateTemplates(templates: Record<string, Template>, region: string, analyze: Analyzer): Finding[] {
  const findings: Finding[] = [];
  for (const [stackName, template] of Object.entries(templates)) {
    const ctx: ResolveContext = { account: '111122223333', region, stackName, template, templates };
    for (const policy of extractPolicies(template)) {
      if (policy.policyType.kind === 'other') continue;
      const where = `${stackName}/${policy.id}`;
      const document = JSON.stringify(resolve(policy.document, ctx));
      const args: Record<string, string> = { 'policy-type': policyType(policy), 'policy-document': document };
      if (policy.policyType.kind === 'resource' && validateResourceTypes.has(policy.policyType.validateAs)) {
        args['validate-policy-resource-type'] = policy.policyType.validateAs;
      }
      for (const f of (analyze('validate-policy', args)['findings'] as JsonObject[] | undefined) ?? []) {
        const type = String(f['findingType']);
        if (type === 'ERROR' || type === 'SECURITY_WARNING' || type === 'WARNING') {
          findings.push({
            where,
            check: 'validate-policy',
            blocking: type !== 'WARNING',
            message: `${type} ${String(f['issueCode'])}: ${String(f['findingDetails'])}`,
          });
        }
      }
      if (policy.policyType.kind === 'identity') {
        const result = analyze('check-access-not-granted', {
          'policy-type': 'IDENTITY_POLICY',
          'policy-document': document,
          access: JSON.stringify([{ actions: forbiddenActions }]),
        });
        if (result['result'] !== 'PASS') {
          findings.push({ where, check: 'check-access-not-granted', blocking: true, message: String(result['message'] ?? 'grants a forbidden action') });
        }
      }
    }
  }
  return findings;
}

/**
 * Compares reference-policy snapshots: `previous` and `current` map snapshot file names to their JSON text, and
 * `templates` are those being deployed, used to resolve references. This only reports, so a policy that Access
 * Analyzer can't compare (e.g. one referring to a resource that no longer exists) is a finding, not a failure.
 */
export function compareSnapshots(
  previous: Record<string, string>,
  current: Record<string, string>,
  analyze: Analyzer,
  templates: Record<string, Template> = {},
): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of Object.entries(current)) {
    const before = new Map((previous[file] ? (JSON.parse(previous[file]) as ExtractedPolicy[]) : []).map((p) => [p.id, p]));
    const stackName = file.replace(/\.json$/, '');
    const ctx: ResolveContext = { account: '111122223333', region: 'us-east-1', stackName, template: templates[stackName] ?? {}, templates };
    for (const policy of JSON.parse(text) as ExtractedPolicy[]) {
      if (policy.policyType.kind === 'other') continue;
      const where = `${stackName}/${policy.id}`;
      const old = before.get(policy.id);
      if (!old) {
        findings.push({ where, check: 'check-no-new-access', blocking: false, message: 'new policy (nothing to compare with)' });
        continue;
      }
      if (JSON.stringify(old.document) === JSON.stringify(policy.document)) continue;
      let result: JsonObject;
      try {
        result = analyze('check-no-new-access', {
          'policy-type': policyType(policy),
          'new-policy-document': JSON.stringify(resolve(policy.document, ctx)),
          'existing-policy-document': JSON.stringify(resolve(old.document, ctx)),
        });
      } catch {
        findings.push({ where, check: 'check-no-new-access', blocking: false, message: 'changed, but Access Analyzer could not compare it; review the snapshot diff' });
        continue;
      }
      if (result['result'] !== 'PASS') {
        findings.push({ where, check: 'check-no-new-access', blocking: false, message: String(result['message'] ?? 'grants new access') });
      }
    }
  }
  return findings;
}

export function summarise(findings: readonly Finding[], previousRef: string | undefined): { ok: boolean; markdown: string } {
  const blocking = findings.filter((f) => f.blocking);
  const rows = findings.map((f) => `| ${f.blocking ? '❌' : '⚠️'} | ${f.check} | \`${f.where}\` | ${f.message.replaceAll('|', '\\|').replaceAll('\n', ' ')} |`);
  const compared = previousRef ? `Access compared with \`${previousRef}\`.` : 'No previous deployment to compare access with.';
  return {
    ok: blocking.length === 0,
    markdown: [
      `### IAM Access Analyzer: ${blocking.length === 0 ? 'passed' : 'FAILED'}`,
      '',
      compared,
      '',
      findings.length === 0 ? 'No findings.' : `| | Check | Policy | Finding |\n|---|---|---|---|\n${rows.join('\n')}`,
      '',
    ].join('\n'),
  };
}

function readTemplates(dir: string): Record<string, Template> {
  return Object.fromEntries(
    readdirSync(dir)
      .filter((f) => f.endsWith('.template.json'))
      .map((f) => [f.replace(/\.template\.json$/, ''), JSON.parse(readFileSync(join(dir, f), 'utf8')) as Template]),
  );
}

const snapshotDir = 'infra/test/security/reference-policies';

function snapshotsAt(ref: string | undefined): Record<string, string> {
  if (ref === undefined) {
    return Object.fromEntries(readdirSync(snapshotDir).filter((f) => f.endsWith('.json')).map((f) => [f, readFileSync(join(snapshotDir, f), 'utf8')]));
  }
  const listing = execFileSync('git', ['ls-tree', '--name-only', ref, `${snapshotDir}/`], { encoding: 'utf8' });
  return Object.fromEntries(
    listing
      .split('\n')
      .filter((p) => p.endsWith('.json'))
      .map((p) => [p.split('/').pop()!, execFileSync('git', ['show', `${ref}:${p}`], { encoding: 'utf8' })]),
  );
}

function main(args: string[]): void {
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const templatesDir = opt('templates');
  const region = opt('region');
  // An empty ref, or the all-zero SHA GitHub reports for a branch's first push, means nothing to compare with.
  const given = opt('previous-ref');
  const previousRef = given && !/^0+$/.test(given) ? given : undefined;
  if (!templatesDir || !region) throw new Error('usage: access-analyzer.ts --templates <cdk.out> --region <region> [--previous-ref <ref>]');
  const templates = readTemplates(templatesDir);
  if (Object.keys(templates).length === 0) throw new Error(`no templates in ${templatesDir}`);
  const analyze = awsCliAnalyzer(region);
  const findings = validateTemplates(templates, region, analyze);
  if (previousRef) {
    let previous: Record<string, string> | undefined;
    try {
      previous = snapshotsAt(previousRef);
    } catch {
      findings.push({ where: previousRef, check: 'check-no-new-access', blocking: false, message: 'could not read the reference policies at the previous ref; access not compared' });
    }
    if (previous) findings.push(...compareSnapshots(previous, snapshotsAt(undefined), analyze, templates));
  }
  const { ok, markdown } = summarise(findings, previousRef);
  console.log(markdown);
  const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
  if (summaryFile) appendFileSync(summaryFile, `${markdown}\n`);
  if (!ok) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
