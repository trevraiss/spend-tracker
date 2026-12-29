# ADR-0016: Only CI builds deployable artifacts

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `.github/workflows/build.yml`, `deploy.yml`, `main.yml`, `release.yml`, `infra/src/artifacts.ts`, `infra/src/security.ts` (deploy guard)
- **Related:** solution design §9, §9.1, §9.2, NFR-M10, [ADR-0014](0014-security-gates-per-stage.md), [ADR-0021](0021-config-free-artifacts.md)

## Context

A deploy should run code that was reviewed, built from a known commit, and tested. A binary built on someone's laptop can't be traced to a commit, may include local changes, and can't be told apart from a tampered one. The project also promises that prod runs exactly what dev ran.

## Decision

- **Artifacts are built once, in GitHub Actions**, by the reusable `build.yml`: the Native AOT API binary on an arm64 runner, both web bundles, SBOMs, and the setup template. No caches, a clean `npm ci` and a locked NuGet restore.
- **Every file is attested.** `build.yml` writes `SHA256SUMS` and creates a build provenance attestation (Sigstore, via `actions/attest-build-provenance`) covering every file in it, then uploads one workflow artifact.
- **Deploys verify before use.** `deploy.yml` checks every file against `SHA256SUMS`, then verifies its attestation: signed by this repository's `build.yml`, for this exact commit, on a GitHub-hosted runner. Only then does it synthesise and deploy.
- **The same artifacts go to dev and prod.** `release.yml` builds once and passes the same artifact to the dev deploy and, after approval, the prod deploy.
- **A local synth can't be deployed.** Only a synth in GitHub Actions, from the `DEPLOY_CONFIG` environment secret and verified artifacts, is marked `ci`. Every other synth gets a CloudFormation rule that always fails (ADR-0021). There is no deploy script.
- **Only the deploy role can change the stacks**, and it trusts only `deploy.yml` (ADR-0019).

## Alternatives considered

| Option | Why not |
|---|---|
| Build in the deploy job | Dev and prod would get different builds, so prod wouldn't run what dev tested |
| Build locally and upload | No provenance, and local changes or a compromised laptop could reach prod |
| Sign with a long-lived key | A key to store and rotate, and to lose; Sigstore keyless signing ties the signature to the workflow identity |
| Rely on IAM alone, with no deploy guard | IAM is the real control, but the guard also stops someone with admin rights deploying a local synth by accident |

## Consequences

**Benefits:**
- Every deployed file traces to a commit and a workflow run, and anyone can verify it with `gh attestation verify`.
- Prod runs byte-for-byte what dev ran.

**Costs we accept:**
- Attestations go to Sigstore's public transparency log, which reveals the repository, commit and workflow. They are public anyway (§9.2, G10).
- Every deploy depends on GitHub Actions and on the artifact's 7-day retention: a release older than that is redeployed by tagging a new patch release, not by re-running.
- No hot-fixing from a laptop: emergency changes go through a PR, or through the break-glass role directly in AWS.

## Revisit when

- GitHub artifact attestations change format or verification semantics.
- The project needs reproducible builds that third parties can rebuild and compare.
