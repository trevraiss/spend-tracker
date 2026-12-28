// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The in-app path to return to after sign-in. Anything that isn't a plain same-app path becomes "/",
 * so the sign-in round trip can't be used as an open redirect.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  // Control characters and backslashes can be normalised by browsers into scheme-relative URLs.
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return '/';
  }
  return value;
}
