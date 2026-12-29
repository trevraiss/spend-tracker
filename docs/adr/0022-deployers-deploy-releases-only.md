# ADR-0022: Deployers deploy only tagged, attested releases

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `.github/workflows/release.yml`, `main.yml` (gated by `DEPLOY_DEV`), `deploy.yml`, `ci/src/preflight.ts`
- **Related:** solution design §9.2 (G7, G8), [ADR-0016](0016-only-ci-builds-deployable-artifacts.md), [ADR-0017](0017-deployers-use-own-repo-with-oidc.md), [ADR-0018](0018-github-in-trust-boundary.md)

## Context

Deployers' copies receive upstream changes when they sync. If every push to their `main` deployed, unreleased upstream work, or a malicious change that slipped into upstream `main`, would reach their production without passing a release.

## Decision

- **Releases are the only path to a deployer's prod.** `release.yml` runs on a `v*` tag that must match `package.json`'s version, builds and attests once, and deploys to `prod` after the environment's required reviewer approves. The `prod` environment accepts only `v*` tags.
- **`main` deploys nowhere by default.** `main.yml` deploys to dev only when the repository variable `DEPLOY_DEV` is `true`, which only the upstream repository sets. A deployer may opt in for their own dev account.
- **Every deploy runs the preflight first**, which fails on wrong settings, and in prod on anything unexpected.
- **Each release carries what deployers need to verify it:** a draft GitHub release with `aws-setup.yaml`, SBOMs and `SHA256SUMS`, all attested, and release notes that list security-relevant changes (workflows, the setup template, IAM and infrastructure) since the previous release.

## Alternatives considered

| Option | Why not |
|---|---|
| Deploy `main` everywhere | Unreleased upstream changes would reach deployers' production |
| Deployers build from source by hand | Local builds (ADR-0016) |
| Publish releases automatically | The maintainer must describe security-relevant changes before deployers see a release, so it starts as a draft |

## Consequences

**Benefits:**
- A deployer's production changes only when they choose to tag a release and approve it.
- Changes to IAM or the setup template are called out in every release.

**Costs we accept:**
- The maintainer publishes each draft release by hand after writing its notes.
- **Not built yet:** the preflight check that a deployer's tag matches an upstream release tag (warn in dev, fail in prod). Until then, a deployer could tag and deploy an unreleased upstream commit; the required reviewer is the safeguard.

## Revisit when

- The upstream-tag check is built (complete this ADR's controls).
- Releases need to be published to a package registry or marketplace.
