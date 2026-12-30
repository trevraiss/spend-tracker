// SPDX-License-Identifier: AGPL-3.0-only
// Runs the database setup on every deploy, before the App stack (solution design §3.2 "Migrations"): schema
// migrations, the API's own database login and the first admin's row. It's a stack of its own so that a failed
// migration stops the deploy while the running app stays as it was.

import { Aws, CustomResource, Duration, FileSystem, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import type { IUserPool } from 'aws-cdk-lib/aws-cognito';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import { Architecture, Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { DatabaseCluster, DatabaseSecret } from 'aws-cdk-lib/aws-rds';
import type { Construct } from 'constructs';
import type { Artifacts } from '../artifacts.ts';
import type { DeployConfig } from '../config.ts';
import { suppress } from '../security.ts';
import { databaseName } from './data.ts';

export interface MigrationsStackProps extends StackProps {
  readonly config: DeployConfig;
  readonly artifacts: Artifacts;
  readonly dataKey: IKey;
  readonly logsKey: IKey;
  readonly cluster: DatabaseCluster;
  readonly appSecret: DatabaseSecret;
  readonly userPool: IUserPool;
}

export class MigrationsStack extends Stack {
  constructor(scope: Construct, id: string, props: MigrationsStackProps) {
    super(scope, id, props);
    const adminSecret = props.cluster.secret;
    if (adminSecret === undefined) throw new Error('the cluster has no admin secret');

    const logs = new LogGroup(this, 'MigratorLogs', {
      retention: RetentionDays.ONE_MONTH,
      encryptionKey: props.logsKey,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // The only role that can read the database admin's secret (§7.2, SEC-9).
    const role = new Role(this, 'MigratorRole', {
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      description: 'Spend Tracker migrator: Data API on one cluster, both database secrets, user lookup, its own log group',
      inlinePolicies: {
        migrator: new PolicyDocument({
          statements: [
            new PolicyStatement({
              sid: 'Logs',
              actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
              resources: [logs.logGroupArn, `${logs.logGroupArn}:log-stream:*`],
            }),
            new PolicyStatement({ sid: 'DataApi', actions: ['rds-data:ExecuteStatement'], resources: [props.cluster.clusterArn] }),
            new PolicyStatement({
              sid: 'Secrets',
              actions: ['secretsmanager:GetSecretValue'],
              resources: [adminSecret.secretArn, props.appSecret.secretArn],
            }),
            new PolicyStatement({
              sid: 'DecryptSecretsOnly',
              actions: ['kms:Decrypt'],
              resources: [props.dataKey.keyArn],
              conditions: { StringEquals: { 'kms:ViaService': `secretsmanager.${Aws.REGION}.amazonaws.com` } },
            }),
            new PolicyStatement({ sid: 'FindFirstAdmin', actions: ['cognito-idp:AdminGetUser'], resources: [props.userPool.userPoolArn] }),
          ],
        }),
      },
    });

    const migrator = new LambdaFunction(this, 'Migrator', {
      description: 'Spend Tracker database setup, run by CloudFormation on each deploy',
      runtime: Runtime.PROVIDED_AL2023,
      architecture: Architecture.ARM_64,
      handler: 'bootstrap',
      code: Code.fromAsset(props.artifacts.migratorDir),
      memorySize: 512,
      timeout: Duration.minutes(10),
      role,
      logGroup: logs,
      environment: {
        // ARNs and names only, never secret values (§7.3).
        Database__ResourceArn: props.cluster.clusterArn,
        Database__AdminSecretArn: adminSecret.secretArn,
        Database__AppSecretArn: props.appSecret.secretArn,
        Database__Name: databaseName,
        Cognito__UserPoolId: props.userPool.userPoolId,
      },
    });

    new CustomResource(this, 'Database', {
      resourceType: 'Custom::DatabaseSetup',
      serviceToken: migrator.functionArn,
      // If the migrator dies without answering, fail then instead of after CloudFormation's default hour.
      serviceTimeout: Duration.minutes(11),
      properties: {
        AdminEmail: props.config.adminEmail,
        // CloudFormation runs the setup only when a property changes, so a new build must change one.
        Build: FileSystem.fingerprint(props.artifacts.migratorDir),
      },
    });

    suppress(role, [
      {
        id: `AwsSolutions-IAM5[Resource::<${this.getLogicalId(logs.node.defaultChild as never)}.Arn>:log-stream:*]`,
        reason: 'Lambda creates its own log stream names at runtime; the wildcard is limited to streams inside this function\'s own log group.',
      },
    ]);
  }
}
