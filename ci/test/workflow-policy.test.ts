// SPDX-License-Identifier: AGPL-3.0-only
// SEC-17(b): every workflow in .github/workflows follows the §9.2 rules, and each rule really fires.

import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkWorkflow, checkWorkflowDir } from '../src/workflow-policy.ts';

const workflowsDir = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));
const sha = 'a'.repeat(40);

/** A workflow that passes every rule; each test below breaks exactly one thing. */
const good = (overrides: { file?: string; body?: string } = {}) => ({
  file: overrides.file ?? 'ci.yml',
  source:
    overrides.body ??
    `
on: { pull_request: {} }
permissions: {}
jobs:
  test:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    permissions: { contents: read }
    steps:
      - uses: actions/checkout@${sha} # v7.0.1
        with: { persist-credentials: false }
      - run: npm test
        env: { REF: "\${{ github.ref }}" }
`,
});
const rules = (file: string, source: string) => checkWorkflow(file, source).map((v) => v.rule);

describe('workflow policy (SEC-17b)', () => {
  it('passes for every workflow in the repo', () => {
    const { files, violations } = checkWorkflowDir(workflowsDir);
    expect(files).toContain('ci.yml');
    expect(violations).toEqual([]);
  });

  it('accepts the reference workflow', () => {
    const { file, source } = good();
    expect(checkWorkflow(file, source)).toEqual([]);
  });

  it.each<[string, string, string]>([
    ['top-level-permissions', 'permissions: {}', 'permissions: { contents: read }'],
    ['top-level-permissions', 'permissions: {}\n', '\n'],
    ['banned-trigger', 'on: { pull_request: {} }', 'on: { pull_request_target: {} }'],
    ['banned-trigger', 'on: { pull_request: {} }', 'on: { workflow_run: { workflows: [ci] } }'],
    ['id-token-scope', 'permissions: { contents: read }', 'permissions: { contents: read, id-token: write }'],
    ['no-blanket-permissions', 'permissions: { contents: read }', 'permissions: write-all'],
    ['pinned-actions', `actions/checkout@${sha}`, 'actions/checkout@v7'],
    ['pinned-actions', `actions/checkout@${sha}`, 'actions/checkout@main'],
    ['checkout-credentials', 'with: { persist-credentials: false }', 'with: { fetch-depth: 0 }'],
    ['no-expressions-in-run', 'run: npm test', 'run: echo "${{ github.event.pull_request.title }}"'],
    ['no-self-hosted', 'runs-on: ubuntu-24.04', 'runs-on: [self-hosted, linux]'],
    ['job-timeout', 'timeout-minutes: 10\n', '\n'],
  ])('fails %s', (rule, from, to) => {
    const { file, source } = good();
    expect(source).toContain(from);
    expect(rules(file, source.replace(from, to))).toContain(rule);
  });

  it('allows id-token: write in deploy.yml, bootstrap.yml and build.yml, and in jobs that call deploy or build', () => {
    const withIdToken = good().source.replace('permissions: { contents: read }', 'permissions: { contents: read, id-token: write }');
    const inEnvironment = withIdToken.replace('    timeout-minutes: 10\n', '    timeout-minutes: 10\n    environment: build\n');
    for (const file of ['deploy.yml', 'bootstrap.yml', 'build.yml']) expect(rules(file, inEnvironment)).toEqual([]);
    const caller = (callee: string, extra = '') => `
on: { push: { branches: [main] } }
permissions: {}
jobs:
  deploy:
    uses: ${callee}
    permissions: { contents: read, id-token: write }
${extra}`;
    const onlyConfig = '    secrets: { DEPLOY_CONFIG: "${{ secrets.DEPLOY_CONFIG }}" }\n';
    const config = onlyConfig.replace(' }\n', ', AWS_DEPLOY_ROLE_ARN: "${{ secrets.AWS_DEPLOY_ROLE_ARN }}" }\n');
    expect(rules('main.yml', caller('./.github/workflows/deploy.yml', config))).toEqual([]);
    expect(rules('main.yml', caller('./.github/workflows/build.yml'))).toEqual([]);
    expect(rules('main.yml', caller('./.github/workflows/other.yml'))).toContain('id-token-scope');
    expect(rules('main.yml', caller(`someone/workflows/.github/workflows/deploy.yml@${sha}`))).toContain('id-token-scope');

    // Callers pass deploy.yml its secrets by name, and nothing else gets any.
    for (const extra of ['', onlyConfig, '    secrets: inherit\n', config.replace(' }\n', ', OTHER: x }\n')]) {
      expect(rules('main.yml', caller('./.github/workflows/deploy.yml', extra))).toEqual(['caller-secrets']);
    }
    for (const extra of ['    secrets: inherit\n', config]) {
      expect(rules('main.yml', caller('./.github/workflows/build.yml', extra))).toEqual(['caller-secrets']);
    }
  });

  it('requires an environment on every job that requests an OIDC token, and only the secret-free one in build.yml', () => {
    const job = (environment: string) =>
      good().source
        .replace('permissions: { contents: read }', 'permissions: { contents: read, id-token: write }')
        .replace('    timeout-minutes: 10\n', `    timeout-minutes: 10\n${environment}`);
    for (const file of ['deploy.yml', 'bootstrap.yml', 'build.yml']) expect(rules(file, job(''))).toEqual(['id-token-environment']);
    expect(rules('deploy.yml', job('    environment: dev\n'))).toEqual([]);
    expect(rules('build.yml', job('    environment: { name: build }\n'))).toEqual([]);
    for (const env of ['dev', 'prod', '${{ inputs.environment }}']) {
      expect(rules('build.yml', job(`    environment: ${env}\n`))).toEqual(['id-token-environment']);
    }
  });

  it('refuses an AWS role ARN from a variable, which the public log would show', () => {
    const signIn = (source: string) =>
      `${good().source.trimEnd()}\n      - uses: aws-actions/configure-aws-credentials@${sha} # v6\n        with: { role-to-assume: "\${{ ${source} }}" }\n`;
    expect(rules('deploy.yml', signIn('vars.AWS_DEPLOY_ROLE_ARN'))).toEqual(['role-arn-secret']);
    expect(rules('deploy.yml', signIn('secrets.AWS_DEPLOY_ROLE_ARN'))).toEqual([]);
  });

  it('requires docker actions to be pinned by digest', () => {
    const { file, source } = good();
    const docker = source.replace(`actions/checkout@${sha} # v7.0.1\n        with: { persist-credentials: false }`, 'docker://alpine:3');
    expect(rules(file, docker)).toContain('pinned-actions');
    expect(rules(file, docker.replace('docker://alpine:3', `docker://alpine@sha256:${'b'.repeat(64)}`))).toEqual([]);
  });

  it('bans every kind of cache in build.yml only', () => {
    const step = (s: string) =>
      good().source.replace('      - run: npm test\n', `      - ${s}\n      - run: npm test\n`);
    const cases = [
      `uses: actions/cache@${sha}`,
      `uses: actions/cache/restore@${sha}`,
      `uses: actions/setup-node@${sha}\n        with: { node-version-file: .nvmrc, package-manager-cache: false, cache: npm }`,
      `uses: actions/setup-node@${sha}\n        with: { node-version-file: .nvmrc }`,
      `uses: actions/setup-dotnet@${sha}\n        with: { cache: true }`,
    ];
    for (const c of cases) {
      expect(rules('build.yml', step(c))).toContain('no-cache-in-build');
      expect(rules('ci.yml', step(c))).not.toContain('no-cache-in-build');
    }
    const clean = step(`uses: actions/setup-node@${sha}\n        with: { node-version-file: .nvmrc, package-manager-cache: false }`);
    expect(rules('build.yml', clean)).toEqual([]);
  });
});
