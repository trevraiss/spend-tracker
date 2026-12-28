// SPDX-License-Identifier: AGPL-3.0-only
// SEC-8: Cognito user pool and app client settings (solution design §3, §10.1).

import { Match } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { asArray, exampleConfig, prodConfig, synth, type Json, type Synth } from './synth.ts';

let dev: Synth;
let prod: Synth;
beforeAll(() => {
  dev = synth(exampleConfig({ auth: { refreshTokenHours: 8, sessionTimeoutMinutes: 30 } }));
  prod = synth(prodConfig());
});

const client = (s: Synth): Json =>
  (Object.values(s.templates.app.findResources('AWS::Cognito::UserPoolClient'))[0] as Json)['Properties'] as Json;
const pool = (s: Synth): Json =>
  (Object.values(s.templates.auth.findResources('AWS::Cognito::UserPool'))[0] as Json)['Properties'] as Json;

describe('SEC-8: user pool', () => {
  it('is invite-only', () => {
    expect(pool(dev)['AdminCreateUserConfig']).toMatchObject({ AllowAdminCreateUserOnly: true });
  });

  it('requires TOTP MFA for everyone, with no SMS or email codes', () => {
    expect(pool(dev)['MfaConfiguration']).toBe('ON');
    expect(pool(dev)['EnabledMfas']).toEqual(['SOFTWARE_TOKEN_MFA']);
  });

  it('requires 14+ character passwords with every character class', () => {
    expect((pool(dev)['Policies'] as Json)['PasswordPolicy']).toMatchObject({
      MinimumLength: 14,
      RequireLowercase: true,
      RequireUppercase: true,
      RequireNumbers: true,
      RequireSymbols: true,
    });
  });

  it('is protected from deletion and kept on teardown', () => {
    expect(pool(dev)['DeletionProtection']).toBe('ACTIVE');
    dev.templates.auth.hasResource('AWS::Cognito::UserPool', { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
  });

  it('has the admin and member groups and invites the configured admin', () => {
    dev.templates.auth.resourceCountIs('AWS::Cognito::UserPoolGroup', 2);
    dev.templates.auth.hasResourceProperties('AWS::Cognito::UserPoolUser', { Username: 'admin@example.com', DesiredDeliveryMediums: ['EMAIL'] });
    dev.templates.auth.hasResourceProperties('AWS::Cognito::UserPoolUserToGroupAttachment', { GroupName: 'admin' });
  });
});

describe('SEC-8: app client', () => {
  it('prevents user-existence errors and enables token revocation', () => {
    expect(client(dev)['PreventUserExistenceErrors']).toBe('ENABLED');
    expect(client(dev)['EnableTokenRevocation']).toBe(true);
  });

  it('issues 15-minute access tokens and refresh tokens no longer than configured', () => {
    expect(client(dev)).toMatchObject({ AccessTokenValidity: 15, IdTokenValidity: 15, RefreshTokenValidity: 480 });
    expect(client(dev)['TokenValidityUnits']).toMatchObject({ AccessToken: 'minutes', IdToken: 'minutes', RefreshToken: 'minutes' });
  });

  it('uses the authorization code flow only, with no client secret', () => {
    expect(client(dev)['AllowedOAuthFlows']).toEqual(['code']);
    expect(client(dev)['GenerateSecret']).toBe(false);
    expect(asArray(client(dev)['AllowedOAuthScopes'])).not.toContain('aws.cognito.signin.user.admin');
  });

  it('registers exactly the deployed apps (and dev servers, in dev)', () => {
    const urls = JSON.stringify(client(dev)['CallbackURLs']);
    for (const path of ['/react/auth/callback', '/angular/auth/callback']) expect(urls).toContain(path);
    expect(client(dev)['CallbackURLs']).toContain('http://localhost:5173/react/auth/callback');
    expect(asArray(client(dev)['CallbackURLs'])).toHaveLength(2 * (1 + 2));
  });

  it('has no localhost callback or sign-out URL outside dev', () => {
    const urls = JSON.stringify([client(prod)['CallbackURLs'], client(prod)['LogoutURLs']]);
    expect(urls).not.toMatch(/localhost|127\.0\.0\.1|http:\/\//);
    expect(asArray(client(prod)['CallbackURLs'])).toHaveLength(2);
  });

  it('registers only the frontends that are deployed', () => {
    const reactOnly = synth(prodConfig({ frontends: ['react'], defaultFrontend: 'react' }));
    const urls = JSON.stringify(client(reactOnly)['CallbackURLs']);
    expect(urls).toContain('/react/auth/callback');
    expect(urls).not.toContain('/angular/');
  });

  it('is the only audience the API accepts', () => {
    dev.templates.app.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'JWT',
      JwtConfiguration: { Audience: [{ Ref: Match.stringLikeRegexp('^WebClient') }] },
    });
  });
});
