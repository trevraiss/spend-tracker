// SPDX-License-Identifier: AGPL-3.0-only
// KMS customer managed keys (solution design §7.1 "Data at rest"): one for data (Aurora, secrets), one for logs
// (CloudWatch Logs, CloudTrail, SNS). Retained on teardown unless purged, so snapshots stay readable.

import { Aws, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { PolicyStatement, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Key } from 'aws-cdk-lib/aws-kms';
import type { Construct } from 'constructs';

/** The trail's name is fixed so the key and bucket policies can name the one trail allowed to use them. */
export const trailName = (environment: string): string => `spend-tracker-${environment}`;
export const trailArn = (environment: string): string =>
  `arn:${Aws.PARTITION}:cloudtrail:${Aws.REGION}:${Aws.ACCOUNT_ID}:trail/${trailName(environment)}`;

export class KeysStack extends Stack {
  readonly dataKey: Key;
  readonly logsKey: Key;

  constructor(scope: Construct, id: string, props: StackProps & { readonly environment: string }) {
    super(scope, id, props);

    this.dataKey = new Key(this, 'DataKey', {
      alias: `alias/spend-tracker/${props.environment}/data`,
      description: 'Spend Tracker data: Aurora storage, Secrets Manager secrets and uploaded bank files',
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    this.logsKey = new Key(this, 'LogsKey', {
      alias: `alias/spend-tracker/${props.environment}/logs`,
      description: 'Spend Tracker logs: CloudWatch Logs, CloudTrail and the alarm topic',
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // CloudWatch Logs encrypts log groups in this account and region only.
    this.logsKey.addToResourcePolicy(
      new PolicyStatement({
        sid: 'CloudWatchLogs',
        principals: [new ServicePrincipal(`logs.${Aws.REGION}.amazonaws.com`)],
        actions: ['kms:Encrypt', 'kms:Decrypt', 'kms:ReEncrypt*', 'kms:GenerateDataKey*', 'kms:Describe*'],
        resources: ['*'],
        conditions: {
          ArnLike: { 'kms:EncryptionContext:aws:logs:arn': `arn:${Aws.PARTITION}:logs:${Aws.REGION}:${Aws.ACCOUNT_ID}:*` },
        },
      }),
    );
    // CloudTrail encrypts log files for this app's trail only.
    this.logsKey.addToResourcePolicy(
      new PolicyStatement({
        sid: 'CloudTrailEncrypt',
        principals: [new ServicePrincipal('cloudtrail.amazonaws.com')],
        actions: ['kms:GenerateDataKey*'],
        resources: ['*'],
        conditions: {
          StringEquals: { 'aws:SourceArn': trailArn(props.environment) },
          StringLike: { 'kms:EncryptionContext:aws:cloudtrail:arn': `arn:${Aws.PARTITION}:cloudtrail:*:${Aws.ACCOUNT_ID}:trail/*` },
        },
      }),
    );
    // DescribeKey has no encryption context to match. CloudTrail needs Decrypt because the bucket uses an S3 Bucket Key.
    this.logsKey.addToResourcePolicy(
      new PolicyStatement({
        sid: 'CloudTrailUseKey',
        principals: [new ServicePrincipal('cloudtrail.amazonaws.com')],
        actions: ['kms:DescribeKey', 'kms:Decrypt'],
        resources: ['*'],
        conditions: { StringEquals: { 'aws:SourceArn': trailArn(props.environment) } },
      }),
    );
    // CloudWatch alarms publish to the encrypted SNS topic.
    this.logsKey.addToResourcePolicy(
      new PolicyStatement({
        sid: 'CloudWatchAlarmsToSns',
        principals: [new ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['kms:Decrypt', 'kms:GenerateDataKey*'],
        resources: ['*'],
        conditions: { StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID } },
      }),
    );
  }
}
