# ADR-0017: Deployers use their own fork or template copy, with GitHub OIDC and environment config

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `.github/workflows/` (all deploy paths read `DEPLOY_CONFIG` and the role ARNs from the GitHub environment), `deploy/aws-setup.yaml`, `ci/src/deploy-region.ts`
- **Related:** solution design §9.1, §9.2 (G7, G8), [ADR-0016](0016-only-ci-builds-deployable-artifacts.md), [ADR-0019](0019-oidc-trust-immutable-ids.md), [ADR-0022](0022-deployers-deploy-releases-only.md)

## Context

Other households should be able to run their own instance with only a browser, a GitHub account and an AWS account (§9.1). They must not need local tools, long-lived AWS keys, or to commit anything about their deployment to a public repo.

## Decision

- **Each deployer works in their own repository**, a fork or a "Use this template" copy, so the workflows run under their GitHub account and their AWS account trusts only their repository's IDs (ADR-0019).
- **No AWS keys anywhere.** The workflows sign in with GitHub OIDC to the roles created by `aws-setup.yaml`.
- **All deployment config lives in GitHub environments**, never in the repo:
  - secret `DEPLOY_CONFIG`: the deployment config JSON, validated against `deploy.config.schema.json` at synth
  - secrets `AWS_DEPLOY_ROLE_ARN` and `AWS_BOOTSTRAP_ROLE_ARN`, from the setup stack's outputs: not credentials, but they contain the account ID
- **The config is never echoed.** Only the region is read before synth, by a script that reports only generic errors (a JSON parse error would quote the secret).

## Alternatives considered

| Option | Why not |
|---|---|
| Deployers run the upstream repo's workflows against their AWS account | The upstream maintainer would control deployers' accounts, which breaks the trust model |
| A CLI or local `cdk deploy` | Local tools and local builds, which ADR-0016 rules out |
| Config committed to the deployer's repo | Forks of a public repo are public; config includes email addresses and account details |
| Access keys in GitHub secrets | Long-lived, leakable, need rotation |

## Consequences

**Benefits:**
- A deployer's AWS account trusts only their own repository's workflows.
- Nothing deployment-specific is in any repository or artifact.

**Costs we accept:**
- Deployers must keep their copy updated with upstream releases themselves.
- One-time setup has several manual steps (setup stack, subject claim, environment variables and secret, Bootstrap). The README and the preflight check guide them.

## Revisit when

- GitHub supports deploying a template repository's releases without a copy.
