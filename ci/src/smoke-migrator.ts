// SPDX-License-Identifier: AGPL-3.0-only
// AOT smoke test of the database migrator (solution design §9 CI step 6): runs the published binary as Lambda does,
// sends it CloudFormation's "Create" event and checks that it sets the database up and reports success.
//
//   node ci/src/smoke-migrator.ts [--lambda-image] <path-to-binary>     (see lambda-sandbox.ts)
//
// Stand-ins answer for the Data API, Secrets Manager, Cognito and CloudFormation. The first statement is told that
// the database is waking up, as after an idle period. SpendTracker.IntegrationTests runs the same SQL on real MySQL.

import { fileURLToPath } from 'node:url';
import { runInLambda, type ServiceAnswer, type ServiceRequest } from './lambda-sandbox.ts';

const appSecretArn = 'arn:aws:secretsmanager:us-east-1:000000000000:secret:smoke-test-app';
const adminEmail = 'admin@example.com';
const adminSubject = '00000000-0000-0000-0000-000000000000';
const password = 'smoke-test-password-not-a-secret';

/** The migrator's own settings. The names must be exactly those the Migrations stack gives the Lambda. */
export const migratorEnvironment: Readonly<Record<string, string>> = {
  Database__ResourceArn: 'arn:aws:rds:us-east-1:000000000000:cluster:smoke-test',
  Database__AdminSecretArn: 'arn:aws:secretsmanager:us-east-1:000000000000:secret:smoke-test-admin',
  Database__AppSecretArn: appSecretArn,
  Database__Name: 'spend_tracker',
  Cognito__UserPoolId: 'us-east-1_smoketest',
};

/** Statements that must have run, in this order. */
export const expectedStatements: readonly RegExp[] = [
  /^CREATE TABLE IF NOT EXISTS schema_migrations/,
  /^CREATE TABLE users/,
  /^INSERT INTO schema_migrations/,
  /^CREATE TABLE accounts/,
  /^INSERT INTO schema_migrations/,
  /^CREATE USER IF NOT EXISTS 'app'@'%'/,
  /^GRANT SELECT, INSERT, UPDATE, DELETE ON `spend\\_tracker`\.\* TO 'app'@'%'$/,
  /^INSERT INTO users/,
];

async function main(args: readonly string[]): Promise<void> {
  const statements: string[] = [];
  let resuming = true;
  let report: { Status?: string; Reason?: string } | undefined;

  const onServiceRequest = ({ method, path, target, body }: ServiceRequest): ServiceAnswer => {
    if (path === '/Execute') {
      if (resuming) {
        resuming = false;
        return { status: 400, body: { message: 'resuming' }, headers: { 'x-amzn-errortype': 'DatabaseResumingException' } };
      }
      statements.push((JSON.parse(body) as { sql: string }).sql);
      return { status: 200, body: { numberOfRecordsUpdated: 0, records: [], columnMetadata: [] } };
    }
    if (target === 'secretsmanager.GetSecretValue' && (JSON.parse(body) as { SecretId?: unknown }).SecretId === appSecretArn) {
      return { status: 200, body: { ARN: appSecretArn, SecretString: JSON.stringify({ username: 'app', password }) } };
    }
    if (target === 'AWSCognitoIdentityProviderService.AdminGetUser') {
      return { status: 200, body: { Username: adminSubject, UserAttributes: [{ Name: 'sub', Value: adminSubject }] } };
    }
    if (method === 'PUT' && path === '/cloudformation-answer') {
      report = JSON.parse(body) as typeof report;
      return { status: 200, body: {} };
    }
    return { status: 400, body: { __type: 'ResourceNotFoundException' } };
  };

  await runInLambda({
    args,
    environment: migratorEnvironment,
    events: (baseUrl) => [
      {
        RequestType: 'Create',
        ServiceToken: 'arn:aws:lambda:us-east-1:000000000000:function:smoke-test',
        ResponseURL: `${baseUrl}/cloudformation-answer`,
        StackId: 'smoke-test-stack',
        RequestId: 'smoke-test-request',
        LogicalResourceId: 'Database',
        ResourceType: 'Custom::DatabaseSetup',
        ResourceProperties: { ServiceToken: 'smoke-test', ServiceTimeout: '660', AdminEmail: adminEmail, Build: 'smoke-test' },
      },
    ],
    onServiceRequest,
    onResult: () => undefined,
  });

  if (report?.Status !== 'SUCCESS') throw new Error(`the migrator reported ${report?.Status ?? 'nothing'}: ${report?.Reason ?? ''}`);
  let position = 0;
  for (const expected of expectedStatements) {
    const found = statements.findIndex((statement, index) => index >= position && expected.test(statement));
    if (found < 0) throw new Error(`the migrator didn't run ${String(expected)} in the expected order`);
    position = found + 1;
  }
  console.log(`ok   waited for the database, ran ${String(statements.length)} statements in order and reported success`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv.slice(2));
}
