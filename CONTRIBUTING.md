# Contributing

Thanks for your interest in Spend Tracker. Contributions are welcome under the project's licence, **AGPL-3.0-only**.

## Developer Certificate of Origin (DCO)

Every commit must be signed off, which certifies the [Developer Certificate of Origin](https://developercertificate.org/):

```
git commit -s
```

This adds a `Signed-off-by: Your Name <email>` trailer. Pull requests with commits that aren't signed off can't be merged.

## Development setup

You need:

- the **.NET SDK** version pinned in [`global.json`](global.json)
- **Node.js** at the major version in [`.nvmrc`](.nvmrc)
- a **Docker-compatible container runtime**, for MySQL integration tests and the optional local AOT build

The repo works on Windows, macOS and Linux. All scripts are Node.js or `dotnet` commands, so there's no bash or PowerShell to install.
Tests that need containers are skipped locally, with a warning, when no runtime is found. CI always runs them.

**You don't need an AWS account to develop.** Nothing is deployed from a developer machine: deployable builds are
produced only by GitHub Actions (see [docs/solution-design.md](docs/solution-design.md) §9.1).

## Rules for changes

- **Licence headers:** every source file starts with `SPDX-License-Identifier: AGPL-3.0-only`. The C# build enforces this.
- **Security:** read §7 and §10.1 of the solution design. In particular:
  - Every API endpoint declares an authorisation policy, and the route-inventory test fails otherwise.
  - SQL is built only through the `Sql` type. A banned-API analyzer blocks anything else.
  - No `dangerouslySetInnerHTML` (React) and no `bypassSecurityTrust*` (Angular).
  - Never log transaction descriptions, amounts, account names or tokens.
- **Both frontends:** a user-facing change must be made in **both** the React and Angular apps, and pass the shared Playwright suite in both.
  Run it with `npm run e2e`, after `npm exec --workspace web/e2e -- playwright install chromium` once. To use an installed browser instead, set `E2E_CHANNEL` to `chrome` or `msedge`.
- **No real data:** test fixtures and screenshots must be synthetic. Never commit real bank exports.
- **Dependencies:** new dependencies must have a licence compatible with AGPL-3.0 (the CI licence check enforces this).
- **Architecture decisions:** a change that makes or reverses a significant design decision includes its ADR in the same PR. See [docs/adr/](docs/adr/README.md).

## Pull requests

- Keep PRs focused, and include tests.
- Workflows from first-time and outside contributors need maintainer approval before they run.
- Changes to `.github/`, `deploy/`, `infra/` and security code need a code-owner review.
