// SPDX-License-Identifier: AGPL-3.0-only
// Reads uploaded bank files in the background (ADR-0024). S3 tells EventBridge about each new file, which starts the
// importer; the API starts it again when an admin chooses a format. It also fetches exchange rates every working day
// (ADR-0004). Part of the App stack.

import { Aws, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Rule, RuleTargetInput, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction as LambdaTarget } from 'aws-cdk-lib/aws-events-targets';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import { Architecture, Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { IDatabaseCluster, DatabaseSecret } from 'aws-cdk-lib/aws-rds';
import type { Bucket, CfnBucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { suppress } from '../security.ts';
import { databaseName } from './data.ts';

export interface ImporterProps {
  /** Directory holding the importer's Native AOT `bootstrap` binary. */
  readonly codeDir: string;
  /** What amounts are converted to. */
  readonly baseCurrency: string;
  readonly bucket: Bucket;
  readonly dataKey: IKey;
  readonly logsKey: IKey;
  readonly cluster: IDatabaseCluster;
  readonly appSecret: DatabaseSecret;
}

export class Importer extends Construct {
  readonly function: LambdaFunction;

  constructor(scope: Construct, id: string, props: ImporterProps) {
    super(scope, id);
    const files = props.bucket.arnForObjects('imports/*');
    const logs = new LogGroup(this, 'Logs', {
      retention: RetentionDays.ONE_MONTH,
      encryptionKey: props.logsKey,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const role = new Role(this, 'Role', {
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      description: 'Spend Tracker importer: reads and deletes uploads under imports/, Data API on one cluster, one secret, its own log group',
      inlinePolicies: {
        importer: new PolicyDocument({
          statements: [
            new PolicyStatement({
              sid: 'Logs',
              actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
              resources: [logs.logGroupArn, `${logs.logGroupArn}:log-stream:*`],
            }),
            // One exact version at a time: the first upload for an import is read, and any other is deleted (SEC-6).
            new PolicyStatement({ sid: 'Uploads', actions: ['s3:GetObjectVersion', 's3:DeleteObjectVersion'], resources: [files] }),
            new PolicyStatement({
              sid: 'DataApi',
              actions: ['rds-data:ExecuteStatement', 'rds-data:BeginTransaction', 'rds-data:CommitTransaction', 'rds-data:RollbackTransaction'],
              resources: [props.cluster.clusterArn],
            }),
            new PolicyStatement({ sid: 'Secret', actions: ['secretsmanager:GetSecretValue'], resources: [props.appSecret.secretArn] }),
            new PolicyStatement({
              sid: 'DecryptFilesAndSecretOnly',
              actions: ['kms:Decrypt'],
              resources: [props.dataKey.keyArn],
              conditions: {
                StringEquals: { 'kms:ViaService': [`s3.${Aws.REGION}.amazonaws.com`, `secretsmanager.${Aws.REGION}.amazonaws.com`] },
              },
            }),
          ],
        }),
      },
    });

    this.function = new LambdaFunction(this, 'Function', {
      description: 'Spend Tracker importer: reads uploaded bank files and fetches exchange rates',
      runtime: Runtime.PROVIDED_AL2023,
      architecture: Architecture.ARM_64,
      handler: 'bootstrap',
      code: Code.fromAsset(props.codeDir),
      // Room for a 10 MB file as text, rows and the rows it's compared with.
      memorySize: 1024,
      // 100,000 rows is 200 inserts, after up to two minutes for a paused database to wake.
      timeout: Duration.minutes(10),
      role,
      logGroup: logs,
      environment: {
        // ARNs and names only, never secret values (§7.3).
        Database__ResourceArn: props.cluster.clusterArn,
        Database__SecretArn: props.appSecret.secretArn,
        Database__Name: databaseName,
        Imports__Bucket: props.bucket.bucketName,
        BaseCurrency: props.baseCurrency,
        ExchangeRates__Folder: 'https://www.ecb.europa.eu/stats/eurofxref/',
      },
    });

    // Not eventBridgeEnabled on the bucket: CDK would add a Lambda of its own just to set this property.
    (props.bucket.node.defaultChild as CfnBucket).notificationConfiguration = { eventBridgeConfiguration: { eventBridgeEnabled: true } };
    new Rule(this, 'FileArrived', {
      description: 'Starts the importer when a bank file is uploaded',
      eventPattern: {
        source: ['aws.s3'],
        detailType: ['Object Created'],
        detail: { bucket: { name: [props.bucket.bucketName] }, object: { key: [{ prefix: 'imports/' }] } },
      },
      targets: [new LambdaTarget(this.function)],
    });
    new Rule(this, 'DailyRates', {
      description: 'Fetches exchange rates on working days, after the ECB publishes them at about 16:00 Frankfurt time',
      schedule: Schedule.cron({ minute: '30', hour: '16', weekDay: 'MON-FRI' }),
      targets: [new LambdaTarget(this.function, { event: RuleTargetInput.fromObject({ refreshRates: true }) })],
    });

    const stack = Stack.of(this);
    const idOf = (construct: Construct) => stack.getLogicalId(construct.node.defaultChild as never);
    suppress(role, [
      {
        id: `AwsSolutions-IAM5[Resource::<${idOf(logs)}.Arn>:log-stream:*]`,
        reason: 'Lambda creates its own log stream names at runtime; the wildcard is limited to streams inside this function\'s own log group.',
      },
      {
        id: `AwsSolutions-IAM5[Resource::<${idOf(props.bucket)}.Arn>/imports/*]`,
        reason: 'Each import has its own key under imports/, and nothing else is stored there. The importer reads any import\'s file.',
      },
    ]);
  }
}
