# Architecture decision records

Each ADR explains one significant decision: the context, what we decided, the alternatives we rejected, what it costs, and when to revisit it.

## Conventions

- **An ADR is committed with the architecture it describes**, in the same commit or PR. A decision that hasn't been built yet stays as a one-line entry in [solution design §12](../solution-design.md#12-architecture-decisions-to-record-adrs).
- Numbers are the ones assigned in §12, so references in the PRD and design stay valid. Numbers aren't reused.
- Copy [`template.md`](template.md). File names are `NNNN-short-title.md`.
- Statuses: **Proposed** (built, but waiting on evidence such as a spike), **Accepted**, **Superseded by ADR-N**. To change a decision, write a new ADR and mark the old one superseded. Don't rewrite accepted ADRs, apart from fixing links or typos.

## Index

| # | Decision | Status |
|---|---|---|
| 1 | Serverless over a VM | Not yet written (infra) |
| 2 | Aurora MySQL Serverless v2 with auto-pause | Not yet written (infra) |
| 3 | [RDS Data API over Lambda-in-VPC](0003-rds-data-api.md) | Proposed (pending spike S1) |
| 4 | [ECB reference rates, converted through the euro and stored with each transaction](0004-ecb-reference-rates.md) | Accepted |
| 5 | Step Functions import pipeline with native Bedrock integration | Replaced before it was built by [ADR-0024](0024-one-background-importer.md). The AI stage (M4) will reopen it |
| 6 | [Bearer tokens in memory, not cookie sessions](0006-tokens-in-memory.md) | Accepted |
| 7 | [C# on .NET 10 Native AOT, one Minimal API Lambda](0007-csharp-native-aot-minimal-api.md) | Accepted |
| 8 | [Hand-written SQL behind `ISqlExecutor`, no ORM](0008-hand-written-sql-no-orm.md) | Accepted |
| 9 | [Two peer frontends on one OpenAPI contract](0009-two-peer-frontends.md) | Accepted |
| 10 | [CDK in TypeScript, run natively by Node](0010-cdk-typescript.md) | Accepted |
| 11 | [Deny-by-default authorisation with route inventory and role matrix](0011-deny-by-default-authorisation.md) | Accepted |
| 12 | [`Sql` value type and banned-API analyzer as the only way to build SQL](0012-sql-type-and-banned-api-analyzer.md) | Accepted |
| 13 | AI output treated as untrusted input | Not yet written (M3) |
| 14 | [Security gates per stage, with no AWS access before deploy](0014-security-gates-per-stage.md) | Accepted |
| 15 | [AGPL-3.0-only licence with built-in source link](0015-agpl-licence.md) | Accepted |
| 16 | [Only CI builds deployable artifacts](0016-only-ci-builds-deployable-artifacts.md) | Accepted |
| 17 | [Deployers use their own fork or template copy, with GitHub OIDC and environment config](0017-deployers-use-own-repo-with-oidc.md) | Accepted |
| 18 | [GitHub is part of the production trust boundary](0018-github-in-trust-boundary.md) | Accepted |
| 19 | [OIDC trust pinned to immutable IDs and one workflow file](0019-oidc-trust-immutable-ids.md) | Accepted |
| 20 | [Permissions boundaries on every role, with a narrow one for the app](0020-permissions-boundaries.md) | Accepted |
| 21 | [Build artifacts carry no config; settings arrive at deploy time](0021-config-free-artifacts.md) | Accepted |
| 22 | [Deployers deploy only tagged, attested releases](0022-deployers-deploy-releases-only.md) | Accepted |
| 23 | [File uploads of any size go straight from the browser to S3](0023-file-uploads-direct-to-s3.md) | Accepted |
| 24 | [One background function reads imports, without Step Functions for now](0024-one-background-importer.md) | Accepted |
