# ADR-0006: Bearer tokens kept in memory, not cookie sessions

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `web/shared/auth`, both frontends' sign-in and callback routes
- **Related:** [ADR-0011](0011-deny-by-default-authorisation.md), FR-1.1, FR-1.4, NFR-S2, solution design §3.1

## Context

The frontends are static files on CloudFront. The API sits behind an API Gateway HTTP API with a Cognito JWT authorizer, which expects a bearer token in the `Authorization` header. Sign-in uses Cognito managed login with TOTP MFA.

A browser app has to keep its tokens somewhere. Each option trades off XSS exposure, CSRF exposure, and how many moving parts there are.

## Decision

- **Authorization code flow with PKCE**, using `oidc-client-ts`, wrapped once in `@spend-tracker/auth`. The React app uses it through a hook and the Angular app through a service.
- **Tokens are held only in memory** (`InMemoryWebStorage`). Nothing goes into `localStorage`, `sessionStorage` or cookies. A reload means signing in again, which Cognito's own managed-login session usually makes a single redirect with no prompt.
- The PKCE verifier and `state` record go in `sessionStorage` (prefix `spend-tracker.oidc.`), because they have to survive the redirect. They're removed after the callback. ESLint bans `localStorage` and `sessionStorage` everywhere else, and the lint canary proves the ban is active.
- Access tokens are short-lived (15 minutes). Refresh happens silently with Cognito's refresh token, also kept in memory.
- **Inactivity timeout** (FR-1.4): an idle timer signs the user out after `sessionTimeoutMinutes`, measured by wall clock so a sleeping laptop counts as idle.
- Sign-out clears local tokens first, then calls Cognito's logout endpoint.
- The return path after sign-in is checked before redirecting and checked again afterwards, so the sign-in round trip can't be used as an open redirect.
- The API client attaches the token only to same-origin requests and never sends cookies (`credentials: 'omit'`).

## Alternatives considered

| Option | Why not |
|---|---|
| Tokens in `localStorage` | Any XSS can read them and keep them after the tab closes |
| HttpOnly session cookie via a backend-for-frontend | Best XSS posture, but needs a stateful session store, CSRF defences, and a token-exchange Lambda in front of an API that already validates JWTs. Too much for a household app |
| Cognito Amplify libraries | Large, opinionated, and by default store tokens in `localStorage` |
| Implicit flow | Deprecated by OAuth 2.1. Tokens appear in the URL |

## Consequences

**Benefits:**
- Nothing survives the tab, so a stolen laptop with the browser closed holds no tokens.
- There are no cookies to forge (no CSRF).
- One auth implementation is shared by both apps.

**Costs we accept:**
- XSS in the running page could still use the in-memory token while the page is open. The strict CSP, the ESLint XSS-sink bans and framework escaping are the defence.
- Every reload goes through Cognito.
- "Sign out of all sessions" (FR-1.4) needs Cognito global sign-out through the API. It comes with the admin features.

## Revisit when

- Reload friction becomes a real complaint. Then consider a backend-for-frontend with HttpOnly cookies, or Cognito's refresh token in an HttpOnly cookie scoped to a token endpoint.
- Cognito adds a standard `end_session_endpoint` or DPoP-bound tokens.
