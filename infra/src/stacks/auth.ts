// SPDX-License-Identifier: AGPL-3.0-only
// Cognito user pool (solution design §3, SEC-8): invite-only, TOTP MFA required for everyone, 14+ character
// passwords, no user-existence leaks. Kept on teardown, because it holds the household's accounts.
// The app client lives in the App stack, next to the CloudFront distribution whose URLs it registers.

import { Aws, Duration, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import {
  AccountRecovery,
  CfnUserPoolGroup,
  CfnUserPoolUser,
  CfnUserPoolUserToGroupAttachment,
  FeaturePlan,
  ManagedLoginVersion,
  Mfa,
  UserPool,
  UserPoolDomain,
} from 'aws-cdk-lib/aws-cognito';
import type { Construct } from 'constructs';
import type { DeployConfig } from '../config.ts';
import { suppress } from '../security.ts';

export const userGroups = ['admin', 'member'] as const;

export class AuthStack extends Stack {
  readonly userPool: UserPool;
  readonly domain: UserPoolDomain;

  constructor(scope: Construct, id: string, props: StackProps & { readonly config: DeployConfig }) {
    super(scope, id, props);
    const { config } = props;

    this.userPool = new UserPool(this, 'Users', {
      userPoolName: `spend-tracker-${config.environment}`,
      featurePlan: FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      mfa: Mfa.REQUIRED,
      mfaSecondFactor: { otp: true, sms: false, email: false },
      passwordPolicy: {
        minLength: 14,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(3),
      },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      userInvitation: {
        emailSubject: 'Your Spend Tracker invitation',
        emailBody:
          'You have been invited to Spend Tracker. Your username is {username} and your temporary password is {####}. You will set a new password and an authenticator app when you first sign in.',
      },
    });

    for (const group of userGroups) {
      new CfnUserPoolGroup(this, `Group-${group}`, { userPoolId: this.userPool.userPoolId, groupName: group });
    }

    // A random suffix from the stack ID keeps the prefix globally unique without putting the account ID in a URL.
    const suffix = Fn.select(0, Fn.split('-', Fn.select(2, Fn.split('/', Aws.STACK_ID))));
    this.domain = this.userPool.addDomain('ManagedLogin', {
      cognitoDomain: { domainPrefix: Fn.join('-', ['spend-tracker', config.environment, suffix]) },
      managedLoginVersion: ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });

    // The first admin gets an invite email. Changing adminEmail later creates a new user and deletes the old one.
    const admin = new CfnUserPoolUser(this, 'FirstAdmin', {
      userPoolId: this.userPool.userPoolId,
      username: config.adminEmail,
      desiredDeliveryMediums: ['EMAIL'],
      userAttributes: [
        { name: 'email', value: config.adminEmail },
        { name: 'email_verified', value: 'true' },
      ],
    });
    const adminGroup = new CfnUserPoolUserToGroupAttachment(this, 'FirstAdminIsAdmin', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'admin',
      username: config.adminEmail,
    });
    adminGroup.node.addDependency(admin);
    adminGroup.node.addDependency(this.node.findChild('Group-admin'));

    suppress(this.userPool, [
      {
        id: 'AwsSolutions-COG8',
        reason: 'Threat protection needs the Cognito Plus tier (extra cost). MFA is required for everyone, sign-up is invite-only and lockout is on; Plus is a documented option.',
      },
    ]);
  }
}
