// SPDX-License-Identifier: AGPL-3.0-only
// Synthesises the real app (the same buildApp() that bin/app.ts uses) for the security tests.

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp, type SpendTrackerApp } from '../../src/app.ts';
import { exampleUrl, parseDeployConfig, type ConfigSource, type DeployConfig } from '../../src/config.ts';

export type Json = Record<string, unknown>;

export function exampleConfig(overrides: Json = {}): DeployConfig {
  return parseDeployConfig({ ...(JSON.parse(readFileSync(exampleUrl, 'utf8')) as Json), ...overrides });
}

export function prodConfig(overrides: Json = {}): DeployConfig {
  return exampleConfig({ environment: 'prod', devServerOrigins: [], ...overrides });
}

export interface Synth {
  readonly built: SpendTrackerApp;
  readonly templates: Record<keyof SpendTrackerApp['stacks'], Template>;
  /** Every resource of a type across all stacks, as [stackName/logicalId, resource]. */
  resources(type: string): Array<[string, Json]>;
}

export function synth(
  config: DeployConfig = exampleConfig(),
  options: { source?: ConfigSource; env?: NodeJS.ProcessEnv } = {},
): Synth {
  const built = buildApp({
    config: { config, source: options.source ?? 'example' },
    env: options.env ?? {},
    outdir: mkdtempSync(join(tmpdir(), 'spend-tracker-cdk-')),
  });
  const templates = Object.fromEntries(
    Object.entries(built.stacks).map(([name, stack]) => [name, Template.fromStack(stack as Stack)]),
  ) as Synth['templates'];
  return {
    built,
    templates,
    resources(type) {
      return Object.entries(built.stacks).flatMap(([stackName]) =>
        Object.entries(templates[stackName as keyof typeof templates].findResources(type)).map(
          ([id, resource]) => [`${stackName}/${id}`, resource as Json] as [string, Json],
        ),
      );
    },
  };
}

/** Normalises an IAM Statement's Action or Resource to an array. */
export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

export interface Statement {
  readonly Effect: string;
  readonly Action?: unknown;
  readonly Resource?: unknown;
  readonly Condition?: Json;
  readonly Principal?: unknown;
}

/** Every IAM policy statement attached to a role, from AWS::IAM::Policy and from roles' inline Policies. */
export function identityStatements(s: Synth): Array<{ where: string; roleRefs: string[]; statement: Statement }> {
  const out: Array<{ where: string; roleRefs: string[]; statement: Statement }> = [];
  for (const [where, policy] of s.resources('AWS::IAM::Policy')) {
    const props = policy['Properties'] as Json;
    const roleRefs = asArray(props['Roles']).map((r) => JSON.stringify(r));
    for (const statement of asArray((props['PolicyDocument'] as Json)['Statement']) as Statement[]) {
      out.push({ where, roleRefs, statement });
    }
  }
  for (const [where, role] of s.resources('AWS::IAM::Role')) {
    const logicalId = where.split('/')[1] ?? '';
    for (const inline of asArray((role['Properties'] as Json)['Policies']) as Json[]) {
      for (const statement of asArray((inline['PolicyDocument'] as Json)['Statement']) as Statement[]) {
        out.push({ where, roleRefs: [JSON.stringify({ Ref: logicalId })], statement });
      }
    }
  }
  return out;
}
