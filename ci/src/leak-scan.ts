// SPDX-License-Identifier: AGPL-3.0-only
// SEC-18: nothing deployment-specific or secret in public artifacts (solution design §9.2, G2).
//
//   node ci/src/leak-scan.ts [--skip <rule>]... <dir-or-file>...
//
// Deployable artifacts get every rule. SBOMs are scanned with --skip email, because they carry the public
// author addresses of third-party packages from npm metadata, not anything from a deployment.
//
// Runs on the web build output in PR CI (SEC-18b, the config-free bundle test) and on every artifact before
// upload in build.yml (SEC-18a), alongside gitleaks. Matches are reported redacted, never printed in full,
// because the job log is public too. Exits 1 on any finding.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Finding {
  readonly file: string;
  readonly rule: string;
  /** The match with everything after its first 4 characters hidden. */
  readonly redacted: string;
}

/** Example and documentation domains (RFC 2606) are allowed in email addresses; nothing else is. */
const allowedEmailDomains = /@(example\.(com|org|net)|[a-z0-9-]+\.example|localhost)$/i;

export const rules: ReadonlyArray<{ id: string; pattern: RegExp; allow?: (match: string) => boolean }> = [
  { id: 'jwt', pattern: /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { id: 'email', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, allow: (m) => allowedEmailDomains.test(m) },
  // Account IDs only where they actually appear: in an ARN, as a quoted 12-digit string, or labelled as an
  // account. A bare 12-digit number is too common in minified code (e.g. 100000000000) to flag.
  { id: 'aws-account-id-arn', pattern: /arn:aws[a-z-]*:[a-z0-9-]*:[a-z0-9-]*:\d{12}:/g },
  { id: 'aws-account-id-quoted', pattern: /["'`]\d{12}["'`]/g },
  { id: 'aws-account-id-labelled', pattern: /account[_ -]?id["']?\s*[:=]\s*["']?\d{12}/gi },
  { id: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { id: 'cognito-user-pool-id', pattern: /\b[a-z]{2}(?:-gov)?-[a-z]+-\d_[A-Za-z0-9]{9}\b/g },
  { id: 'cognito-domain', pattern: /[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com/g },
  { id: 'api-gateway-host', pattern: /[a-z0-9]{10}\.execute-api\.[a-z0-9-]+\.amazonaws\.com/g },
  { id: 'cloudfront-host', pattern: /\b[a-z0-9]{13,14}\.cloudfront\.net/g },
  { id: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

/**
 * Native AOT metadata stores each .NET name after a length byte, and for a 32-character name that byte is "@".
 * Two names side by side then read as "IndexOf@System.Collections.IList.Remove". Only that shape is allowed, and
 * only in ELF binaries: at least 32 characters after the "@", with every dotted part in PascalCase.
 */
const isElf = (text: string): boolean => text.startsWith('\x7fELF');
const isAotMetadataName = (match: string): boolean => {
  const name = match.slice(match.indexOf('@') + 1);
  return name.length >= 32 && name.split('.').every((part) => /^[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*$/.test(part));
};

export const redact = (match: string): string => `${match.slice(0, 4)}…(${String(match.length)} chars)`;

export function scanText(file: string, text: string, skip: ReadonlySet<string> = new Set()): Finding[] {
  const out: Finding[] = [];
  const elf = isElf(text);
  for (const { id, pattern, allow } of rules) {
    if (skip.has(id)) continue;
    for (const match of new Set(text.match(pattern) ?? [])) {
      if (elf && id === 'email' && isAotMetadataName(match)) continue;
      if (!allow?.(match)) out.push({ file, rule: id, redacted: redact(match) });
    }
  }
  return out;
}

function* files(path: string): Generator<string> {
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path).sort()) yield* files(join(path, entry));
  } else {
    yield path;
  }
}

/** Scans every file under the given paths. Binaries are read as Latin-1, so embedded strings still match. */
export function scanPaths(
  paths: readonly string[],
  base = process.cwd(),
  skip: ReadonlySet<string> = new Set(),
): { scanned: number; findings: Finding[] } {
  let scanned = 0;
  const findings: Finding[] = [];
  for (const root of paths) {
    for (const file of files(root)) {
      scanned += 1;
      findings.push(...scanText(relative(base, file).replaceAll('\\', '/'), readFileSync(file, 'latin1'), skip));
    }
  }
  return { scanned, findings };
}

export function parseArgs(args: readonly string[]): { skip: Set<string>; paths: string[] } {
  const skip = new Set<string>();
  const paths: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--skip') {
      const rule = args[(i += 1)];
      if (!rule || !rules.some((r) => r.id === rule)) throw new Error(`--skip needs a rule id, one of: ${rules.map((r) => r.id).join(', ')}`);
      skip.add(rule);
    } else {
      paths.push(args[i]!);
    }
  }
  if (paths.length === 0) throw new Error('usage: leak-scan.ts [--skip <rule>]... <dir-or-file>...');
  return { skip, paths };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { skip, paths } = parseArgs(process.argv.slice(2));
  const { scanned, findings } = scanPaths(paths, process.cwd(), skip);
  if (scanned === 0) throw new Error(`nothing to scan in ${paths.join(', ')}`);
  for (const f of findings) console.error(`${f.file}: ${f.rule}: ${f.redacted}`);
  const skipped = skip.size > 0 ? ` (skipped: ${[...skip].join(', ')})` : '';
  console.log(`leak scan: ${String(scanned)} files, ${String(findings.length)} findings${skipped}`);
  if (findings.length > 0) process.exit(1);
}
