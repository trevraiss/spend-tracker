// SPDX-License-Identifier: AGPL-3.0-only
// The CI tool pins stay well-formed: exact versions, GitHub release URLs, SHA-256 digests, hashed Python lock.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTools, verify } from '../src/install-tool.ts';
import { renderLock, wheelNameVersion } from '../src/lock-python-tools.ts';

describe('native CI tools (ci/tools.json)', () => {
  const tools = loadTools();

  it('pins actionlint, gitleaks and cfn-guard', () => {
    expect(Object.keys(tools).sort()).toEqual(['actionlint', 'cfn-guard', 'gitleaks']);
  });

  it.each(Object.entries(tools))('%s has an exact version, a GitHub release URL and a SHA-256', (_name, tool) => {
    expect(tool.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(tool.url).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+\.tar\.gz$/);
    expect(tool.url).toContain(tool.version);
    expect(tool.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(tool.binary).not.toMatch(/^\/|\.\./);
  });

  it('refuses bytes that do not match the digest', () => {
    const bytes = new TextEncoder().encode('hello');
    expect(() => {
      verify(bytes, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    }).not.toThrow();
    expect(() => {
      verify(bytes, '0'.repeat(64));
    }).toThrow(/SHA-256 mismatch/);
  });
});

describe('Python CI tools (ci/python/requirements.txt)', () => {
  const lock = readFileSync(new URL('../python/requirements.txt', import.meta.url), 'utf8');
  const pins = [...lock.matchAll(/^([a-z0-9-]+)==(\S+) \\\n {4}--hash=sha256:([0-9a-f]{64})$/gm)];

  it('pins every package with exactly one hash, including cfn-lint and zizmor', () => {
    const requirementLines = lock.split('\n').filter((l) => /^[a-z]/.test(l));
    expect(pins.length).toBe(requirementLines.length);
    expect(pins.map((p) => p[1])).toEqual(expect.arrayContaining(['cfn-lint', 'zizmor']));
  });

  it('matches the versions pinned in requirements.in', () => {
    const input = readFileSync(new URL('../python/requirements.in', import.meta.url), 'utf8');
    const locked = new Map(pins.map((p) => [p[1], p[2]]));
    for (const [, name, version] of input.matchAll(/^([A-Za-z0-9_.-]+)==(\S+)$/gm)) {
      expect(locked.get(name!.toLowerCase().replace(/[-_.]+/g, '-'))).toBe(version);
    }
  });

  it('parses wheel names and renders a sorted lock', () => {
    expect(wheelNameVersion('typing_extensions-4.16.0-py3-none-any.whl')).toEqual(['typing-extensions', '4.16.0']);
    expect(() => wheelNameVersion('setup.py')).toThrow();
    const text = renderLock([
      { file: 'zizmor-1.0.0-py3-none-any.whl', sha256: 'b'.repeat(64) },
      { file: 'Cfn_Lint-1.0.0-py3-none-any.whl', sha256: 'a'.repeat(64) },
    ]);
    expect(text.indexOf('cfn-lint==1.0.0')).toBeLessThan(text.indexOf('zizmor==1.0.0'));
  });
});
