// SPDX-License-Identifier: AGPL-3.0-only
// The database can't be reached over the network (solution design §1 principle 4), data is encrypted with the
// customer managed key, and recovery settings follow the config.

import { beforeAll, describe, expect, it } from 'vitest';
import { exampleConfig, synth, type Json, type Synth } from './synth.ts';

let s: Synth;
beforeAll(() => {
  s = synth(exampleConfig({ database: { maxAcu: 3, autoPauseSeconds: 600, backupRetentionDays: 21, crossRegionBackupRegion: null } }));
});

const cluster = (): Json =>
  (Object.values(s.templates.data.findResources('AWS::RDS::DBCluster'))[0] as Json)['Properties'] as Json;

describe('network isolation', () => {
  it('has no internet gateway, NAT gateway or public subnets', () => {
    expect(s.resources('AWS::EC2::InternetGateway')).toEqual([]);
    expect(s.resources('AWS::EC2::NatGateway')).toEqual([]);
    for (const [where, subnet] of s.resources('AWS::EC2::Subnet')) {
      expect((subnet['Properties'] as Json)['MapPublicIpOnLaunch'], where).toBe(false);
    }
  });

  it('gives the database security group no inbound rules and no outbound access', () => {
    s.templates.data.resourceCountIs('AWS::EC2::SecurityGroupIngress', 0);
    const groups = Object.values(s.templates.data.findResources('AWS::EC2::SecurityGroup')).map((g) => (g as Json)['Properties'] as Json);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.['SecurityGroupIngress']).toBeUndefined();
    expect(JSON.stringify(groups[0]?.['SecurityGroupEgress'])).toContain('255.255.255.255/32'); // CDK's "no egress" marker
  });

  it('runs no Lambda inside the VPC', () => {
    for (const [where, fn] of s.resources('AWS::Lambda::Function')) {
      expect((fn['Properties'] as Json)['VpcConfig'], where).toBeUndefined();
    }
  });

  it('logs VPC flow logs', () => {
    s.templates.network.resourceCountIs('AWS::EC2::FlowLog', 1);
  });
});

describe('Aurora', () => {
  it('uses the Data API, Serverless v2 with auto-pause, and the configured ceiling', () => {
    expect(cluster()).toMatchObject({
      EnableHttpEndpoint: true,
      ServerlessV2ScalingConfiguration: { MinCapacity: 0, MaxCapacity: 3, SecondsUntilAutoPause: 600 },
    });
  });

  it('is encrypted with the data key, protected from deletion and snapshotted on removal', () => {
    expect(cluster()['StorageEncrypted']).toBe(true);
    expect(JSON.stringify(cluster()['KmsKeyId'])).toContain('DataKey');
    expect(cluster()['DeletionProtection']).toBe(true);
    s.templates.data.hasResource('AWS::RDS::DBCluster', { DeletionPolicy: 'Snapshot', UpdateReplacePolicy: 'Snapshot' });
  });

  it('keeps point-in-time recovery for the configured number of days', () => {
    expect(cluster()['BackupRetentionPeriod']).toBe(21);
  });

  it('requires TLS and turns off LOAD DATA LOCAL INFILE', () => {
    s.templates.data.hasResourceProperties('AWS::RDS::DBClusterParameterGroup', {
      Parameters: { require_secure_transport: 'ON', local_infile: '0' },
    });
  });

  it('exports only logs that contain no SQL text (SEC-13)', () => {
    expect(cluster()['EnableCloudwatchLogsExports']).toEqual(['error', 'slowquery']);
  });

  it('encrypts every database secret with the data key', () => {
    for (const [where, secret] of s.resources('AWS::SecretsManager::Secret')) {
      expect(JSON.stringify((secret['Properties'] as Json)['KmsKeyId']), where).toContain('DataKey');
    }
  });

  it('encrypts every log group with the logs key and keeps logs for 30 days', () => {
    const groups = s.resources('AWS::Logs::LogGroup');
    expect(groups.length).toBeGreaterThan(0);
    for (const [where, group] of groups) {
      expect(JSON.stringify((group['Properties'] as Json)['KmsKeyId']), where).toContain('LogsKey');
      expect((group['Properties'] as Json)['RetentionInDays'], where).toBe(30);
    }
  });

  it('rotates both KMS keys and keeps them on teardown', () => {
    const keys = Object.values(s.templates.keys.findResources('AWS::KMS::Key')) as Json[];
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      expect((key['Properties'] as Json)['EnableKeyRotation']).toBe(true);
      expect(key['DeletionPolicy']).toBe('Retain');
    }
  });
});
