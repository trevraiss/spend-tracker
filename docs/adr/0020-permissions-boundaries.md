# ADR-0020: Permissions boundaries on every role, with a narrow one for the app

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `deploy/aws-setup.yaml` (`PermissionsBoundary`, `ToolkitBoundary`, `CfnExecutionPolicy`, `PermissionsBoundaryForDeployRoles`), `infra/src/security.ts` (`applyPermissionsBoundary`), `infra/test/security/aws-setup.test.ts`, `infra/test/security/iam.test.ts`
- **Related:** solution design §7.1 (G4), §7.2, §9.1, SEC-19, [ADR-0019](0019-oidc-trust-immutable-ids.md)

## Context

The deploy pipeline must be able to create IAM roles: every Lambda, state machine and CDK custom resource needs one. A pipeline that can create roles with any policy can make itself an administrator. That turns a compromised workflow, dependency or GitHub account into full control of the AWS account (G4).

`cdk bootstrap` gives CloudFormation `AdministratorAccess` by default. It can apply one custom permissions boundary to its own roles, including the CloudFormation execution role. Whatever boundary goes on that role caps everything CloudFormation can create.

## Decision

Four policies, all created by the one-time setup stack and named `SpendTracker*`:

- **`SpendTrackerBoundary`, the app boundary.** The CDK app applies it to every role it creates. It allows only the service actions the app's Lambdas and state machines use (Data API, Secrets Manager reads, the app's KMS, S3 object actions, Bedrock invoke and so on). It denies `iam:*`, `sts:AssumeRole`, `organizations:*`, `account:*`, `sso:*` and `identitystore:*`. An app role can never manage identity, whatever its own policy says.
- **`SpendTrackerToolkitBoundary`, the toolkit boundary.** The Bootstrap workflow passes it to `cdk bootstrap --custom-permissions-boundary` with `--apply-permissions-boundary-to-all-roles`. CloudFormation needs to create every kind of resource, so the app boundary can't go on its execution role. The toolkit boundary follows CDK's example boundary instead: it allows `*`, then denies:
  - creating a role, or setting a boundary, unless the boundary is `SpendTrackerBoundary`. Roles created from inside the toolkit always get the narrow one.
  - IAM users, access keys and login profiles, and removing any boundary
  - changes to any `SpendTracker*` policy or to the GitHub roles
  - `organizations`, `account`, `sso` and `identitystore` actions
- **`SpendTrackerCfnExecution`, the CloudFormation execution policy**, instead of `AdministratorAccess`. It allows the services the app uses. It may create roles, and attach or put policies on them, only for `SpendTracker-*` roles that carry `SpendTrackerBoundary`. `iam:PassRole` has no boundary condition key, so it is limited to `SpendTracker-*` roles and named services. It repeats the toolkit boundary's denials.
- **`SpendTrackerDeployRolesBoundary`** on the two GitHub roles. It denies everything outside CloudFormation, S3, ECR, SSM, IAM, `sts:AssumeRole` and the Access Analyzer policy-check actions, plus identity escalation.

What CloudFormation can do is the intersection of the toolkit boundary and the execution policy. What any app role can do is the intersection of its own policy and the app boundary.

## Alternatives considered

| Option | Why not |
|---|---|
| `AdministratorAccess` for CloudFormation (the CDK default) | Anyone who controls a deploy controls the account |
| The app boundary on every role, including CloudFormation's | CloudFormation couldn't create the app's resources or roles: the app boundary denies `iam:*` |
| Only the CDK example boundary | No narrow cap on the app's runtime roles; a Lambda role could still be given `ec2:*` or `cloudformation:*` |
| An SCP instead of boundaries | Needs AWS Organizations, which deployers may not have. A region SCP is still recommended where Organizations exists |

## Consequences

**Benefits:**
- A deploy can't create an IAM user, an access key or a role without the boundary, and can't loosen or remove a boundary.
- A compromised app Lambda can't manage identity or assume other roles.
- Tests check every role the CDK app creates (SEC-19b) and the setup template's policies (SEC-19a).

**Costs we accept:**
- A new AWS service in the app means editing the app boundary and the execution policy in the setup template. Deployers then update their setup stack, and the release notes call it out.
- CDK's toolkit roles carry the toolkit boundary, so changing it later means updating the `CDKToolkit` stack. The bootstrap role can't change an existing role's boundary, so a boundary change means deleting and re-bootstrapping the toolkit.
- The execution policy uses service-level wildcards (`lambda:*`, `s3:*`, ...). Within those services it is broad. The boundaries, not the execution policy, are what stop escalation.

## Revisit when

- CDK's bootstrap supports separate boundaries for its own roles and for the roles CloudFormation creates.
- IAM adds a boundary condition key to `iam:PassRole`.
- The app needs a service outside the app boundary.
