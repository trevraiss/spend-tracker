// SPDX-License-Identifier: AGPL-3.0-only
// Only CI deploys (solution design §9.1, ADR-16): templates synthesised anywhere else can't be deployed.

import { chmodSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveArtifacts } from '../../src/artifacts.ts';
import { prodConfig, synth, type Json } from './synth.ts';

function fakeArtifacts(frontends: string[] = ['react', 'angular']): string {
  const dir = mkdtempSync(join(tmpdir(), 'spend-tracker-artifacts-'));
  for (const name of ['api', 'importer', 'migrator']) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'bootstrap'), 'binary', { mode: 0o755 });
  }
  for (const f of frontends) {
    mkdirSync(join(dir, 'web', f), { recursive: true });
    writeFileSync(join(dir, 'web', f, 'index.html'), '<!doctype html>');
  }
  return dir;
}

const ci = (dir: string): NodeJS.ProcessEnv => ({
  GITHUB_ACTIONS: 'true',
  SPEND_TRACKER_ARTIFACTS_DIR: dir,
  SPEND_TRACKER_ARTIFACTS_ATTESTED: 'true',
});

describe('deploy origin', () => {
  it('is "ci" only in GitHub Actions, with the config secret and attested artifacts', () => {
    expect(resolveArtifacts('secret', ['react'], ci(fakeArtifacts())).origin).toBe('ci');
  });

  it.each<[string, 'secret' | 'file' | 'example', (dir: string) => NodeJS.ProcessEnv]>([
    ['outside GitHub Actions', 'secret', (dir) => ({ ...ci(dir), GITHUB_ACTIONS: undefined })],
    ['with a local config file', 'file', ci],
    ['with the example config', 'example', ci],
    ['without the attestation flag', 'secret', (dir) => ({ ...ci(dir), SPEND_TRACKER_ARTIFACTS_ATTESTED: undefined })],
    ['without an artifacts directory', 'secret', (dir) => ({ ...ci(dir), SPEND_TRACKER_ARTIFACTS_DIR: undefined })],
  ])('is "local" %s', (_name, source, env) => {
    expect(resolveArtifacts(source, ['react'], env(fakeArtifacts())).origin).toBe('local');
  });

  it('fails in CI when an attested artifact is missing, instead of deploying placeholders', () => {
    expect(() => resolveArtifacts('secret', ['react', 'angular'], ci(fakeArtifacts(['react'])))).toThrow(/angular/);
  });

  it.skipIf(process.platform === 'win32').each(['api', 'importer', 'migrator'])('fails in CI when the %s binary lost its execute bit', (name) => {
    const dir = fakeArtifacts();
    chmodSync(join(dir, name, 'bootstrap'), 0o644);
    expect(() => resolveArtifacts('secret', ['react'], ci(dir))).toThrow(/not executable/);
  });
});

describe('deploy guard in the templates', () => {
  it('makes every locally synthesised stack undeployable', () => {
    const s = synth();
    for (const [name, template] of Object.entries(s.templates)) {
      const json = template.toJSON() as Json;
      expect((json['Parameters'] as Json)['DeployOrigin'], name).toMatchObject({ AllowedValues: ['local'], Default: 'local' });
      expect(JSON.stringify((json['Rules'] as Json)['OnlyCiDeploys']), name).toContain('"ci"');
    }
  });

  it('marks CI synths with attested artifacts as deployable', () => {
    const s = synth(prodConfig(), { source: 'secret', env: ci(fakeArtifacts()) });
    for (const template of Object.values(s.templates)) {
      expect(((template.toJSON() as Json)['Parameters'] as Json)['DeployOrigin']).toMatchObject({ AllowedValues: ['ci'] });
    }
  });

  it('turns on termination protection in prod only', () => {
    const prod = synth(prodConfig());
    for (const stack of Object.values(prod.built.stacks)) expect(stack.terminationProtection, stack.stackName).toBe(true);
    const dev = synth();
    for (const stack of Object.values(dev.built.stacks)) expect(stack.terminationProtection, stack.stackName).toBe(false);
  });

  it('refuses configs that need the not-yet-built Edge stack', () => {
    expect(() => synth(prodConfig({ enableWaf: true }))).toThrow(/Edge stack/);
  });
});
