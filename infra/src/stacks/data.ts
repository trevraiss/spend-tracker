// SPDX-License-Identifier: AGPL-3.0-only
// Aurora MySQL Serverless v2 with auto-pause, reached only through the RDS Data API (solution design §3, ADR-0003).
// The security group has no inbound rules: nothing in or out of the VPC can open a connection to the database.

import { Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { SecurityGroup, SubnetType, type IVpc } from 'aws-cdk-lib/aws-ec2';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import {
  AuroraMysqlEngineVersion,
  ClusterInstance,
  Credentials,
  DatabaseCluster,
  DatabaseClusterEngine,
  DatabaseSecret,
  ParameterGroup,
} from 'aws-cdk-lib/aws-rds';
import type { Construct } from 'constructs';
import type { DeployConfig } from '../config.ts';
import { suppress } from '../security.ts';

export const databaseName = 'spend_tracker';

export class DataStack extends Stack {
  readonly cluster: DatabaseCluster;
  /** The `app` database user: DML on the app schema only (SEC-10). Created by the grants migration. */
  readonly appSecret: DatabaseSecret;

  constructor(
    scope: Construct,
    id: string,
    props: StackProps & { readonly config: DeployConfig; readonly vpc: IVpc; readonly dataKey: IKey; readonly logsKey: IKey },
  ) {
    super(scope, id, props);
    const { config } = props;
    const clusterIdentifier = `spend-tracker-${config.environment}`;

    const securityGroup = new SecurityGroup(this, 'NoInbound', {
      vpc: props.vpc,
      description: 'Aurora: no inbound rules. Access is only through the IAM-authorised Data API.',
      allowAllOutbound: false,
    });

    // Created here (not with cloudwatchLogsRetention) so they're KMS-encrypted and need no log-retention Lambda.
    // audit and general logs are not exported: they would record SQL text, including transaction data (SEC-13).
    const exportedLogs = ['error', 'slowquery'];
    const logGroups = exportedLogs.map(
      (name) =>
        new LogGroup(this, `Log-${name}`, {
          logGroupName: `/aws/rds/cluster/${clusterIdentifier}/${name}`,
          retention: RetentionDays.ONE_MONTH,
          encryptionKey: props.logsKey,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
    );

    const engine = DatabaseClusterEngine.auroraMysql({ version: AuroraMysqlEngineVersion.VER_3_12_0 });
    this.cluster = new DatabaseCluster(this, 'Cluster', {
      clusterIdentifier,
      engine,
      parameterGroup: new ParameterGroup(this, 'Parameters', {
        engine,
        parameters: { require_secure_transport: 'ON', local_infile: '0' },
      }),
      credentials: Credentials.fromGeneratedSecret('cluster_admin', {
        secretName: `spend-tracker/${config.environment}/db-admin`,
        encryptionKey: props.dataKey,
      }),
      writer: ClusterInstance.serverlessV2('Writer', { autoMinorVersionUpgrade: true, publiclyAccessible: false }),
      serverlessV2MinCapacity: 0,
      serverlessV2MaxCapacity: config.database.maxAcu,
      serverlessV2AutoPauseDuration: Duration.seconds(config.database.autoPauseSeconds),
      vpc: props.vpc,
      vpcSubnets: { subnetType: SubnetType.PRIVATE_ISOLATED },
      securityGroups: [securityGroup],
      defaultDatabaseName: databaseName,
      storageEncrypted: true,
      storageEncryptionKey: props.dataKey,
      backup: { retention: Duration.days(config.database.backupRetentionDays), preferredWindow: '16:00-17:00' },
      preferredMaintenanceWindow: 'Sun:17:00-Sun:18:00',
      deletionProtection: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
      enableDataApi: true,
      cloudwatchLogsExports: exportedLogs,
      copyTagsToSnapshot: true,
    });
    for (const logGroup of logGroups) this.cluster.node.addDependency(logGroup);

    this.appSecret = new DatabaseSecret(this, 'AppUser', {
      username: 'app',
      secretName: `spend-tracker/${config.environment}/db-app`,
      encryptionKey: props.dataKey,
      excludeCharacters: ' %+~`#$&*()|[]{}:;<>?!\'/@"\\',
    });

    suppress(this.cluster, [
      {
        id: 'AwsSolutions-RDS6',
        reason: 'Code reaches the database only through the RDS Data API, which authorises with IAM plus a Secrets Manager secret; there is no network path to use IAM DB auth on.',
      },
      {
        id: 'AwsSolutions-RDS11',
        reason: 'A non-default port only hides a listener from scanners. The cluster has no inbound rules and no route from any network, so no client can reach any port.',
      },
      {
        id: 'AwsSolutions-RDS14',
        reason: 'Backtrack is not available on Aurora Serverless v2; recovery uses point-in-time restore with the configured retention (SEC-16 restore drill).',
      },
      {
        id: 'AwsSolutions-RDS16',
        reason: 'audit and general logs would record SQL text, including transaction descriptions and amounts (SEC-13). error and slowquery logs are exported.',
      },
    ]);
    suppress(this.cluster, [
      {
        id: 'AwsSolutions-SMG4',
        reason: 'Rotation needs a rotation Lambda with a network path to the database, which this design deliberately has none of. Rotate manually; the procedure goes in the deployment guide (M6).',
      },
    ]);
    suppress(this.appSecret, [
      {
        id: 'AwsSolutions-SMG4',
        reason: 'Rotation needs a rotation Lambda with a network path to the database, which this design deliberately has none of. Rotate manually; the procedure goes in the deployment guide (M6).',
      },
    ]);
  }
}
