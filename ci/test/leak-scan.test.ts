// SPDX-License-Identifier: AGPL-3.0-only
// SEC-18: the artifact leak scan finds each kind of leak, redacts what it reports, and doesn't flag the
// ordinary content of a minified bundle.
//
// Synthetic secrets are assembled at runtime so this file doesn't trip gitleaks in the repo's own secret scan.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArgs, rules, scanPaths, scanText } from '../src/leak-scan.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const fake = {
  jwt: `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64('{"sub":"synthetic-user-0001"}')}.${'s'.repeat(32)}`,
  accessKey: ['AK', 'IA', 'Q3EGRIDZ7EXAMPLE'].join(''),
  account: ['1234', '5678', '9012'].join(''),
  pool: ['ap-southeast-2', '_', 'AbCdEf123'].join(''),
};

const cases: Array<[string, string]> = [
  ['jwt', `Authorization: Bearer ${fake.jwt}`],
  ['email', 'contact real.person@gmail.com for access'],
  ['aws-account-id-arn', `arn:aws:iam::${fake.account}:role/x`],
  ['aws-account-id-quoted', `const a="${fake.account}";`],
  ['aws-account-id-labelled', `accountId: ${fake.account}`],
  ['aws-access-key', `key=${fake.accessKey}`],
  ['cognito-user-pool-id', `pool: "${fake.pool}"`],
  ['cognito-domain', 'https://spend-tracker-dev-1a2b3c4d.auth.ap-southeast-2.amazoncognito.com/login'],
  ['api-gateway-host', 'https://a1b2c3d4e5.execute-api.ap-southeast-2.amazonaws.com/'],
  ['cloudfront-host', 'https://d1a2b3c4d5e6f7.cloudfront.net/react/'],
  ['private-key', ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ')],
];

describe('artifact leak scan (SEC-18)', () => {
  it('has a test case for every rule', () => {
    expect(cases.map(([rule]) => rule).sort()).toEqual(rules.map((r) => r.id).sort());
  });

  it.each(cases)('finds %s', (rule, text) => {
    expect(scanText('bundle.js', text).map((f) => f.rule)).toContain(rule);
  });

  it('never reports a match in full', () => {
    for (const [, text] of cases) {
      for (const finding of scanText('bundle.js', text)) {
        expect(finding.redacted).toMatch(/^.{1,4}…\(\d+ chars\)$/);
        expect(text).not.toContain(finding.redacted);
      }
    }
  });

  it.each([
    ['example addresses', 'admin@example.com alarms@example.org user@test.example'],
    ['a bare 12-digit constant in minified code', 'const n=100000000000,m=n*2;'],
    ['ordinary minified code', 'function t(e){return e.split(".").map(Number)}var r="https://github.com/a/b";'],
    ['a public source link', 'Source code: https://github.com/trevraiss/spend-tracker'],
  ])('allows %s', (_name, text) => {
    expect(scanText('bundle.js', text)).toEqual([]);
  });

  describe('.NET names in a Native AOT binary', () => {
    const elf = (s: string) => `\x7fELF\0${s}\0`;
    // Real matches from the API binary: "@" is the length byte of the 32-character name after it.
    const names = [
      '2System.ComponentModel.dll@Amazon.Lambda.Logging.AspNetCore',
      'ManifestBasedResourceGroveler@MissingManifestResourceExceptionBMissingSatelliteAssemblyException.ResourceFallbackManager',
      'System.Collections.IList.Remove@System.Collections.IList.IndexOf',
    ];

    it.each(names)('allows %s in an ELF binary only', (name) => {
      expect(scanText('bootstrap', elf(name))).toEqual([]);
      expect(scanText('bundle.js', name).map((f) => f.rule)).toEqual(['email']);
    });

    it.each([
      'real.person@gmail.com',
      'Real.Person@Gmail.Com',
      'real.person@a-long-company-name.department.example-corp.com.au',
      'real.person@gmail.comBMissingSatelliteAssemblyException.ResourceFallbackManager',
      'real.person@gmail.com.MissingSatelliteAssemblyException.ResourceFallbackManager',
    ])('still finds %s in an ELF binary', (address) => {
      expect(scanText('bootstrap', elf(address)).map((f) => f.rule)).toEqual(['email']);
    });

    it('still applies every other rule to an ELF binary', () => {
      for (const [rule, text] of cases) expect(scanText('bootstrap', elf(text)).map((f) => f.rule)).toContain(rule);
    });
  });

  it('skips only the rules it is told to, and only known ones', () => {
    const text = `author: real.person@gmail.com, pool: ${fake.pool}`;
    expect(scanText('bom.json', text, new Set(['email'])).map((f) => f.rule)).toEqual(['cognito-user-pool-id']);
    expect(parseArgs(['--skip', 'email', 'sbom']).skip).toEqual(new Set(['email']));
    expect(() => parseArgs(['--skip', 'everything', 'sbom'])).toThrow(/rule id/);
    expect(() => parseArgs(['--skip', 'email'])).toThrow(/usage/);
  });

  it('scans nested directories and binaries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'leak-scan-'));
    mkdirSync(join(dir, 'web', 'react', 'assets'), { recursive: true });
    writeFileSync(join(dir, 'web', 'react', 'index.html'), '<!doctype html><title>ok</title>');
    writeFileSync(join(dir, 'web', 'react', 'assets', 'app.js'), `x="${fake.pool}"`);
    writeFileSync(join(dir, 'bootstrap'), Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0xff]), Buffer.from(`arn:aws:s3::${fake.account}:x`)]));
    const { scanned, findings } = scanPaths([dir], dir);
    expect(scanned).toBe(3);
    expect(findings.map((f) => `${f.file}:${f.rule}`).sort()).toEqual([
      'bootstrap:aws-account-id-arn',
      'web/react/assets/app.js:cognito-user-pool-id',
    ]);
  });
});
