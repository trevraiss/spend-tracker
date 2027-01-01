// SPDX-License-Identifier: AGPL-3.0-only
// Alarms, budget and audit trail (solution design §3 "Observability", §7.1). Deploy-role alarms (G1) live in
// deploy/aws-setup.yaml instead, so a compromised pipeline can't remove them.

import { Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import type { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import { Trail } from 'aws-cdk-lib/aws-cloudtrail';
import { Alarm, ComparisonOperator, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { PolicyStatement, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { BlockPublicAccess, Bucket, BucketEncryption, ObjectOwnership } from 'aws-cdk-lib/aws-s3';
import { Subscription, SubscriptionProtocol, Topic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import type { DeployConfig } from '../config.ts';
import { suppress } from '../security.ts';
import { trailArn, trailName } from './keys.ts';

export interface ObservabilityStackProps extends StackProps {
  readonly config: DeployConfig;
  readonly logsKey: IKey;
  readonly apiFunction: IFunction;
  readonly importerFunction: IFunction;
  readonly httpApi: HttpApi;
}

export class ObservabilityStack extends Stack {
  constructor(scope: Construct, id: string, props: ObservabilityStackProps) {
    super(scope, id, props);
    const { config } = props;

    const alarms = new Topic(this, 'Alarms', {
      displayName: `Spend Tracker ${config.environment} alarms`,
      masterKey: props.logsKey,
      enforceSSL: true,
    });
    // Not topic.addSubscription(): it builds the logical ID from the address, and logical IDs reach the public log (G2).
    new Subscription(this, 'AlarmEmail', { topic: alarms, protocol: SubscriptionProtocol.EMAIL, endpoint: config.alarmEmail });
    const notify = new SnsAction(alarms);

    const fiveMinutes = Duration.minutes(5);
    new Alarm(this, 'ApiFunctionErrors', {
      alarmDescription: 'The API Lambda threw unhandled errors.',
      metric: props.apiFunction.metricErrors({ period: fiveMinutes }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(notify);
    new Alarm(this, 'ApiServerErrors', {
      alarmDescription: 'The HTTP API returned 5xx responses.',
      metric: props.httpApi.metricServerError({ period: fiveMinutes }),
      threshold: 5,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(notify);
    new Alarm(this, 'ApiThrottled', {
      alarmDescription: 'The API Lambda was throttled: possible abuse or a runaway client.',
      metric: props.apiFunction.metricThrottles({ period: fiveMinutes }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(notify);

    new Alarm(this, 'ImporterErrors', {
      alarmDescription: 'The importer failed to read a bank file or to fetch exchange rates. It is retried twice.',
      metric: props.importerFunction.metricErrors({ period: fiveMinutes }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(notify);

    // Budget emails go straight to alarmEmail, so the budget works even if the SNS topic is misconfigured.
    const subscribers = [{ subscriptionType: 'EMAIL', address: config.alarmEmail }];
    // No budgetName: changing the address or limit replaces the budget, which fails if the name is fixed.
    new CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: config.monthlyBudgetUsd, unit: 'USD' },
      },
      notificationsWithSubscribers: [
        {
          notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 80, thresholdType: 'PERCENTAGE' },
          subscribers,
        },
        {
          notification: { notificationType: 'FORECASTED', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' },
          subscribers,
        },
      ],
    });

    // Management events in every region, with log file validation, encrypted with the logs key.
    const trailBucket = new Bucket(this, 'TrailLogs', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.KMS,
      encryptionKey: props.logsKey,
      bucketKeyEnabled: true,
      enforceSSL: true,
      objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      versioned: true,
      lifecycleRules: [{ expiration: Duration.days(365), noncurrentVersionExpiration: Duration.days(30) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });
    // CDK's own CloudTrail statements would let any account's trail use the bucket (no aws:SourceArn). They aren't
    // added to a bucket referenced by name, so the same grants are made here for this trail only.
    const cloudTrail = new ServicePrincipal('cloudtrail.amazonaws.com');
    const fromThisTrail = { 'aws:SourceArn': trailArn(config.environment) };
    trailBucket.addToResourcePolicy(
      new PolicyStatement({
        sid: 'CloudTrailAclCheck',
        principals: [cloudTrail],
        actions: ['s3:GetBucketAcl'],
        resources: [trailBucket.bucketArn],
        conditions: { StringEquals: fromThisTrail },
      }),
    );
    trailBucket.addToResourcePolicy(
      new PolicyStatement({
        sid: 'CloudTrailWrite',
        principals: [cloudTrail],
        actions: ['s3:PutObject'],
        resources: [trailBucket.arnForObjects(`AWSLogs/${this.account}/*`)],
        conditions: { StringEquals: { ...fromThisTrail, 's3:x-amz-acl': 'bucket-owner-full-control' } },
      }),
    );
    const trail = new Trail(this, 'Trail', {
      trailName: trailName(config.environment),
      bucket: Bucket.fromBucketName(this, 'TrailLogsByName', trailBucket.bucketName),
      encryptionKey: props.logsKey,
      enableFileValidation: true,
      includeGlobalServiceEvents: true,
      isMultiRegionTrail: true,
    });
    // CloudTrail checks its access when the trail is created, so the bucket policy must exist first.
    if (trailBucket.policy === undefined) throw new Error('trail bucket policy missing');
    trail.node.addDependency(trailBucket.policy);

    suppress(trailBucket, [
      {
        id: 'AwsSolutions-S1',
        reason: 'This bucket holds CloudTrail logs; logging access to it into another bucket would only add cost. Object-level reads are visible in CloudTrail data events if enabled.',
      },
    ]);
  }
}
