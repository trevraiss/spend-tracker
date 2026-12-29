# ADR-0018: GitHub is part of the production trust boundary

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `ci/src/workflow-policy.ts` (SEC-17), `ci/src/preflight.ts` (SEC-20), `deploy/aws-setup.yaml` (deploy alarms), `.github/CODEOWNERS`, `.github/dependabot.yml`
- **Related:** solution design §7.1 (G1, G5, G6, G10), §9.2, [ADR-0014](0014-security-gates-per-stage.md), [ADR-0019](0019-oidc-trust-immutable-ids.md)

## Context

Deploys happen only from GitHub Actions (ADR-0016). So whoever controls the repository's `main` branch, release tags, environments or workflow files can deploy to production. GitHub, and the maintainer's GitHub account, are therefore as sensitive as the AWS account itself.

## Decision

Treat GitHub as production and defend it in layers:

- **The account (G1):** passkeys or security keys, signed commits and tags with vigilant mode, no classic PATs (§9.2 checklist).
- **The repository (G6):** rulesets on `main` (PRs, code-owner review, the `ci` check, CodeQL results, signed commits, linear history, no force-push) and on `v*` tags (no updates or deletions); `prod` needs a reviewer and accepts only `v*` tags; read-only default `GITHUB_TOKEN`.
- **The workflows (G5):** a policy test fails any workflow that grants more than it needs, uses risky triggers, runs unpinned actions, persists checkout credentials, puts expressions in `run:`, uses caches in builds or runs on self-hosted runners. zizmor and actionlint run too. Every action and CI tool is pinned by SHA or hash, and Dependabot proposes updates after a 7-day cooldown.
- **Verification on every deploy (G6, G8):** the preflight reads the settings through the API and fails the deploy when one is wrong; prod also fails on anything unexpected.
- **Detection outside GitHub (G1):** EventBridge rules in each AWS account email on every use of the GitHub roles and every stack change, so a deploy nobody started is noticed even if GitHub is compromised.

## Alternatives considered

| Option | Why not |
|---|---|
| Deploy from a separate CI system | Another system to secure, and the code would still come from GitHub |
| Manual deploys by the maintainer | Local builds (ADR-0016) and no audit trail |
| Trust GitHub's defaults | Defaults allow write tokens, unpinned actions and unprotected branches |

## Consequences

**Benefits:**
- A compromised dependency, PR or workflow change has several independent barriers to reach production, and any deploy is visible outside GitHub.

**Costs we accept:**
- **Accepted risk:** someone who takes over the maintainer's account can approve a prod deploy. The deploy alarm limits how long that goes unnoticed; a second required reviewer, once there is a co-maintainer, removes it.
- Some settings can't be read by the workflow token and are manual items in the preflight summary.
- The settings themselves are configured by hand; the preflight and the weekly drift report (not built yet) catch drift.

## Revisit when

- There is a co-maintainer (add a second required reviewer on `prod`).
- GitHub lets workflows read all repository settings with a read-only token.
