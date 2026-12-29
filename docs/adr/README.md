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
| 4 | ECB reference rates for FX | Not yet written (M4) |
| 5 | Step Functions import pipeline with native Bedrock integration | Not yet written (M2/M3) |
| 6 | [Bearer tokens in memory, not cookie sessions](0006-tokens-in-memory.md) | Accepted |
| 7 | [C# on .NET 10 Native AOT, one Minimal API Lambda](0007-csharp-native-aot-minimal-api.md) | Accepted |
| 8 | [Hand-written SQL behind `ISqlExecutor`, no ORM](0008-hand-written-sql-no-orm.md) | Accepted |
| 9 | [Two peer frontends on one OpenAPI contract](0009-two-peer-frontends.md) | Accepted |
| 10 | [CDK in TypeScript, run natively by Node](0010-cdk-typescript.md) | Accepted |
| 11 | [Deny-by-default authorisation with route inventory and role matrix](0011-deny-by-default-authorisation.md) | Accepted |
| 12 | [`Sql` value type and banned-API analyzer as the only way to build SQL](0012-sql-type-and-banned-api-analyzer.md) | Accepted |
| 13 | AI output treated as untrusted input | Not yet written (M3) |
| 14 | Security gates per stage | Not yet written (CI) |
| 15 | [AGPL-3.0-only licence with built-in source link](0015-agpl-licence.md) | Accepted |
| 16 | Only CI builds deployable artifacts | Not yet written (CI) |
| 17 | Deployers use forks or template copies with GitHub OIDC | Not yet written (CI) |
| 18 | GitHub inside the production trust boundary | Not yet written (CI) |
| 19 | [OIDC trust pinned to immutable IDs and one workflow file](0019-oidc-trust-immutable-ids.md) | Accepted |
| 20 | [Permissions boundaries on every role, with a narrow one for the app](0020-permissions-boundaries.md) | Accepted |
| 21 | [Build artifacts carry no config; settings arrive at deploy time](0021-config-free-artifacts.md) | Accepted |
| 22 | Deployers deploy only tagged, attested releases | Not yet written (CI) |
