// SPDX-License-Identifier: AGPL-3.0-only
// SEC-15: unsafe deployment configs are rejected before anything is synthesised (solution design §10.1).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DeployConfigError, exampleUrl, loadDeployConfig, parseDeployConfig } from '../../src/config.ts';

type Json = Record<string, unknown>;
const example = (): Json => JSON.parse(readFileSync(exampleUrl, 'utf8')) as Json;
const prod = (): Json => ({ ...example(), environment: 'prod', devServerOrigins: [] });
const db = (overrides: Json): Json => ({ ...example(), database: { ...(example()['database'] as Json), ...overrides } });
const ai = (value: Json): Json => ({ ...example(), ai: value });

function problemsOf(raw: unknown): readonly string[] {
  try {
    parseDeployConfig(raw);
  } catch (error) {
    if (error instanceof DeployConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe('deploy.config.example.json', () => {
  it('is valid, so synth and tests work on a fresh clone', () => {
    expect(problemsOf(example())).toEqual([]);
  });

  it('is what loads when no config is supplied, and is marked as the example', () => {
    const { source, config } = loadDeployConfig({});
    expect(source).toBe('example');
    expect(config.environment).toBe('dev');
  });
});

describe('SEC-15: rejected configs', () => {
  it.each<[string, Json, RegExp]>([
    ['empty allowedCountries without allowAllCountries', { ...example(), allowedCountries: [] }, /allowedCountries/],
    ['allowAllCountries with a country list', { ...example(), allowAllCountries: true }, /allowedCountries/],
    ['lowercase country code', { ...example(), allowedCountries: ['au'] }, /allowedCountries\.0/],
    ['maxAcu above the cap', db({ maxAcu: 8 }), /database\.maxAcu/],
    ['maxAcu not a multiple of 0.5', db({ maxAcu: 1.25 }), /database\.maxAcu/],
    ['backupRetentionDays under 7', db({ backupRetentionDays: 6 }), /database\.backupRetentionDays/],
    ['autoPauseSeconds under the Aurora minimum', db({ autoPauseSeconds: 299 }), /database\.autoPauseSeconds/],
    ['cross-region backup to the same region', db({ crossRegionBackupRegion: 'ap-southeast-2' }), /crossRegionBackupRegion/],
    ['AI on with no modelId', ai({ enabled: true, bedrockRegion: 'ap-southeast-2' }), /modelId/],
    ['AI on with the placeholder modelId', ai({ enabled: true, bedrockRegion: 'ap-southeast-2', modelId: '<haiku-class model>' }), /modelId/],
    ['prod with localhost callback origins', { ...prod(), devServerOrigins: ['http://localhost:5173'] }, /devServerOrigins/],
    ['a dev server origin that is not localhost', { ...example(), devServerOrigins: ['http://evil.example:5173'] }, /devServerOrigins\.0/],
    ['a localhost origin smuggling another host', { ...example(), devServerOrigins: ['http://localhost:5173@evil.example'] }, /devServerOrigins\.0/],
    ['a custom domain of localhost', { ...example(), customDomain: { domainName: 'localhost', hostedZoneId: 'Z123456' } }, /customDomain/],
    ['defaultFrontend not deployed', { ...example(), frontends: ['angular'], defaultFrontend: 'react' }, /defaultFrontend/],
    ['no frontends', { ...example(), frontends: [] }, /frontends/],
    ['an unknown setting (typos must not be ignored)', { ...example(), allowedCountry: ['AU'] }, /unknown setting "allowedCountry"/],
    ['an invalid admin email', { ...example(), adminEmail: 'not an email' }, /adminEmail/],
    ['an unknown environment', { ...example(), environment: 'staging' }, /environment/],
  ])('%s', (_name, raw, expected) => {
    const problems = problemsOf(raw);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toMatch(expected);
  });

  it('reports every problem at once, not just the first', () => {
    const problems = problemsOf({ ...db({ maxAcu: 8, backupRetentionDays: 1 }), allowedCountries: [] });
    expect(problems.length).toBeGreaterThanOrEqual(3);
  });
});

describe('accepted configs and defaults', () => {
  it('accepts allowAllCountries when set explicitly with an empty list', () => {
    expect(problemsOf({ ...example(), allowAllCountries: true, allowedCountries: [] })).toEqual([]);
  });

  it('accepts prod without dev server origins', () => {
    expect(problemsOf(prod())).toEqual([]);
  });

  it('accepts AI turned off without a model', () => {
    expect(problemsOf(ai({ enabled: false }))).toEqual([]);
  });

  it('fills secure defaults for omitted optional settings', () => {
    const raw = example();
    for (const key of ['allowAllCountries', 'devServerOrigins', 'customDomain', 'enableWaf', 'auth']) delete raw[key];
    const config = parseDeployConfig(raw);
    expect(config.allowAllCountries).toBe(false);
    expect(config.devServerOrigins).toEqual([]);
    expect(config.customDomain).toBeNull();
    expect(config.enableWaf).toBe(false);
    expect(config.auth).toEqual({ refreshTokenHours: 12, sessionTimeoutMinutes: 60 });
  });

  it.each<[string, Json]>([
    ['a refresh token longer than 30 days', { refreshTokenHours: 721 }],
    ['a session timeout under 5 minutes', { sessionTimeoutMinutes: 4 }],
  ])('rejects %s', (_name, auth) => {
    expect(problemsOf({ ...example(), auth })).not.toEqual([]);
  });

  it('returns a frozen config and leaves the input untouched', () => {
    const raw = example();
    delete raw['enableWaf'];
    const config = parseDeployConfig(raw);
    expect(Object.isFrozen(config.database)).toBe(true);
    expect(raw).not.toHaveProperty('enableWaf');
  });
});

describe('loading from the environment', () => {
  it('prefers DEPLOY_CONFIG and marks it as the secret', () => {
    const { source, config } = loadDeployConfig({ DEPLOY_CONFIG: JSON.stringify(prod()) });
    expect(source).toBe('secret');
    expect(config.environment).toBe('prod');
  });

  it('never echoes the secret when it is not valid JSON', () => {
    const secret = '{"adminEmail": "someone@private.example",';
    expect(() => loadDeployConfig({ DEPLOY_CONFIG: secret })).toThrow(DeployConfigError);
    try {
      loadDeployConfig({ DEPLOY_CONFIG: secret });
    } catch (error) {
      expect(String((error as Error).message)).not.toContain('private.example');
    }
  });
});
