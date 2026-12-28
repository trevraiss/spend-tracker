# ADR-0015: AGPL-3.0-only licence, with a source link built into every instance

- **Status:** Accepted (decided 2026-12-28, PRD open question 1)
- **Date:** 2026-12-29
- **Built in:** `LICENSE`, `CONTRIBUTING.md`, `.editorconfig` (SPDX header rule), `Directory.Build.props`, `GET /api/about`
- **Related:** NFR-M4, NFR-M8, NFR-M11, solution design §9.1

## Context

The repo is public, and anyone can deploy their own instance. The maintainer wants improvements to come back to the community, including from people who run modified versions as a hosted service. Under ordinary GPL, running a modified version as a network service doesn't count as distributing it, so the changes never have to be shared.

## Decision

- Licence: **AGPL-3.0-only**. The full text from gnu.org is in `LICENSE`.
- Every source file carries `SPDX-License-Identifier: AGPL-3.0-only`. The C# build enforces this (IDE0073 as an error), and `npm run lint` checks web, infra and script files (`scripts/check-spdx.mjs`).
- Contributions are accepted under the **DCO** (`git commit -s`), not a CLA.
- **§13 compliance is built in:** `GET /api/about` returns `{ version, commit, sourceUrl, licence }`. CI sets the source URL to the deploying repository, so a modified fork links to its own source. Both frontends show a "Source code" link on every page, including sign-in. The URL is baked in at build time from the repository being built (`scripts/write-build-info.mjs`), not taken from runtime config.
- Dependencies must use AGPL-compatible licences. CI checks them against an allowlist. CsvHelper is used under its Apache-2.0 option.

## Alternatives considered

| Option | Why not |
|---|---|
| MIT or Apache-2.0 | Allows closed hosted forks. That isn't what the maintainer wants |
| GPL-3.0 | Doesn't cover network use (the "SaaS loophole") |
| AGPL-3.0-or-later | Lets a future FSF licence version apply automatically. "-only" keeps the terms fixed |
| A CLA | More process for contributors. The DCO is enough without dual licensing |

## Consequences

**Benefits:** hosted modifications must offer their source to users. The licence position is clear, and every file is tagged.

**Costs we accept:**
- Some organisations ban AGPL code, which reduces potential contributors and users.
- Every deployer has to keep the source link working. The default build does this.
- Dependency choices are limited to compatible licences.
- Relicensing later would need every contributor's agreement.

## Revisit when

- The maintainer wants to relicense. That needs agreement from all contributors, because there's no CLA.
- A dependency we need has an incompatible licence.
