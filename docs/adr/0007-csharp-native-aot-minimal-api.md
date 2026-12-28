# ADR-0007: C# on .NET 10 Native AOT, with one Minimal API Lambda

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `backend/src/SpendTracker.Api`, `global.json`, `Directory.Build.props`
- **Related:** NFR-M7 (C# backend), NFR-P1 (latency), solution design §3.2

## Context

The maintainer chose C# for the backend. The API runs on Lambda, where cold starts hit an interactive household app often, because traffic is low and execution environments get recycled. A JIT-compiled .NET Lambda takes 1–2 s to cold-start.

## Decision

- **.NET 10 LTS, Native AOT, arm64**, running on the `provided.al2023` custom runtime. Cold starts are about 200–400 ms.
- **One ASP.NET Core Minimal API app** hosted in a single Lambda through `AddAWSLambdaHosting(LambdaEventSource.HttpApi)`. The same app runs locally on Kestrel.
- AOT safety is checked on every build, not only at publish:
  - trim, AOT and single-file analyzers
  - the minimal-API request delegate generator
  - source-generated JSON for API contracts and for the Lambda event (`LambdaJsonContext`)
- `InvariantGlobalization`, because `provided.al2023` has no ICU. Parsing uses explicit formats, never cultures.
- `global.json` pins the SDK with `rollForward: latestPatch`. **AOT compiles the runtime into the binary**, so the SDK pin decides which runtime security patches ship. Dependabot tracks the SDK, and CI fails when the pin falls more than one security release behind.

## Alternatives considered

| Option | Why not |
|---|---|
| JIT on the managed `dotnet10` runtime | 1–2 s cold starts. SnapStart helps but adds cost and restore-time caveats |
| One Lambda per route | More cold starts, more IAM roles and more deploy surface, for no benefit at this scale |
| Node.js / TypeScript backend | The maintainer chose C#. One language per tier keeps the frontends and the API clearly separated |
| .NET 11 | A standard-term release. Lambda tooling targets LTS releases first |

## Consequences

**Benefits:** fast cold starts, small arm64 binaries (cheaper per GB-second), and one deployable for the HTTP API.

**Costs we accept:**
- No reflection-based libraries: no ORMs (see [ADR-0008](0008-hand-written-sql-no-orm.md)) and no reflection serialisers.
- AOT has to be compiled on Linux arm64, so deployable builds run on GitHub's arm64 runners.
- Native AOT downloads OS-specific compiler packages at publish time, so the lock files can't pin them from Windows. The deployable build allows only those SDK-versioned packages to be added at publish time.
- Runtime patches need a rebuild and redeploy. The managed runtime doesn't patch us.

## Revisit when

- A library we need can't run under AOT and has no alternative.
- Lambda adds a managed .NET runtime with AOT-equivalent cold starts.
- .NET 12 LTS ships (November 2027).
