// SPDX-License-Identifier: AGPL-3.0-only
// Guard-rails applied to the whole app (solution design §7.2, §9.1; SEC-9, SEC-19).

import { CfnParameter, CfnRule, Fn, Stack, Validations } from 'aws-cdk-lib';
import { ManagedPolicy, PermissionsBoundary } from 'aws-cdk-lib/aws-iam';
import type { IConstruct } from 'constructs';
import type { DeployOrigin } from './artifacts.ts';

/** Created by deploy/aws-setup.yaml in each account; CDK bootstrap uses the same name. */
export const permissionsBoundaryName = 'SpendTrackerBoundary';

/** Every IAM role this app creates, including those inside CDK-provided constructs, gets the boundary (G4). */
export function applyPermissionsBoundary(scope: Stack): void {
  PermissionsBoundary.of(scope).apply(
    ManagedPolicy.fromManagedPolicyName(scope, 'SpendTrackerBoundaryPolicy', permissionsBoundaryName),
  );
}

/**
 * Makes a locally synthesised stack impossible to deploy. The DeployOrigin parameter only allows the value baked
 * in at synth, and the rule only passes for "ci", so overriding the parameter can't help either.
 */
export function addDeployGuard(stack: Stack, origin: DeployOrigin): void {
  const param = new CfnParameter(stack, 'DeployOrigin', {
    type: 'String',
    default: origin,
    allowedValues: [origin],
    description: 'Set at synth. Only CI synths with attested artifacts are "ci".',
  });
  new CfnRule(stack, 'OnlyCiDeploys', {
    assertions: [
      {
        assert: Fn.conditionEquals(param.valueAsString, 'ci'),
        assertDescription:
          'This template was synthesised outside CI or without attested artifacts. Deploy through the GitHub Release or main workflow.',
      },
    ],
  });
}

export interface Suppression {
  /**
   * A cdk-nag rule ID, e.g. AwsSolutions-S1, or one finding of a rule, e.g. AwsSolutions-IAM5[Resource::*].
   * Rules that report several findings (IAM4, IAM5) must name the finding, so new wildcards still fail.
   */
  readonly id: string;
  /** Why the finding is acceptable here. Reviewed like code; at least 40 characters. */
  readonly reason: string;
}

export const minimumReasonLength = 40;
const ruleIdPattern = /^AwsSolutions-[A-Z]+[0-9]+(\[[^\]]+\])?$/;
const findingRequired = new Set(['AwsSolutions-IAM4', 'AwsSolutions-IAM5']);

/**
 * The only way this app acknowledges cdk-nag findings (SEC-9). An acknowledgment covers the construct and
 * everything inside it, so attach it to the narrowest construct that owns the finding, never to a stack or the app.
 */
export function suppress(construct: IConstruct, suppressions: readonly Suppression[]): void {
  if (construct instanceof Stack || construct.node.scope === undefined) {
    throw new Error(`Acknowledge cdk-nag findings on a specific construct, not on ${construct.node.path || 'the app'}`);
  }
  for (const s of suppressions) {
    if (!ruleIdPattern.test(s.id)) throw new Error(`Not an exact cdk-nag rule or finding ID: ${s.id}`);
    if (findingRequired.has(s.id)) throw new Error(`${s.id} must name the finding, e.g. ${s.id}[Resource::*]`);
    if (s.reason.trim().length < minimumReasonLength) {
      throw new Error(`Acknowledgment of ${s.id} on ${construct.node.path} needs a reason of at least ${minimumReasonLength} characters`);
    }
  }
  Validations.of(construct).acknowledge(...suppressions.map((s) => ({ id: s.id, reason: s.reason })));
}
