// SPDX-License-Identifier: AGPL-3.0-only
// Lint rules for all TypeScript/JavaScript. The security rules are enforced by scripts/lint-canary.mjs,
// which fails if any of them stops firing (the frontend counterpart of the backend analyzer canary).

import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Rules that block XSS sinks, code evaluation and persistent token storage (CONTRIBUTING, solution design §7). */
export const securityRules = {
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-script-url': 'error',
  'no-restricted-syntax': [
    'error',
    {
      selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
      message: 'dangerouslySetInnerHTML is banned. Render text through JSX so React escapes it.',
    },
    {
      selector: 'MemberExpression[property.name=/^bypassSecurityTrust/]',
      message: "Angular's bypassSecurityTrust* is banned. Let Angular sanitise values.",
    },
    {
      selector: 'AssignmentExpression > MemberExpression.left[property.name=/^(innerHTML|outerHTML)$/]',
      message: 'Assigning HTML is banned. Use textContent or framework rendering.',
    },
    {
      selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
      message: 'insertAdjacentHTML is banned. Use framework rendering.',
    },
    {
      selector: "CallExpression[callee.object.name='document'][callee.property.name=/^(write|writeln)$/]",
      message: 'document.write is banned.',
    },
  ],
  'no-restricted-globals': [
    'error',
    { name: 'localStorage', message: 'Tokens and user data stay in memory (ADR-0006). Persistent storage is banned.' },
    { name: 'sessionStorage', message: 'Only the auth package may use sessionStorage, for the short-lived PKCE state.' },
  ],
  'no-restricted-properties': [
    'error',
    { object: 'window', property: 'localStorage', message: 'Tokens and user data stay in memory (ADR-0006).' },
    { object: 'window', property: 'sessionStorage', message: 'Only the auth package may use sessionStorage.' },
    { object: 'globalThis', property: 'localStorage', message: 'Tokens and user data stay in memory (ADR-0006).' },
    { object: 'globalThis', property: 'sessionStorage', message: 'Only the auth package may use sessionStorage.' },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.angular/**',
      '**/coverage/**',
      '**/cdk.out/**',
      '**/generated/**',
      '**/*.generated.ts',
      'backend/**',
      'web/lint-canary/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['web/**/*.{ts,tsx,js,mjs}'],
    languageOptions: { globals: globals.browser },
    rules: securityRules,
  },
  {
    files: ['scripts/**/*.mjs', 'infra/**/*.ts', 'ci/**/*.ts', 'web/e2e/**/*.ts', 'eslint.config.mjs', '**/vite.config.ts', '**/vitest.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['web/react/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
);
