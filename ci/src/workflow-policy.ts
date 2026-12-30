// SPDX-License-Identifier: AGPL-3.0-only
// SEC-17(b): the workflow rules of solution design §9.2, checked on every PR. zizmor and actionlint run alongside
// (SEC-17a); these are the project-specific rules they don't know about.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export interface Violation {
  readonly file: string;
  readonly job?: string;
  readonly rule: string;
  readonly message: string;
}

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Workflows whose own jobs may request an OIDC token, and why (see §9.2):
 *  deploy.yml and bootstrap.yml assume the AWS roles, which trust only those two files (ADR-0019);
 *  build.yml signs attestations with Sigstore, and can't assume an AWS role. */
export const idTokenWorkflows = ['deploy.yml', 'bootstrap.yml', 'build.yml'];
/** Reusable workflows a caller job may grant id-token to, since a callee can't exceed its caller's permissions. */
export const idTokenCallees = ['./.github/workflows/deploy.yml', './.github/workflows/build.yml'];

/** The environment build.yml signs in. It holds no secrets or variables, and no AWS role trusts it. */
export const buildEnvironment = 'build';

/** What a job calling deploy.yml passes: exactly the environment secrets it needs, by name. */
const deploySecrets = {
  DEPLOY_CONFIG: '${{ secrets.DEPLOY_CONFIG }}',
  AWS_DEPLOY_ROLE_ARN: '${{ secrets.AWS_DEPLOY_ROLE_ARN }}',
};

const pinned = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/;

function permissionViolations(file: string, job: string | undefined, permissions: unknown, mayUseIdToken: boolean) {
  const out: Violation[] = [];
  if (permissions === 'write-all' || permissions === 'read-all') {
    out.push({ file, job, rule: 'no-blanket-permissions', message: `permissions: ${permissions} is not allowed` });
  }
  if (isObj(permissions) && permissions['id-token'] === 'write' && !mayUseIdToken) {
    out.push({
      file,
      job,
      rule: 'id-token-scope',
      message: `id-token: write is only allowed in ${idTokenWorkflows.join(', ')} or in a job calling ${idTokenCallees.join(' or ')}`,
    });
  }
  return out;
}

function usesViolations(file: string, job: string, uses: unknown): Violation[] {
  if (typeof uses !== 'string' || uses.startsWith('./')) return [];
  if (uses.startsWith('docker://')) {
    return uses.includes('@sha256:')
      ? []
      : [{ file, job, rule: 'pinned-actions', message: `${uses} must be pinned by @sha256 digest` }];
  }
  return pinned.test(uses)
    ? []
    : [{ file, job, rule: 'pinned-actions', message: `${uses} must be pinned to a full 40-character commit SHA` }];
}

export function checkWorkflow(file: string, source: string): Violation[] {
  const doc: unknown = parse(source);
  if (!isObj(doc)) return [{ file, rule: 'parse', message: 'not a YAML mapping' }];
  const out: Violation[] = [];

  const top = doc['permissions'];
  if (!isObj(top) || Object.keys(top).length !== 0) {
    out.push({ file, rule: 'top-level-permissions', message: 'must declare top-level permissions: {}' });
  }

  const on = doc['on'];
  const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on.map(String) : isObj(on) ? Object.keys(on) : [];
  for (const banned of ['pull_request_target', 'workflow_run']) {
    if (triggers.includes(banned)) out.push({ file, rule: 'banned-trigger', message: `${banned} is not allowed` });
  }

  const jobs = isObj(doc['jobs']) ? doc['jobs'] : {};
  for (const [name, value] of Object.entries(jobs)) {
    if (!isObj(value)) continue;
    const callee = typeof value['uses'] === 'string' ? value['uses'] : undefined;
    const mayUseIdToken = idTokenWorkflows.includes(file) || (callee !== undefined && idTokenCallees.includes(callee));
    out.push(...permissionViolations(file, name, value['permissions'], mayUseIdToken));
    out.push(...usesViolations(file, name, callee));
    // An unpassed environment secret is silently empty in a reusable workflow, and "inherit" would hand over every
    // secret, so callers pass deploy.yml exactly the ones it needs and other workflows none.
    if (callee !== undefined) {
      const passed = value['secrets'] === undefined ? '{}' : JSON.stringify(value['secrets']);
      const want = callee === './.github/workflows/deploy.yml' ? JSON.stringify(deploySecrets) : '{}';
      if (passed !== want) {
        out.push({ file, job: name, rule: 'caller-secrets', message: `a job calling ${callee} must pass exactly these secrets: ${want}` });
      }
    }
    if (callee !== undefined) continue; // A reusable-workflow call has no steps or runner of its own.

    // The customised OIDC subject includes the environment, so a token request without one fails (ADR-0019).
    // build.yml only signs, so its environment is the one with no secrets, never dev or prod.
    const permissions = value['permissions'];
    if (isObj(permissions) && permissions['id-token'] === 'write') {
      const environment = isObj(value['environment']) ? value['environment']['name'] : value['environment'];
      if (typeof environment !== 'string' || environment === '') {
        out.push({ file, job: name, rule: 'id-token-environment', message: 'a job with id-token: write must set environment' });
      } else if (file === 'build.yml' && environment !== buildEnvironment) {
        out.push({ file, job: name, rule: 'id-token-environment', message: `build.yml may only use the ${buildEnvironment} environment` });
      }
    }

    const runsOn = JSON.stringify(value['runs-on'] ?? '');
    if (/self-hosted/i.test(runsOn)) {
      out.push({ file, job: name, rule: 'no-self-hosted', message: 'self-hosted runners are never used on this public repo' });
    }
    if (typeof value['timeout-minutes'] !== 'number') {
      out.push({ file, job: name, rule: 'job-timeout', message: 'every job sets timeout-minutes' });
    }

    const steps = Array.isArray(value['steps']) ? value['steps'].filter(isObj) : [];
    for (const step of steps) {
      const uses = typeof step['uses'] === 'string' ? step['uses'] : '';
      const withs = isObj(step['with']) ? step['with'] : {};
      out.push(...usesViolations(file, name, step['uses']));

      if (/^actions\/checkout@/.test(uses) && String(withs['persist-credentials']) !== 'false') {
        out.push({ file, job: name, rule: 'checkout-credentials', message: 'actions/checkout needs persist-credentials: false' });
      }
      if (String(withs['role-to-assume'] ?? '').includes('vars.')) {
        out.push({ file, job: name, rule: 'role-arn-secret', message: 'role-to-assume must come from a secret: the public log shows variables, and the ARN contains the AWS account ID' });
      }
      if (typeof step['run'] === 'string' && step['run'].includes('${{')) {
        out.push({
          file,
          job: name,
          rule: 'no-expressions-in-run',
          message: 'no ${{ }} inside run: pass values through env: instead',
        });
      }
      if (file === 'build.yml') {
        const usesCache =
          /^actions\/cache(\/|@)/.test(uses) ||
          'cache' in withs ||
          'cache-dependency-path' in withs ||
          (/^actions\/setup-node@/.test(uses) && String(withs['package-manager-cache']) !== 'false');
        if (usesCache) {
          out.push({ file, job: name, rule: 'no-cache-in-build', message: 'build.yml uses no caches (set package-manager-cache: false on setup-node)' });
        }
      }
    }
  }
  return out;
}

export function checkWorkflowDir(dir: string): { files: string[]; violations: Violation[] } {
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  return { files, violations: files.flatMap((f) => checkWorkflow(f, readFileSync(join(dir, f), 'utf8'))) };
}
