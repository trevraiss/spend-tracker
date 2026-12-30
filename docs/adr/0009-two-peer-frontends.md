# ADR-0009: Two peer frontends (React and Angular) on one OpenAPI contract

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `package.json` (npm workspaces), `web/shared/*`, `web/react`, `web/angular`, `api/openapi.json`
- **Related:** NFR-M6, solution design §3.1, [ADR-0006](0006-tokens-in-memory.md), [ADR-0015](0015-agpl-licence.md)

## Context

The maintainer wants the same product built in both React and Angular. Either app can be deployed, and together they show the same app done the idiomatic way in each framework. Two UIs cost roughly 1.6–1.8× the UI effort. The risk is that they drift apart, or that one becomes a lagging copy of the other.

## Decision

- **Peers, not reference-and-copy.** Each feature is built in both apps, the idiomatic way for each framework. A feature isn't done until it passes the shared Playwright suite in both (the e2e suite comes with the first feature).
- **Shared in `web/shared/`** (npm workspaces, built with `tsc -b`):
  - `api-client`: typed from `api/openapi.json`, which the C# build generates. Neither app writes API calls by hand.
  - `auth`: one sign-in implementation ([ADR-0006](0006-tokens-in-memory.md)).
  - `app-config`: runtime `config.json` loading with strict validation, plus build info (version, commit, source URL). These are the only values baked in at build time.
  - `domain`: framework-free formatting and logic.
  - `design-tokens`: CSS custom properties.
- **Each app does its own** routing, state and components: TanStack Query and React Router in React; signals, `resource()` and the Angular Router in Angular.
- **One bundle per app runs in every environment.** Config comes from `config.json` at runtime. Dev servers serve it from the gitignored `web/dev-config/`, and it's never in a build.
- **Same security rules for both:** the CSP allows no inline scripts (Angular's `autoCsp` is off, because it adds one; inline styles are permitted for its component styles). ESLint XSS-sink bans are checked by a canary. Every page shows the AGPL source link.
- TypeScript is pinned to 6.0.x for the whole workspace, because Angular 22 requires it.

## Alternatives considered

| Option | Why not |
|---|---|
| One frontend | Doesn't meet the requirement for both frameworks |
| Micro-frontends or shared web components | Hides each framework's idioms, which defeats the purpose of having both |
| Shared UI component library | Same problem. Sharing stops at logic, contract and tokens |
| Separate repos | The API contract and shared packages would drift. Harder to require a feature to land in both |

## Consequences

**Benefits:**
- The contract, auth and config rules are written once.
- Either app can be deployed (`frontends` config).
- Differences between the two are a deliberate choice, not drift.

**Costs we accept:**
- Every UI change is made twice, and CONTRIBUTING requires both.
- Two dependency trees to patch, with Angular's release cycle setting the TypeScript version for both.
- Shared packages need building (`npm run build:shared`) before the apps type-check.
- `styles.css` is duplicated; the tokens keep the two in step.

## Revisit when

- One app is consistently left behind. Then drop it rather than ship a stale UI.
- The shared Playwright suite can't express a feature the same way for both apps.
