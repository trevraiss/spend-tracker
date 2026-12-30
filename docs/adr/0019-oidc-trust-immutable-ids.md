# ADR-0019: GitHub OIDC trust pinned to immutable IDs and one workflow file

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `deploy/aws-setup.yaml` (`DeployRole`, `BootstrapRole`), `deploy/guard/aws-setup.guard`, `infra/test/security/aws-setup.test.ts`
- **Related:** solution design §7.1 (G3), §9.1, §9.2, SEC-19, [ADR-0020](0020-permissions-boundaries.md), [ADR-0021](0021-config-free-artifacts.md)

## Context

GitHub Actions deploys with short-lived credentials from GitHub's OIDC provider, so there are no long-lived AWS keys. The AWS side decides which tokens it accepts, through conditions on the token's `aud` and `sub` claims.

By default, `sub` is `repo:<owner>/<repo>:<context>`. Names are not stable:
- If the owner renames or deletes their account, or transfers the repo, someone else can later register the same owner and repository names and receive tokens that match the old trust policy.
- The default `sub` also says nothing about which workflow is running. Any workflow in the repo that can reach the environment, including one added in a pull request that someone merges carelessly, could assume the role.

## Decision

- **Each repo customises its OIDC subject** to the keys `repository_owner_id`, `repository_id`, `environment` and `job_workflow_ref`, using GitHub's one-off `gh api` call. The README gives the command and the preflight check confirms it.
- **The setup template takes the numeric owner and repository IDs as parameters** (`^[1-9][0-9]{0,19}$`, so names and wildcards are refused) and builds `sub` from them:
  `repository_owner_id:<id>:repository_id:<id>:environment:<env>:job_workflow_ref:<owner>/<repo>/.github/workflows/<file>@<ref>`.
  Names still appear inside `job_workflow_ref`, but the IDs make a token from a re-registered name fail.
- **Two roles per environment, each for one workflow file:**
  - `SpendTrackerDeploy-<env>` accepts only `deploy.yml`, from `refs/heads/main` for dev and `refs/tags/v*` for prod. The release tag is the only wildcard. `deploy.yml` is a reusable workflow; when another workflow calls it, `job_workflow_ref` still names `deploy.yml`.
  - `SpendTrackerBootstrap-<env>` accepts only `bootstrap.yml` on `main`, with an exact `StringEquals` match.
- **`aud` must be `sts.amazonaws.com`** on both roles.
- **No other principal is trusted:** no account root and no other role.
- The identity provider is created without thumbprints. AWS now validates GitHub's certificate itself.
- cfn-guard rules and a Vitest suite check all of this on every PR.

## Alternatives considered

| Option | Why not |
|---|---|
| Default `sub` (`repo:<owner>/<repo>:environment:<env>`) | Names can be re-registered after a rename, deletion or transfer, and any workflow in the repo matches |
| Pin to names and add a separate condition on a `repository_id` claim | IAM trust policies can only condition on a few standard OIDC claims such as `aud` and `sub`, so the IDs have to be inside `sub` |
| One role per account for both deploy and bootstrap | The deploy role would need rights over the CDK toolkit's IAM roles, which the everyday deploy has no need for |
| Long-lived access keys in GitHub secrets | Keys that never expire, can be leaked from logs and need manual rotation |

## Consequences

**Benefits:**
- A renamed, deleted or transferred repo, and a re-registered name, can't use the roles.
- Only the reviewed `deploy.yml` and `bootstrap.yml` at the right ref can assume them. A new workflow in a PR can't, even after merging, unless it is one of those files.
- Prod accepts only release tags, and the prod GitHub Environment also needs a reviewer.

**Costs we accept:**
- Deployers must look up two numeric IDs and run the subject customisation once. The README and preflight check cover both.
- Renaming the repository or owner changes `job_workflow_ref`, so the setup stack's `GitHubOwner` and `GitHubRepo` parameters must be updated too. The IDs don't change.
- The subject customisation applies to every OIDC token in the repo, so every job that requests one must run in an environment. `build.yml`, which only signs attestations, uses `build`: it holds no secrets, and no AWS role trusts it.
- Changing the workflow file names means updating the setup stack.

## Revisit when

- AWS lets trust policies condition on arbitrary OIDC claims, so the IDs no longer need to be inside `sub`.
- GitHub changes the subject customisation API or the `job_workflow_ref` format.
