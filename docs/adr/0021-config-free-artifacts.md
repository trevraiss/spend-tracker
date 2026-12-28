# ADR-0021: Build artifacts carry no config; settings arrive at deploy time

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `web/shared/app-config` (runtime `config.json`), `infra/src/stacks/app.ts` (writes `config.json` and the Lambda's environment at deploy), `infra/src/artifacts.ts`, `infra/src/security.ts` (deploy guard)
- **Related:** solution design §3.1, §9, §9.2 (G2), SEC-18, [ADR-0009](0009-two-peer-frontends.md), [ADR-0010](0010-cdk-typescript.md)

## Context

The repo is public, and so are workflow logs, attestations and release assets. Each deployment has its own Cognito IDs, account, region and admin email. If any of those were baked into a build, every published artifact would leak them (G2), and dev and prod would need different builds, so prod would not run exactly what dev tested.

## Decision

- **Builds contain no environment-specific values.** The web bundles bake in only version, commit and source URL. The API binary reads everything from its environment.
- **Settings are added at deploy time, inside the deploy job:**
  - Each web app fetches `/<app>/config.json` at start-up. The `App` stack writes that file next to the bundle with a CDK `BucketDeployment`: the Cognito issuer, app client ID, logout URL and session timeout. It holds no secrets and no API URL, because the API is always same-origin.
  - The API Lambda's environment holds only ARNs and names (cluster, secrets, database name), never secret values. The Lambda fetches secrets itself at runtime.
- **`cdk synth` runs only inside the deploy job**, from the attested commit, and the cloud assembly is never uploaded (§9.2).
- **Locally synthesised templates can't be deployed.** Every stack gets a `DeployOrigin` parameter whose only allowed value is fixed at synth, and a CloudFormation rule that passes only for `ci`. A synth counts as `ci` only in GitHub Actions, with the config from the `DEPLOY_CONFIG` secret and an artifacts directory the workflow has verified. Elsewhere, synth uses placeholder artifacts from `infra/test/fixtures/` and the committed example config, so reviews and tests work on a fresh clone.

## Alternatives considered

| Option | Why not |
|---|---|
| Build-time environment variables (`VITE_*`, Angular environments) | One build per environment, and the values end up in public artifacts |
| Fetching config from the API | Sign-in needs the Cognito settings before any authenticated call can be made |
| The deploy job uploading `config.json` with the AWS CLI | The deploy role would need direct S3 rights; today it can only assume the CDK roles (§7.2) |
| No deploy guard, relying on IAM alone | IAM is the real control, but the guard also stops someone with admin rights deploying a local synth by accident |

## Consequences

**Benefits:**
- One bundle and one binary run unchanged in dev and prod. Prod runs exactly what dev tested.
- Public artifacts and logs contain no deployment details. SEC-18's bundle scan checks this.
- Settings change by redeploying, with no rebuild.

**Costs we accept:**
- An extra request at app start-up for `config.json`.
- `BucketDeployment` adds a CDK-provided Lambda that runs during deploys. Its cdk-nag findings are acknowledged one by one with reasons.
- The deploy guard is a CloudFormation parameter. Someone who can edit stacks directly could remove the rule. IAM (only the deploy role can change stacks) is what actually prevents that.

## Revisit when

- CloudFront or S3 offer a way to serve per-environment settings without a deploy-time Lambda.
- The apps need a setting that must be secret. That would need a different mechanism, because `config.json` is public.
