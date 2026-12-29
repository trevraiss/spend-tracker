// SPDX-License-Identifier: AGPL-3.0-only
// SEC-20(c): the preflight logic against recorded-style API responses: compliant settings, each missing setting,
// and responses the workflow token isn't allowed to read. The responses are synthetic, shaped like GitHub's.

import { describe, expect, it } from 'vitest';
import { runPreflight, summarise, type ApiResponse, type Environment, type Get } from '../src/preflight.ts';

const repo = 'example-owner/spend-tracker';
type Routes = Record<string, ApiResponse>;

function compliant(): Routes {
  return {
    [`/repos/${repo}/environments/dev`]: { status: 200, body: { name: 'dev', protection_rules: [{ type: 'branch_policy' }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } } },
    [`/repos/${repo}/environments/dev/deployment-branch-policies`]: { status: 200, body: { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] } },
    [`/repos/${repo}/environments/prod`]: {
      status: 200,
      body: { name: 'prod', protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { login: 'maintainer' } }] }, { type: 'branch_policy' }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } },
    },
    [`/repos/${repo}/environments/prod/deployment-branch-policies`]: { status: 200, body: { total_count: 1, branch_policies: [{ name: 'v*', type: 'tag' }] } },
    [`/repos/${repo}/rules/branches/main`]: {
      status: 200,
      body: [
        { type: 'pull_request', parameters: { require_code_owner_review: true, required_approving_review_count: 0 } },
        { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'ci' }] } },
        { type: 'non_fast_forward' },
        { type: 'deletion' },
        { type: 'required_signatures' },
        { type: 'required_linear_history' },
      ],
    },
    [`/repos/${repo}/rulesets?targets=tag`]: { status: 200, body: [{ id: 7, name: 'release tags', target: 'tag', enforcement: 'active' }] },
    [`/repos/${repo}/rulesets/7`]: {
      status: 200,
      body: { id: 7, name: 'release tags', target: 'tag', enforcement: 'active', conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } }, rules: [{ type: 'update' }, { type: 'deletion' }, { type: 'required_signatures' }] },
    },
    [`/repos/${repo}/actions/oidc/customization/sub`]: { status: 200, body: { use_default: false, include_claim_keys: ['repository_owner_id', 'repository_id', 'environment', 'job_workflow_ref'] } },
    [`/repos/${repo}/actions/permissions/workflow`]: { status: 200, body: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false } },
  };
}

const getter =
  (routes: Routes): Get =>
  (path) =>
    Promise.resolve(routes[path] ?? { status: 404, body: null });

async function statuses(env: Environment, routes: Routes) {
  return Object.fromEntries((await runPreflight(env, repo, getter(routes))).map((r) => [r.id, r.status]));
}

function edit(path: string, change: (body: Record<string, unknown>) => void): Routes {
  const routes = compliant();
  const body = structuredClone(routes[`/repos/${repo}${path}`]!.body) as Record<string, unknown>;
  change(body);
  routes[`/repos/${repo}${path}`] = { status: 200, body };
  return routes;
}

describe('preflight (SEC-20)', () => {
  it.each<Environment>(['dev', 'prod'])('passes every check for compliant %s settings', async (env) => {
    const results = await runPreflight(env, repo, getter(compliant()));
    expect(results.every((r) => r.status === 'pass')).toBe(true);
    expect(results.map((r) => r.id)).toEqual(
      env === 'prod'
        ? ['environment', 'main-ruleset', 'tag-ruleset', 'oidc-subject', 'workflow-permissions']
        : ['environment', 'main-ruleset', 'oidc-subject', 'workflow-permissions'],
    );
    expect(summarise(env, results).ok).toBe(true);
  });

  it.each<[string, Environment, string, Routes]>([
    ['dev deploys from any branch', 'dev', 'environment', edit('/environments/dev', (b) => (b['deployment_branch_policy'] = null))],
    ['dev also allows another branch', 'dev', 'environment', edit('/environments/dev/deployment-branch-policies', (b) => (b['branch_policies'] = [{ name: 'main', type: 'branch' }, { name: 'feature/*', type: 'branch' }]))],
    ['prod deploys from a branch', 'prod', 'environment', edit('/environments/prod/deployment-branch-policies', (b) => (b['branch_policies'] = [{ name: 'main', type: 'branch' }]))],
    ['prod has no required reviewer', 'prod', 'environment', edit('/environments/prod', (b) => (b['protection_rules'] = [{ type: 'branch_policy' }]))],
    ['main allows force-push', 'dev', 'main-ruleset', edit('/rules/branches/main', (b) => (b as unknown as unknown[]).splice(2, 1))],
    ['main skips code-owner review', 'dev', 'main-ruleset', edit('/rules/branches/main', (b) => (((b as unknown as Record<string, Record<string, unknown>>[])[0]!['parameters']!['require_code_owner_review']) = false))],
    ['main does not require ci', 'dev', 'main-ruleset', edit('/rules/branches/main', (b) => (((b as unknown as Record<string, Record<string, unknown>>[])[1]!['parameters']!['required_status_checks']) = [{ context: 'build' }]))],
    ['release tags can be moved', 'prod', 'tag-ruleset', edit('/rulesets/7', (b) => (b['rules'] = [{ type: 'deletion' }]))],
    ['the tag ruleset is only evaluated', 'prod', 'tag-ruleset', edit('/rulesets?targets=tag', (b) => ((b as unknown as Record<string, unknown>[])[0]!['enforcement'] = 'evaluate'))],
    ['the OIDC subject is the default', 'dev', 'oidc-subject', edit('/actions/oidc/customization/sub', (b) => (b['use_default'] = true))],
    ['the OIDC subject uses names', 'dev', 'oidc-subject', edit('/actions/oidc/customization/sub', (b) => (b['include_claim_keys'] = ['repo', 'environment', 'job_workflow_ref']))],
    ['the token can write by default', 'prod', 'workflow-permissions', edit('/actions/permissions/workflow', (b) => (b['default_workflow_permissions'] = 'write'))],
    ['Actions can approve PRs', 'dev', 'workflow-permissions', edit('/actions/permissions/workflow', (b) => (b['can_approve_pull_request_reviews'] = true))],
  ])('fails when %s', async (_name, env, id, routes) => {
    const result = await statuses(env, routes);
    expect(result[id]).toBe('fail');
    expect(summarise(env, await runPreflight(env, repo, getter(routes))).ok).toBe(false);
  });

  it.each([403, 404])('lists settings the token cannot read (HTTP %i) as manual items, in dev and prod', async (status) => {
    const routes = compliant();
    routes[`/repos/${repo}/actions/permissions/workflow`] = { status, body: null };
    routes[`/repos/${repo}/actions/oidc/customization/sub`] = { status, body: null };
    for (const env of ['dev', 'prod'] as const) {
      const results = await runPreflight(env, repo, getter(routes));
      expect(results.filter((r) => r.status === 'manual').map((r) => r.id)).toEqual(['oidc-subject', 'workflow-permissions']);
      const { ok, markdown } = summarise(env, results);
      expect(ok).toBe(true);
      expect(markdown).toContain(env === 'prod' ? 'Approving the prod deployment acknowledges them' : 'Check the manual items');
    }
  });

  it('fails closed in prod, but not dev, on an unexpected response', async () => {
    const routes = compliant();
    routes[`/repos/${repo}/actions/permissions/workflow`] = { status: 502, body: null };
    expect((await statuses('prod', routes))['workflow-permissions']).toBe('fail');
    expect((await statuses('dev', routes))['workflow-permissions']).toBe('manual');
  });

  it('fails closed in prod when a request throws', async () => {
    const get: Get = (path) => (path.endsWith('/environments/prod') ? Promise.reject(new Error('network down')) : getter(compliant())(path));
    const results = await runPreflight('prod', repo, get);
    expect(results.find((r) => r.id === 'environment')?.status).toBe('fail');
  });
});
