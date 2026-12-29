// SPDX-License-Identifier: AGPL-3.0-only
// SEC-20: preflight before every deploy (solution design §9.2, G6, G8). Reads the repository's settings through
// the GitHub API and compares them with the §9.2 checklist.
//
//   node ci/src/preflight.ts <dev|prod>
//
// Each check passes, fails, or is "manual" when the workflow token isn't allowed to read that setting.
// - A failed check always fails the job: deploying with wrong settings is the risk this guards against.
// - Manual items are listed in the job summary. For prod, the deploy job is gated by the prod environment's
//   required reviewer, who sees this summary first: approving the deployment acknowledges the manual items.
// - Anything unexpected (a 5xx, a malformed response) fails in prod and is a manual item in dev: prod fails closed.

import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Environment = 'dev' | 'prod';
export type Status = 'pass' | 'fail' | 'manual';
export interface CheckResult {
  readonly id: string;
  readonly title: string;
  readonly status: Status;
  readonly detail: string;
}
export interface ApiResponse {
  readonly status: number;
  readonly body: unknown;
}
export type Get = (path: string) => Promise<ApiResponse>;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The required status check and branch/tag patterns from §9.2. */
export const expected = {
  requiredCheck: 'ci',
  devBranch: 'main',
  prodTag: 'v*',
  tagRef: 'refs/tags/v*',
  oidcClaims: ['repository_owner_id', 'repository_id', 'environment', 'job_workflow_ref'],
} as const;

class Unreadable extends Error {}
class Unexpected extends Error {}

async function read(get: Get, path: string): Promise<unknown> {
  let response: ApiResponse;
  try {
    response = await get(path);
  } catch (error) {
    throw new Unexpected(`request failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 401 || response.status === 403) throw new Unreadable(`HTTP ${String(response.status)}: the workflow token can't read this`);
  if (response.status === 404) throw new Unreadable('HTTP 404: missing, or not visible to the workflow token');
  if (response.status !== 200) throw new Unexpected(`HTTP ${String(response.status)}`);
  return response.body;
}

type Check = (get: Get, repo: string) => Promise<string>; // resolves with a detail when it passes; throws otherwise
class Failed extends Error {}
const fail = (message: string): never => {
  throw new Failed(message);
};

const environmentCheck =
  (env: Environment): Check =>
  async (get, repo) => {
    const body = await read(get, `/repos/${repo}/environments/${env}`);
    if (!isObj(body)) throw new Unexpected('malformed environment response');
    const policy = body['deployment_branch_policy'];
    if (!isObj(policy) || policy['custom_branch_policies'] !== true) {
      fail(`environment ${env} must restrict deployments with a custom ${env === 'dev' ? 'branch' : 'tag'} rule`);
    }
    const list = await read(get, `/repos/${repo}/environments/${env}/deployment-branch-policies`);
    const policies = isObj(list) ? asArray(list['branch_policies']).filter(isObj) : [];
    const rules = policies.map((p) => `${String(p['type'] ?? 'branch')}:${String(p['name'])}`).sort();
    const want = env === 'dev' ? `branch:${expected.devBranch}` : `tag:${expected.prodTag}`;
    if (rules.length !== 1 || rules[0] !== want) fail(`environment ${env} must allow only ${want}; found ${rules.join(', ') || 'none'}`);
    if (env === 'prod') {
      const reviewers = asArray(body['protection_rules'])
        .filter(isObj)
        .filter((r) => r['type'] === 'required_reviewers')
        .flatMap((r) => asArray(r['reviewers']));
      if (reviewers.length === 0) fail('environment prod must have a required reviewer');
      return `deploys only from ${want}, with ${String(reviewers.length)} required reviewer(s)`;
    }
    return `deploys only from ${want}`;
  };

const mainRulesetCheck: Check = async (get, repo) => {
  const rules = asArray(await read(get, `/repos/${repo}/rules/branches/${expected.devBranch}`)).filter(isObj);
  const byType = new Map(rules.map((r) => [String(r['type']), r]));
  const missing = ['pull_request', 'required_status_checks', 'non_fast_forward', 'deletion', 'required_signatures', 'required_linear_history']
    .filter((t) => !byType.has(t));
  if (missing.length > 0) fail(`the main branch rules are missing: ${missing.join(', ')}`);
  const pr = byType.get('pull_request')?.['parameters'];
  if (!isObj(pr) || pr['require_code_owner_review'] !== true) fail('main must require code-owner review');
  const checks = byType.get('required_status_checks')?.['parameters'];
  const contexts = isObj(checks) ? asArray(checks['required_status_checks']).filter(isObj).map((c) => c['context']) : [];
  if (!contexts.includes(expected.requiredCheck)) fail(`main must require the "${expected.requiredCheck}" status check`);
  return 'PRs, code-owner review, the ci check, signed commits, linear history, no force-push or deletion';
};

const tagRulesetCheck: Check = async (get, repo) => {
  const list = asArray(await read(get, `/repos/${repo}/rulesets?targets=tag`)).filter(isObj);
  for (const summary of list.filter((r) => r['target'] === 'tag' && r['enforcement'] === 'active')) {
    const ruleset = await read(get, `/repos/${repo}/rulesets/${String(summary['id'])}`);
    if (!isObj(ruleset)) continue;
    const conditions = ruleset['conditions'];
    const refName = isObj(conditions) ? conditions['ref_name'] : undefined;
    const include = isObj(refName) ? asArray(refName['include']) : [];
    const types = new Set(asArray(ruleset['rules']).filter(isObj).map((r) => r['type']));
    if (include.includes(expected.tagRef) && types.has('update') && types.has('deletion')) {
      return `ruleset "${String(ruleset['name'])}" blocks updating and deleting ${expected.tagRef}`;
    }
  }
  return fail(`no active tag ruleset blocks updating and deleting ${expected.tagRef}`);
};

const oidcCheck: Check = async (get, repo) => {
  const body = await read(get, `/repos/${repo}/actions/oidc/customization/sub`);
  if (!isObj(body)) throw new Unexpected('malformed OIDC customisation response');
  const keys = asArray(body['include_claim_keys']).map(String);
  if (body['use_default'] !== false || JSON.stringify(keys) !== JSON.stringify(expected.oidcClaims)) {
    fail(`the OIDC subject must be customised to exactly ${expected.oidcClaims.join(', ')} (ADR-0019)`);
  }
  return `subject claims: ${keys.join(', ')}`;
};

const workflowPermissionsCheck: Check = async (get, repo) => {
  const body = await read(get, `/repos/${repo}/actions/permissions/workflow`);
  if (!isObj(body)) throw new Unexpected('malformed workflow permissions response');
  if (body['default_workflow_permissions'] !== 'read') fail('the default GITHUB_TOKEN permission must be read-only');
  if (body['can_approve_pull_request_reviews'] !== false) fail('Actions must not be able to approve pull requests');
  return 'read-only GITHUB_TOKEN; Actions cannot approve PRs';
};

export function checksFor(env: Environment): Array<{ id: string; title: string; run: Check }> {
  return [
    { id: 'environment', title: `Environment "${env}" deployment rules`, run: environmentCheck(env) },
    { id: 'main-ruleset', title: 'Ruleset on main', run: mainRulesetCheck },
    ...(env === 'prod' ? [{ id: 'tag-ruleset', title: 'Ruleset on release tags', run: tagRulesetCheck }] : []),
    { id: 'oidc-subject', title: 'OIDC subject claim customised', run: oidcCheck },
    { id: 'workflow-permissions', title: 'Default workflow permissions', run: workflowPermissionsCheck },
  ];
}

export async function runPreflight(env: Environment, repo: string, get: Get): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const { id, title, run } of checksFor(env)) {
    try {
      results.push({ id, title, status: 'pass', detail: await run(get, repo) });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const status: Status =
        error instanceof Failed ? 'fail' : error instanceof Unreadable ? 'manual' : env === 'prod' ? 'fail' : 'manual';
      results.push({ id, title, status, detail });
    }
  }
  return results;
}

export function summarise(env: Environment, results: readonly CheckResult[]): { ok: boolean; markdown: string } {
  const icon: Record<Status, string> = { pass: '✅', fail: '❌', manual: '⚠️ manual' };
  const rows = results.map((r) => `| ${icon[r.status]} | ${r.title} | ${r.detail.replaceAll('|', '\\|')} |`);
  const manual = results.filter((r) => r.status === 'manual');
  const ok = results.every((r) => r.status !== 'fail');
  const note =
    manual.length === 0
      ? ''
      : env === 'prod'
        ? '\n**Check the manual items above in the repository settings. Approving the prod deployment acknowledges them.**\n'
        : '\nCheck the manual items above in the repository settings.\n';
  return {
    ok,
    markdown: `### Preflight (${env}): ${ok ? 'passed' : 'FAILED'}\n\n| | Check | Detail |\n|---|---|---|\n${rows.join('\n')}\n${note}`,
  };
}

async function main(env: string | undefined): Promise<void> {
  if (env !== 'dev' && env !== 'prod') throw new Error('usage: preflight.ts <dev|prod>');
  const repo = process.env['GITHUB_REPOSITORY'];
  const token = process.env['GITHUB_TOKEN'];
  const api = process.env['GITHUB_API_URL'] ?? 'https://api.github.com';
  if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN must be set');
  const get: Get = async (path) => {
    const response = await fetch(`${api}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    });
    return { status: response.status, body: response.ok ? ((await response.json()) as unknown) : null };
  };
  const { ok, markdown } = summarise(env, await runPreflight(env, repo, get));
  console.log(markdown);
  const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
  if (summaryFile) appendFileSync(summaryFile, `${markdown}\n`);
  if (!ok) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv[2]);
}
