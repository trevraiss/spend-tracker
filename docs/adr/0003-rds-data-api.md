# ADR-0003: RDS Data API over Lambda-in-VPC

- **Status:** Proposed. The code is built; acceptance waits on spike S1.
- **Date:** 2026-12-29
- **Built in:** `backend/src/SpendTracker.Data/Sql/DataApiSqlExecutor.cs`
- **Related:** [ADR-0008](0008-hand-written-sql-no-orm.md), solution design §3 ("Why the Data API"), NFR-C1 (cost)

## Context

The Lambdas need to reach Aurora MySQL, and they also call Cognito admin APIs, S3, Step Functions and Bedrock. A household app has to run for a few dollars a month (design §8).

If Lambdas run inside the VPC to reach the database, they lose direct access to those other AWS services. Getting it back needs interface endpoints (about US$7–15 a month each) or a NAT gateway (about US$35 a month). Either would cost more than the rest of the stack combined.

## Decision

The Lambdas run **outside** the VPC and reach Aurora through the **RDS Data API** (HTTPS calls signed with IAM, using a Secrets Manager credential). The database security group allows no inbound traffic.

All SQL goes through `ISqlExecutor`. `DataApiSqlExecutor` is the production implementation. `MySqlConnectorSqlExecutor` is used for local development, integration tests and the fallback below.

## Alternatives considered

| Option | Why not |
|---|---|
| Lambda in VPC + IAM DB auth + interface endpoints | US$7–15 a month per endpoint, and we need several |
| Lambda in VPC + NAT gateway | About US$35 a month, plus a wider outbound network path |
| Split: VPC Lambdas for the DB, non-VPC Lambdas for AWS APIs | More functions and orchestration. Kept as the fallback |
| RDS Proxy | Charged per vCPU-hour, and it still needs the VPC |

## Consequences

**Benefits:**
- There's no network path to the database at all.
- No endpoint or NAT costs.
- Migrations can run from a custom resource without VPC bootstrapping.

**Costs we accept:**
- Responses are capped at 1 MB, so queries must page.
- Transactions go through Data API calls (`BeginTransaction` / `CommitTransaction`).
- Each call adds tens of milliseconds.
- There's no ADO.NET driver, so we can't use an ORM ([ADR-0008](0008-hand-written-sql-no-orm.md)).
- A paused cluster returns `DatabaseResumingException` until it has resumed. The executor retries for up to 24 seconds, so the first request after a pause can be slow.

## Revisit when

**Spike S1** must confirm, in the target region:
1. that the Data API works with the chosen Aurora MySQL 3.x version on Serverless v2
2. how it behaves when the cluster is auto-paused

If either fails, switch to the split fallback: Lambda-in-VPC with IAM DB authentication for database work, with Bedrock and Cognito calls in Lambdas outside the VPC, orchestrated by Step Functions. In C# that only means registering `MySqlConnectorSqlExecutor` instead; repositories and SQL don't change. Record the result by accepting this ADR or superseding it.
