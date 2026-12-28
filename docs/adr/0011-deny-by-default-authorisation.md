# ADR-0011: Deny-by-default authorisation, with a route inventory and role matrix

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `backend/src/SpendTracker.Api/Security`, `backend/tests/SpendTracker.SecurityTests` (SEC-1, SEC-2)
- **Related:** threat model §7.1 (broken authorisation, forged identity), §10.1 SEC-1 and SEC-2

## Context

Broken access control is the most common serious web-app flaw. The usual cause isn't a wrong check but a **missing** one: a new endpoint someone forgot to protect. The app has two roles (admin and member), and some actions, such as importing, committing, rolling back, exporting, inviting and changing settings, are admin-only.

Identity also has to be trustworthy. API Gateway validates the Cognito JWT, but the Lambda must not accept identity from anything a client can set, or from requests that didn't come through CloudFront.

## Decision

**Identity**
- The authentication handler reads the subject **only** from the API Gateway JWT authorizer context, which the Lambda hosting layer stores in `HttpContext.Items`. It never reads request headers.
- It accepts only Cognito access tokens (`token_use=access`).
- It looks the user up in `users`: unknown and disabled users get 401. The role comes from the database, not the token.
- Before routing, middleware checks the CloudFront origin-verify header with a constant-time comparison of SHA-256 hashes. Requests without it get 403. The app refuses to start if the secret is missing or shorter than 32 characters.

**Authorisation**
- A fallback policy requires an authenticated user on every endpoint.
- Every endpoint must still name `Policies.Member` or `Policies.Admin` explicitly. Only `/api/health` is anonymous.

**Enforcement in CI (blocks merge)**
- A route inventory reads every endpoint from the running app's routing. It fails if any endpoint lacks an explicit policy, if anything other than `/api/health` is anonymous, or if the admin routes differ from the reviewed `admin-routes.txt`. That file is under CODEOWNERS.
- A role matrix calls every route as anonymous, unknown, disabled-admin, member and admin users and checks the status codes. It's generated from the inventory, so new routes are covered automatically.

## Alternatives considered

| Option | Why not |
|---|---|
| Per-endpoint checks only, no fallback | One forgotten attribute exposes an endpoint |
| Fallback policy only | Safe, but doesn't distinguish member from admin, and hides intent |
| Roles from Cognito groups in the token | The token stays valid after a role change or disablement until it expires. The DB lookup takes effect at once |
| Trusting `HttpContext.User` as set by the hosting layer | Ties identity to library behaviour. Reading the authorizer context explicitly is easier to audit and test |

## Consequences

**Benefits:**
- A forgotten policy fails CI instead of exposing data.
- Disabling a user takes effect on their next request.
- Tests use the real pipeline. The only test substitutions are an in-memory user directory and a fake authorizer context, which sits where API Gateway's would.

**Costs we accept:**
- Every authenticated request does one user lookup. That's a Data API call, until a per-request cache is justified.
- Adding an admin route means updating `admin-routes.txt` in the same PR.
- Locally on Kestrel there's no authorizer context, so everything except `/api/health` is unauthenticated until a development-only sign-in path is added with the frontends.

## Revisit when

- Private accounts (v1.x) need per-resource authorisation. Add resource-based policies on top; don't replace this.
- User-lookup latency shows up in p95 API timings.
