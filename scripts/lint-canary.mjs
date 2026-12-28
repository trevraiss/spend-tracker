// SPDX-License-Identifier: AGPL-3.0-only
// Frontend counterpart of the backend analyzer canary (SEC-3a): lints web/lint-canary, which is ignored by the
// normal lint run and contains one deliberate violation per security rule. Fails unless every violation is
// reported, so the rules can't be weakened or switched off without CI noticing.

import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const eslint = new ESLint({ cwd: root, ignore: false });
const results = await eslint.lintFiles(['web/lint-canary/violations.tsx']);

// Each entry: the line marker comment in violations.tsx, and the rule that must fire on that line.
const expected = [
  ['canary:eval', 'no-eval'],
  ['canary:function', 'no-new-func'],
  ['canary:dangerously-set', 'no-restricted-syntax'],
  ['canary:bypass', 'no-restricted-syntax'],
  ['canary:inner-html', 'no-restricted-syntax'],
  ['canary:adjacent-html', 'no-restricted-syntax'],
  ['canary:document-write', 'no-restricted-syntax'],
  ['canary:local-storage', 'no-restricted-globals'],
  ['canary:window-storage', 'no-restricted-properties'],
];

const [result] = results;
const lines = result.source?.split('\n') ?? (await import('node:fs')).readFileSync(result.filePath, 'utf8').split('\n');
const failures = [];
for (const [marker, rule] of expected) {
  const line = lines.findIndex((text) => text.includes(marker)) + 1;
  if (line === 0) {
    failures.push(`marker ${marker} not found`);
  } else if (!result.messages.some((m) => m.line === line && m.ruleId === rule && m.severity === 2)) {
    failures.push(`${marker} (line ${line}): expected an error from ${rule}`);
  }
}

if (failures.length > 0) {
  console.error(`Lint canary: security rules didn't fire:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`Lint canary: all ${expected.length} security rules fired`);
