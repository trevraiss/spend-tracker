// SPDX-License-Identifier: AGPL-3.0-only
// SEC-18 (nothing from the config in resource names that reach the public deploy log) and safe alarm address changes.

import { describe, expect, it } from 'vitest';
import { exampleConfig, synth, type Json } from './synth.ts';

const s = synth(exampleConfig({ adminEmail: 'jo.bloggs@household-a.example', alarmEmail: 'on.call@household-b.example' }));

describe('SEC-18: config values in construct names', () => {
  it('puts no part of an email address in any logical ID or construct path', () => {
    const paths = Object.values(s.built.stacks).flatMap((stack) => stack.node.findAll().map((c) => c.node.path));
    const ids = Object.values(s.templates).flatMap((t) => Object.keys((t.toJSON() as { Resources: Json }).Resources));
    expect(ids.length).toBeGreaterThan(0);
    // CDK drops punctuation when it builds a logical ID, so compare letters and digits only.
    const named = [...paths, ...ids].filter((name) => /jobloggs|householda|oncall|householdb/.test(name.toLowerCase().replace(/[^a-z0-9]/g, '')));
    expect(named).toEqual([]);
  });
});

describe('alarm email', () => {
  it('is subscribed to the alarm topic', () => {
    const subscriptions = s.resources('AWS::SNS::Subscription').map(([, r]) => r['Properties'] as Json);
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0]).toMatchObject({ Protocol: 'email', Endpoint: 'on.call@household-b.example' });
    expect(JSON.stringify(subscriptions[0]?.['TopicArn'])).toContain('Alarms');
  });

  it('can be changed: the budget it forces AWS to replace has no fixed name', () => {
    const budgets = s.resources('AWS::Budgets::Budget').map(([, r]) => (r['Properties'] as Json)['Budget'] as Json);
    expect(budgets).toHaveLength(1);
    expect(budgets[0]).not.toHaveProperty('BudgetName');
  });
});
