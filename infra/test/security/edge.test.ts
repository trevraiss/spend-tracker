// SPDX-License-Identifier: AGPL-3.0-only
// SEC-11a (security headers and CSP on every path) and the CloudFront routing that sits in front of both apps.

import { runInNewContext } from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { routerFunctionCode } from '../../src/web/router.ts';
import { exampleConfig, synth, type Json, type Synth } from './synth.ts';

let s: Synth;
let distribution: Json;
let headerPolicies: Record<string, Json>;
beforeAll(() => {
  s = synth(exampleConfig({ allowedCountries: ['AU', 'NZ'] }));
  distribution = ((Object.values(s.templates.app.findResources('AWS::CloudFront::Distribution'))[0] as Json)['Properties'] as Json)[
    'DistributionConfig'
  ] as Json;
  headerPolicies = Object.fromEntries(
    Object.entries(s.templates.app.findResources('AWS::CloudFront::ResponseHeadersPolicy')).map(([id, r]) => [
      id,
      ((r as Json)['Properties'] as Json)['ResponseHeadersPolicyConfig'] as Json,
    ]),
  );
});

const behaviors = (): Json[] => [
  { ...(distribution['DefaultCacheBehavior'] as Json), PathPattern: '(default)' },
  ...(distribution['CacheBehaviors'] as Json[]),
];
const behavior = (path: string): Json => {
  const found = behaviors().find((b) => b['PathPattern'] === path);
  if (found === undefined) throw new Error(`no behaviour for ${path}`);
  return found;
};
const policyFor = (path: string): Json => {
  const ref = (behavior(path)['ResponseHeadersPolicyId'] as Json)['Ref'] as string;
  const policy = headerPolicies[ref];
  if (policy === undefined) throw new Error(`no headers policy for ${path}`);
  return policy;
};
const csp = (path: string): string =>
  JSON.stringify(((policyFor(path)['SecurityHeadersConfig'] as Json)['ContentSecurityPolicy'] as Json)['ContentSecurityPolicy']);

describe('SEC-11a: security headers', () => {
  it('sends HSTS with includeSubDomains, nosniff, DENY and no-referrer on every path', () => {
    for (const b of behaviors()) {
      const path = b['PathPattern'] as string;
      const headers = policyFor(path)['SecurityHeadersConfig'] as Json;
      expect(headers['StrictTransportSecurity'], path).toMatchObject({ IncludeSubdomains: true, Override: true });
      expect((headers['StrictTransportSecurity'] as Json)['AccessControlMaxAgeSec'], path).toBeGreaterThanOrEqual(31536000);
      expect(headers['ContentTypeOptions'], path).toMatchObject({ Override: true });
      expect(headers['FrameOptions'], path).toMatchObject({ FrameOption: 'DENY' });
      expect(headers['ReferrerPolicy'], path).toMatchObject({ ReferrerPolicy: 'no-referrer' });
      expect(csp(path), path).toContain("frame-ancestors 'none'");
    }
  });

  it("gives React a CSP with no inline scripts or styles", () => {
    expect(csp('/react/*')).toContain("script-src 'self';");
    expect(csp('/react/*')).toContain("style-src 'self';");
    expect(csp('/react/*')).not.toContain('unsafe');
  });

  it("allows Angular inline styles only, never inline scripts or eval", () => {
    expect(csp('/angular/*')).toContain("style-src 'self' 'unsafe-inline';");
    expect(csp('/angular/*')).toContain("script-src 'self';");
    expect(csp('/angular/*')).not.toContain('unsafe-eval');
  });

  it("locks the API down to default-src 'none'", () => {
    expect(csp('/api/*')).toContain("default-src 'none'");
  });

  it('lets the apps talk only to themselves, Cognito and the imports bucket', () => {
    for (const path of ['/react/*', '/angular/*']) {
      expect(csp(path)).toMatch(/connect-src 'self' https:\/\/cognito-idp\.[^;]*amazoncognito\.com https:\/\/[^;]*"spend-tracker-dev-imports"[^;]*\.s3\.[^;]*\.amazonaws\.com;/);
      // The address is public, so it must not contain the account ID.
      expect(csp(path)).not.toContain('AccountId');
      expect(csp(path)).toContain("default-src 'self'");
      expect(csp(path)).toContain("object-src 'none'");
    }
  });
});

describe('CloudFront', () => {
  it('redirects HTTP to HTTPS for the apps and refuses plain HTTP for the API', () => {
    for (const path of ['(default)', '/react/*', '/angular/*']) expect(behavior(path)['ViewerProtocolPolicy']).toBe('redirect-to-https');
    expect(behavior('/api/*')['ViewerProtocolPolicy']).toBe('https-only');
  });

  it('never caches /api/* and adds the origin-verify secret from Secrets Manager', () => {
    expect(behavior('/api/*')['CachePolicyId']).toBe('4135ea2d-6df8-44a3-9df3-4b5a84be39ad'); // Managed-CachingDisabled
    const origins = distribution['Origins'] as Json[];
    const api = origins.find((o) => o['CustomOriginConfig'] !== undefined);
    expect(api?.['CustomOriginConfig']).toMatchObject({ OriginProtocolPolicy: 'https-only', OriginSSLProtocols: ['TLSv1.2'] });
    const header = JSON.stringify(api?.['OriginCustomHeaders']);
    expect(header).toContain('x-origin-verify');
    expect(header).toContain('{{resolve:secretsmanager:');
  });

  it('serves the web bucket only through Origin Access Control', () => {
    const s3 = (distribution['Origins'] as Json[]).find((o) => o['S3OriginConfig'] !== undefined);
    expect(s3?.['OriginAccessControlId']).toBeDefined();
    expect((s3?.['S3OriginConfig'] as Json)['OriginAccessIdentity']).toBe('');
  });

  it('applies the geo allowlist from the config', () => {
    expect(distribution['Restrictions']).toEqual({ GeoRestriction: { Locations: ['AU', 'NZ'], RestrictionType: 'whitelist' } });
  });

  it('turns geo restriction off only when allowAllCountries is set', () => {
    const open = synth(exampleConfig({ allowAllCountries: true, allowedCountries: [] }));
    const config = ((Object.values(open.templates.app.findResources('AWS::CloudFront::Distribution'))[0] as Json)['Properties'] as Json)[
      'DistributionConfig'
    ] as Json;
    expect(config['Restrictions']).toBeUndefined();
  });

  it('throttles the HTTP API stage', () => {
    s.templates.app.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      DefaultRouteSettings: { ThrottlingBurstLimit: 20, ThrottlingRateLimit: 10 },
    });
  });

  it('requires a JWT on every API route except GET /api/health', () => {
    const routes = Object.values(s.templates.app.findResources('AWS::ApiGatewayV2::Route')).map((r) => (r as Json)['Properties'] as Json);
    for (const route of routes) {
      const key = route['RouteKey'];
      if (key === 'GET /api/health') expect(route['AuthorizationType'] ?? 'NONE').toBe('NONE');
      else expect(route['AuthorizationType'], String(key)).toBe('JWT');
    }
    expect(routes.map((r) => r['RouteKey']).sort()).toEqual(['ANY /api/{proxy+}', 'GET /api/health']);
  });
});

describe('router function', () => {
  type Result = { statusCode?: number; headers?: Record<string, { value: string }>; uri?: string };
  const route = (uri: string, frontends: Array<'react' | 'angular'> = ['react', 'angular']): Result =>
    runInNewContext(`${routerFunctionCode(frontends, 'react')}\nhandler({ request: { uri: ${JSON.stringify(uri)} } });`) as Result;

  it.each([
    ['/', 302, '/react/'],
    ['/react', 301, '/react/'],
    ['/angular', 301, '/angular/'],
  ])('redirects %s', (uri, status, location) => {
    const result = route(uri);
    expect(result.statusCode).toBe(status);
    expect(result.headers?.['location']?.value).toBe(location);
    expect(result.headers?.['strict-transport-security']?.value).toContain('includeSubDomains');
  });

  it.each([
    ['/react/', '/react/index.html'],
    ['/react/transactions/42', '/react/index.html'],
    ['/angular/auth/callback', '/angular/index.html'],
  ])('serves index.html for the app route %s', (uri, expected) => {
    expect(route(uri).uri).toBe(expected);
  });

  it.each(['/react/assets/main-abc123.js', '/react/config.json', '/angular/favicon.ico'])('serves the file %s unchanged', (uri) => {
    expect(route(uri).uri).toBe(uri);
  });

  it.each(['/wp-admin', '/.env', '/REACT/', '/react-evil/', '/angular/'])('returns 404 outside the deployed apps: %s', (uri) => {
    expect(route(uri, ['react']).statusCode).toBe(404);
  });
});
