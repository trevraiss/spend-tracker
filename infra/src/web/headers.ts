// SPDX-License-Identifier: AGPL-3.0-only
// Content Security Policy for each app and for the API (solution design §3.1, SEC-11).
// React allows no inline scripts or styles. Angular adds component styles inline at runtime, so its style-src
// also allows 'unsafe-inline'; its scripts stay 'self'. That needs autoCsp off in angular.json: it loads the app from an
// inline script, which this policy blocks. The browser suite (web/e2e) runs both apps under these policies.

import type { Frontend } from '../config.ts';

export interface CspOrigins {
  /** e.g. https://cognito-idp.ap-southeast-2.amazonaws.com (OIDC discovery and JWKS). */
  readonly cognitoIdp: string;
  /** e.g. https://spend-tracker-dev-1a2b3c4d.auth.ap-southeast-2.amazoncognito.com (token endpoint). */
  readonly cognitoDomain: string;
  /** The imports bucket, which the browser uploads bank files to. */
  readonly imports: string;
}

export function appCsp(frontend: Frontend, origins: CspOrigins): string {
  const styleSrc = frontend === 'angular' ? "'self' 'unsafe-inline'" : "'self'";
  return [
    "default-src 'self'",
    "script-src 'self'",
    `style-src ${styleSrc}`,
    "img-src 'self'",
    "font-src 'self'",
    `connect-src 'self' ${origins.cognitoIdp} ${origins.cognitoDomain} ${origins.imports}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

/** The API returns JSON only: nothing it sends may load or run anything. */
export const apiCsp = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export const permissionsPolicy =
  'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()';
