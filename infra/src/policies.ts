// SPDX-License-Identifier: AGPL-3.0-only
// Every access-granting document in a CloudFormation template, in a stable order (solution design §7.2, SEC-9).
//
// Used twice:
//   - in PRs, infra/test/security/policies.test.ts compares the result with the reviewed snapshots in
//     infra/test/security/reference-policies/, so any change to access shows up as a diff to review;
//   - in the deploy workflow, each document is sent to IAM Access Analyzer before cdk deploy.

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

/** The Access Analyzer policy type and, for resource policies, the resource type to validate against. */
export type PolicyKind =
  | { kind: 'identity' }
  | { kind: 'resource'; validateAs: string }
  | { kind: 'other' };

export interface ExtractedPolicy {
  /** `<logicalId>` or `<logicalId>/<part>`; unique within a template. */
  readonly id: string;
  readonly resourceType: string;
  readonly policyType: PolicyKind;
  /** The policy document, or for non-document grants (Lambda permissions, role wiring) the relevant properties. */
  readonly document: Json;
}

interface Resource {
  Type: string;
  Properties?: JsonObject;
}

const resourcePolicies: Record<string, { property: string; validateAs: string }> = {
  'AWS::S3::BucketPolicy': { property: 'PolicyDocument', validateAs: 'AWS::S3::Bucket' },
  'AWS::SNS::TopicPolicy': { property: 'PolicyDocument', validateAs: 'AWS::SNS::Topic' },
  'AWS::SQS::QueuePolicy': { property: 'PolicyDocument', validateAs: 'AWS::SQS::Queue' },
  'AWS::KMS::Key': { property: 'KeyPolicy', validateAs: 'AWS::KMS::Key' },
  'AWS::SecretsManager::ResourcePolicy': { property: 'ResourcePolicy', validateAs: 'AWS::SecretsManager::Secret' },
  'AWS::Logs::ResourcePolicy': { property: 'PolicyDocument', validateAs: 'AWS::Logs::ResourcePolicy' },
};

/** Logs resource policies are JSON strings; everything else is already an object. */
const parsed = (value: Json | undefined): Json => {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value) as Json;
  } catch {
    return value;
  }
};

export function extractPolicies(template: { Resources?: Record<string, Resource> }): ExtractedPolicy[] {
  const out: ExtractedPolicy[] = [];
  for (const [logicalId, resource] of Object.entries(template.Resources ?? {})) {
    const props = resource.Properties ?? {};
    const add = (id: string, policyType: PolicyKind, document: Json | undefined) =>
      out.push({ id, resourceType: resource.Type, policyType, document: parsed(document) });

    switch (resource.Type) {
      case 'AWS::IAM::Role': {
        add(`${logicalId}/trust`, { kind: 'resource', validateAs: 'AWS::IAM::AssumeRolePolicyDocument' }, props['AssumeRolePolicyDocument']);
        const inline = (props['Policies'] as JsonObject[] | undefined) ?? [];
        for (const [index, policy] of inline.entries()) {
          add(`${logicalId}/inline/${String(policy['PolicyName'] ?? index)}`, { kind: 'identity' }, policy['PolicyDocument']);
        }
        add(`${logicalId}/attachments`, { kind: 'other' }, {
          ManagedPolicyArns: props['ManagedPolicyArns'] ?? null,
          PermissionsBoundary: props['PermissionsBoundary'] ?? null,
        });
        break;
      }
      case 'AWS::IAM::Policy':
      case 'AWS::IAM::ManagedPolicy':
        add(logicalId, { kind: 'identity' }, props['PolicyDocument']);
        add(`${logicalId}/attachments`, { kind: 'other' }, {
          Roles: props['Roles'] ?? null,
          Users: props['Users'] ?? null,
          Groups: props['Groups'] ?? null,
        });
        break;
      case 'AWS::Lambda::Permission':
        add(logicalId, { kind: 'other' }, props);
        break;
      default: {
        const spec = resourcePolicies[resource.Type];
        if (spec) add(logicalId, { kind: 'resource', validateAs: spec.validateAs }, props[spec.property]);
      }
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
