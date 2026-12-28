# ADR-0010: CDK in TypeScript, run natively by Node

- **Status:** Accepted
- **Date:** 2026-12-29
- **Built in:** `infra/` (npm workspace), `deploy.config.schema.json`, `deploy.config.example.json`
- **Related:** solution design §1 (principle 5), §9, SEC-9, SEC-15, [ADR-0007](0007-csharp-native-aot-minimal-api.md), [ADR-0009](0009-two-peer-frontends.md)

## Context

The whole system is deployed by AWS CDK from one config file (§9). The backend is C#, so CDK in C# was a real option. The frontends already need Node and TypeScript, and the repo already has an npm workspace, a shared TypeScript config, ESLint with security rules, and Vitest.

## Decision

- **CDK v2 in TypeScript**, as the `infra` npm workspace. `aws-cdk-lib`, `constructs`, `cdk-nag` and the `aws-cdk` CLI are pinned to exact versions like every other dependency.
- **No build step.** Node 26 runs TypeScript directly (type stripping), so `cdk.json` runs `node bin/app.ts`. The infra `tsconfig.json` sets `erasableSyntaxOnly`, so only syntax Node can strip is allowed (no enums, namespaces or parameter properties), and `tsc` only type-checks.
- **One config, checked before synth.** `deploy.config.schema.json` (JSON Schema 2020-12) is the single definition of the config's shape and limits. `infra/src/config.ts` validates against that same file with Ajv in strict mode, then runs the few checks JSON Schema can't express (for example, `defaultFrontend` must be deployed). Every problem is reported at once. Secure defaults fill omitted optional settings, and the result is frozen.
- **The config is never committed** (§9). CI passes it as `DEPLOY_CONFIG`. Locally, `DEPLOY_CONFIG_FILE` points at a private file, and with neither set the committed example is used, so `cdk synth` and the tests work on a fresh clone. The loader records which source it used, so the deploy guard can refuse anything but the CI secret.
- **Config tests are security tests** (SEC-15, `infra/test/security/config.test.ts`). They show that unsafe configs are rejected: no geo allowlist without an explicit opt-out, `maxAcu` above the cap of 4, AI on without a real model, PITR under 7 days, and localhost callbacks outside dev.

## Alternatives considered

| Option | Why not |
|---|---|
| CDK in C# | One backend language, but a second toolchain for infra tests (cdk-nag and assertions are used most from TypeScript), and the frontends need Node anyway |
| Terraform or OpenTofu | No first-class equivalent of cdk-nag and CDK assertions in the same language as the app; the design relies on CDK custom resources for migrations |
| ts-node, tsx or a `tsc` build for CDK | Extra dependency or build output. Node 26 runs the files directly |
| Validating config with TypeScript types or Zod only | A second definition that drifts from the published schema; deployers and editors need the JSON schema |

## Consequences

**Benefits:**
- One language and toolchain for both frontends and infra, with shared lint and test tooling.
- Deployers get editor completion and validation from the published schema, and synth fails on exactly the same rules.
- No compiled output to keep in step with the source.

**Costs we accept:**
- TypeScript features that need emit (enums, namespaces, parameter properties) can't be used in `infra/`.
- Requires Node 26 or later, which `.nvmrc` and `engines` already pin.
- Ajv's `strictRequired` check is off, because it doesn't follow `if`/`then` branches into parent properties. The schema tests cover those conditions instead.

## Revisit when

- Node's type stripping changes in a way that breaks `node bin/app.ts`.
- A future CDK major drops TypeScript as its primary language, or C# becomes the better-supported option for cdk-nag and assertions.
