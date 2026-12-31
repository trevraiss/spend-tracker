// SPDX-License-Identifier: AGPL-3.0-only
// Where the deployable artifacts come from, and whether this synth may be deployed at all (solution design §9.1).
//
// Only CI builds deployable artifacts. A synth is marked "ci" only when all of these hold:
//   - it runs in GitHub Actions,
//   - the config came from the DEPLOY_CONFIG environment secret,
//   - the workflow pointed SPEND_TRACKER_ARTIFACTS_DIR at the attested artifacts and confirmed it verified them.
// Anything else is "local": it synthesises normally (for tests and review), but every stack carries a
// CloudFormation rule that can never pass, so the templates can't be deployed by hand.

import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConfigSource, Frontend } from './config.ts';

export type DeployOrigin = 'ci' | 'local';

export interface Artifacts {
  readonly origin: DeployOrigin;
  /** Directory holding the API's Native AOT `bootstrap` binary. */
  readonly apiDir: string;
  /** Directory holding the importer's Native AOT `bootstrap` binary. */
  readonly importerDir: string;
  /** Directory holding the database migrator's Native AOT `bootstrap` binary. */
  readonly migratorDir: string;
  /** Built web app for each frontend (contains index.html). */
  readonly webDir: (frontend: Frontend) => string;
}

/** Placeholder artifacts so `cdk synth` and the tests run on a fresh clone. Never deployable. */
export const fixtureArtifactsDir = fileURLToPath(new URL('../test/fixtures/artifacts/', import.meta.url));

export function resolveArtifacts(
  configSource: ConfigSource,
  frontends: readonly Frontend[],
  env: NodeJS.ProcessEnv = process.env,
): Artifacts {
  const ciDir = env['SPEND_TRACKER_ARTIFACTS_DIR'];
  const origin: DeployOrigin =
    env['GITHUB_ACTIONS'] === 'true' &&
    configSource === 'secret' &&
    ciDir !== undefined &&
    ciDir !== '' &&
    env['SPEND_TRACKER_ARTIFACTS_ATTESTED'] === 'true'
      ? 'ci'
      : 'local';

  const root = origin === 'ci' && ciDir !== undefined ? ciDir : fixtureArtifactsDir;
  const artifacts: Artifacts = {
    origin,
    apiDir: join(root, 'api'),
    importerDir: join(root, 'importer'),
    migratorDir: join(root, 'migrator'),
    webDir: (frontend) => join(root, 'web', frontend),
  };
  const binaries = [artifacts.apiDir, artifacts.importerDir, artifacts.migratorDir].map((dir) => join(dir, 'bootstrap'));
  const required = [...binaries, ...frontends.map((f) => join(artifacts.webDir(f), 'index.html'))];
  const missing = required.filter((path) => !existsSync(path));
  if (origin === 'ci' && missing.length > 0) {
    throw new Error(`Attested artifacts are incomplete; missing: ${missing.join(', ')}`);
  }
  // Lambda can't start a bootstrap that isn't executable, and CDK zips it with the mode it has here.
  // Windows has no execute bit; CI deploys only from Linux.
  for (const binary of origin === 'ci' && process.platform !== 'win32' ? binaries : []) {
    if ((statSync(binary).mode & 0o111) === 0) throw new Error(`Attested ${binary} is not executable, so Lambda could not start it`);
  }
  return artifacts;
}
