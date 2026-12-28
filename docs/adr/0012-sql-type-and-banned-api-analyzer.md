# ADR-0012: A `Sql` value type and a banned-API analyzer as the only way to build SQL

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `backend/src/SpendTracker.Data/Sql`, `backend/BannedSymbols.txt`, `backend/Directory.Build.props`, `backend/tests/SpendTracker.AnalyzerCanary`, `backend/tests/SpendTracker.SecurityTests` (SEC-3)
- **Related:** [ADR-0008](0008-hand-written-sql-no-orm.md), threat model §7.1 (SQL injection), §10.1 SEC-3

## Context

With hand-written SQL ([ADR-0008](0008-hand-written-sql-no-orm.md)), injection safety depends on every query being parameterised. Code review alone won't reliably catch one concatenated string. User-controlled text reaches SQL in many places: CSV descriptions, search, filters, sort fields and rule patterns.

## Decision

- **`Sql.Of(FormattableString)` is the only public way to build SQL.** Every interpolated value becomes a parameter, so values never appear in the SQL text. Construction fails for:
  - unsupported value types (including enums and arbitrary objects, which would otherwise be converted with `ToString()`)
  - placeholders wrapped in quotes
  - alignment or format specifiers
  - local-time `DateTime` values
- **Identifiers** (sort columns and similar) can only be interpolated as `SqlIdentifier` values. These come from a `SqlIdentifierAllowlist` defined in code, which maps API keys to column names.
- `Sql` fragments compose, and their parameters are renumbered. `Sql.EscapeLike` handles `LIKE` wildcards.
- **`BannedSymbols.txt`** with BannedApiAnalyzers bans string-based SQL entry points: `CommandText`, `MySqlCommand(string)`, `MySqlBatchCommand`, `MySqlHelper.EscapeString`, and `ExecuteStatementRequest.Sql` / `BatchExecuteStatementRequest.Sql`. `RS0030` is promoted to an error for every backend project.
- The only suppressions are in the two `ISqlExecutor` implementations.
- Raw text (`Sql.Trusted`) is `internal`. Only the migrator, which runs embedded scripts, and the test assemblies can see it.

**Guards against the guard being switched off** (SecurityTests, which block merge):
1. An **analyzer canary** project with five deliberate violations must fail to compile, with `RS0030` errors only.
2. Build inputs (`.cs`, `.csproj`, `.props`, `.editorconfig` and similar) may mention `RS0030` only in the allowlisted files.
3. The data assembly's `InternalsVisibleTo` list must exactly match the allowed assemblies.

CodeQL's SQL-injection queries run in CI as a second, independent check.

## Alternatives considered

| Option | Why not |
|---|---|
| Code review plus CodeQL only | Reviews miss things. CodeQL runs late and can be dismissed. Neither stops the code compiling |
| Accepting `string` plus a parameters list | Easy to concatenate into the string by mistake |
| Escaping values | Error-prone, encoding-dependent, and banned outright |
| A full query-builder DSL | More code to maintain. Plain SQL with typed holes is easier to read and review |

## Consequences

**Benefits:** injection through values or identifiers can't compile. Developers write SQL that reads naturally. The protection is proven to be active on every PR.

**Costs we accept:**
- Dynamic SQL must be composed from `Sql` fragments.
- New value types need explicit support in `Sql` and both executors.
- The canary test runs a nested `dotnet build`, which adds a few seconds to the security tests.

## Revisit when

- A new database driver or SDK adds string-SQL APIs. Add them to `BannedSymbols.txt` and to the canary.
- We need a parameter type that can't be represented safely. Extend `Sql` with an explicit conversion; don't add an escape hatch.
