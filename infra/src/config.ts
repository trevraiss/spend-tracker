// SPDX-License-Identifier: AGPL-3.0-only
// Loads and checks the deployment config (solution design §9, SEC-15). The JSON schema at the repo root is the
// source of truth for shape and limits; checks that JSON Schema can't express are in semanticErrors().

import { readFileSync } from 'node:fs';
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';

export type Frontend = 'react' | 'angular';

export interface DeployConfig {
  readonly environment: 'dev' | 'prod';
  readonly region: string;
  readonly adminEmail: string;
  readonly alarmEmail: string;
  readonly allowedCountries: readonly string[];
  readonly allowAllCountries: boolean;
  readonly baseCurrency: string;
  readonly frontends: readonly Frontend[];
  readonly defaultFrontend: Frontend;
  readonly devServerOrigins: readonly string[];
  readonly customDomain: { readonly domainName: string; readonly hostedZoneId: string } | null;
  readonly enableWaf: boolean;
  readonly auth: { readonly refreshTokenHours: number; readonly sessionTimeoutMinutes: number };
  readonly ai:
    | { readonly enabled: false; readonly bedrockRegion?: string; readonly modelId?: string }
    | { readonly enabled: true; readonly bedrockRegion: string; readonly modelId: string };
  readonly database: {
    readonly maxAcu: number;
    readonly autoPauseSeconds: number;
    readonly backupRetentionDays: number;
    readonly crossRegionBackupRegion: string | null;
  };
  readonly rawFileRetentionDays: number;
  readonly monthlyBudgetUsd: number;
}

/** Where a loaded config came from. Only "secret" may ever be deployed (enforced by the deploy guard). */
export type ConfigSource = 'secret' | 'file' | 'example';

export class DeployConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Invalid deployment config:\n  - ${problems.join('\n  - ')}`);
    this.name = 'DeployConfigError';
    this.problems = problems;
  }
}

const repoRoot = new URL('../../', import.meta.url);
export const schemaUrl = new URL('deploy.config.schema.json', repoRoot);
export const exampleUrl = new URL('deploy.config.example.json', repoRoot);

// Deliberately simple: one @, no spaces, a dot in the domain. Cognito does the real delivery check.
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validate = (() => {
  // strictRequired is off because it doesn't look through if/then into the parent's properties.
  // The rest of strict mode stays on, so unknown keywords and type mistakes in the schema still fail.
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, useDefaults: true });
  ajv.addFormat('email', emailPattern);
  return ajv.compile(JSON.parse(readFileSync(schemaUrl, 'utf8')) as object);
})();

function describe(error: ErrorObject): string {
  const where = error.instancePath === '' ? '(root)' : error.instancePath.slice(1).replaceAll('/', '.');
  if (error.keyword === 'additionalProperties') {
    return `${where}: unknown setting "${String(error.params['additionalProperty'])}"`;
  }
  return `${where}: ${error.message ?? error.keyword}`;
}

function semanticErrors(config: DeployConfig): string[] {
  const problems: string[] = [];
  if (!config.frontends.includes(config.defaultFrontend)) {
    problems.push(`defaultFrontend: "${config.defaultFrontend}" is not one of the deployed frontends`);
  }
  if (config.ai.enabled && /[<>]/.test(config.ai.modelId)) {
    problems.push('ai.modelId: replace the placeholder with a real Bedrock model or inference profile ID');
  }
  if (config.database.crossRegionBackupRegion === config.region) {
    problems.push('database.crossRegionBackupRegion: must differ from region');
  }
  return problems;
}

/** Checks a parsed config and fills in defaults. Throws DeployConfigError listing every problem found. */
export function parseDeployConfig(raw: unknown): DeployConfig {
  // Work on a copy: Ajv applies defaults in place.
  const candidate: unknown = structuredClone(raw);
  if (!validate(candidate)) {
    // Ajv reports the failing if/then/else branch as well as the real cause; the real cause is enough.
    const problems = (validate.errors ?? []).filter((e) => e.keyword !== 'if').map(describe);
    throw new DeployConfigError([...new Set(problems)]);
  }
  const config = candidate as DeployConfig;
  const problems = semanticErrors(config);
  if (problems.length > 0) throw new DeployConfigError(problems);
  return deepFreeze(config);
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Never echo the text: it is a secret in CI.
    throw new DeployConfigError([`${label} is not valid JSON`]);
  }
}

/**
 * Finds the config for synth:
 * - DEPLOY_CONFIG: the JSON itself, from the GitHub Environment secret (CI).
 * - DEPLOY_CONFIG_FILE: a path to a local file, for trying a config with `cdk synth`.
 * - otherwise the committed example, so `cdk synth` and the tests work on a fresh clone.
 */
export function loadDeployConfig(env: NodeJS.ProcessEnv = process.env): { config: DeployConfig; source: ConfigSource } {
  const secret = env['DEPLOY_CONFIG'];
  if (secret !== undefined && secret.trim() !== '') {
    return { config: parseDeployConfig(parseJson(secret, 'DEPLOY_CONFIG')), source: 'secret' };
  }
  const file = env['DEPLOY_CONFIG_FILE'];
  if (file !== undefined && file.trim() !== '') {
    return { config: parseDeployConfig(parseJson(readFileSync(file, 'utf8'), file)), source: 'file' };
  }
  return { config: parseDeployConfig(parseJson(readFileSync(exampleUrl, 'utf8'), 'deploy.config.example.json')), source: 'example' };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
