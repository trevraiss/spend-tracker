# ADR-0008: Hand-written SQL behind `ISqlExecutor`, no ORM

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `backend/src/SpendTracker.Data`, `backend/src/SpendTracker.Migrator`
- **Related:** [ADR-0003](0003-rds-data-api.md) (Data API), [ADR-0007](0007-csharp-native-aot-minimal-api.md) (Native AOT), [ADR-0012](0012-sql-type-and-banned-api-analyzer.md) (`Sql` type)

## Context

The usual .NET choice would be EF Core or Dapper. Three things rule them out here or reduce their value:

1. **The Data API isn't a database connection.** It's an HTTPS service that takes SQL text and parameters and returns records ([ADR-0003](0003-rds-data-api.md)). EF Core and Dapper both sit on ADO.NET (`DbConnection`), and the Data API has no ADO.NET driver.
2. **Native AOT** ([ADR-0007](0007-csharp-native-aot-minimal-api.md)):
   - EF Core's AOT support is still limited. It needs precompiled queries and compiled models, some features don't work, and binaries get much larger.
   - Dapper maps rows using reflection. Dapper.AOT avoids that, but still needs an ADO.NET driver.
3. **The data is small and the queries are simple.**
   - One household: about 10 tables and at most around 200k transactions.
   - Most queries are short inserts and lookups.
   - Reports are `GROUP BY` month and category aggregates, which read more clearly as SQL than as LINQ.
   - Change tracking and relationship mapping would add little.

## Decision

- Repositories write SQL by hand using the `Sql` type ([ADR-0012](0012-sql-type-and-banned-api-analyzer.md)) and map rows by hand through `SqlRow`'s culture-free getters.
- `ISqlExecutor` hides which transport is used. `DataApiSqlExecutor` is the production one; `MySqlConnectorSqlExecutor` is for local development, tests and the VPC fallback.
- Schema changes are numbered `.sql` files embedded in the migrator. Each one is checksummed, and the migrator refuses to run if an applied file has changed or the database is newer than the build.

## Alternatives considered

| Option | Why not |
|---|---|
| EF Core | Needs an ADO.NET driver (there isn't one for the Data API). Limited AOT support. Large binaries |
| Dapper | Needs an ADO.NET driver. Reflection-based mapping isn't AOT-safe |
| Dapper.AOT | AOT-safe, but still needs an ADO.NET driver. Possible only on the VPC fallback |
| SqlKata or another query builder | Still needs an execution layer. Extra dependency for little gain at this size |
| A custom ADO.NET driver over the Data API | Lots of work and a new security-critical component to maintain |

## Consequences

**Benefits:**
- Works unchanged on both transports.
- AOT-safe with no reflection.
- The SQL that runs is the SQL you read.
- There's one auditable way to build SQL, enforced by an analyzer. This isn't unique to hand-written SQL: an ORM's raw-SQL methods (`FromSqlRaw`, `ExecuteSqlRaw`) could be banned the same way.

**Costs we accept:**
- Row mapping is written by hand. Column names are strings the compiler can't check, so repository integration tests against real MySQL (Testcontainers) must cover every query.
- No change tracking: updates are written as explicit statements.
- Migrations are written by hand, not generated from a model.
- Composing queries dynamically is clumsier than LINQ. `Sql` fragments and `SqlIdentifierAllowlist` cover filters and sorting.

## Revisit when

- Spike S1 fails and we move to the VPC fallback, where an ADO.NET driver is available. Even then, prefer staying as we are or moving to Dapper.AOT over EF Core, because of the AOT and binary-size costs. The switch only touches the executor, not the repositories.
- The schema or query count grows enough that hand-written mapping becomes the main source of bugs.
