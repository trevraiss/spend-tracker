// SPDX-License-Identifier: AGPL-3.0-only
// Builds the whole CDK app from one config (solution design §9). Used by bin/app.ts and by the tests, so the
// tests check exactly what CI would deploy.
//
// Stacks, in dependency order. Stateful stacks are kept on teardown; stateless ones can be replaced freely.
//   Keys (stateful)      KMS keys for data and logs
//   Network (stateful)   VPC with isolated subnets only
//   Data (stateful)      Aurora Serverless v2, Data API, database secrets
//   Auth (stateful)      Cognito user pool, groups, managed login domain, first admin
//   Migrations           migrator Lambda: schema, the API's database login, the first admin's row
//   App                  API Lambda, HTTP API, importer, app client, web and imports buckets, CloudFront
//   Observability        alarms, budget, CloudTrail

import { readFileSync } from 'node:fs';
import { App, Tags, Validations, type Stack } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { resolveArtifacts, type Artifacts } from './artifacts.ts';
import { loadDeployConfig, type ConfigSource, type DeployConfig } from './config.ts';
import { addDeployGuard, applyPermissionsBoundary } from './security.ts';
import { AppStack } from './stacks/app.ts';
import { AuthStack } from './stacks/auth.ts';
import { DataStack } from './stacks/data.ts';
import { KeysStack } from './stacks/keys.ts';
import { MigrationsStack } from './stacks/migrations.ts';
import { NetworkStack } from './stacks/network.ts';
import { ObservabilityStack } from './stacks/observability.ts';

export interface SpendTrackerApp {
  readonly app: App;
  readonly config: DeployConfig;
  readonly artifacts: Artifacts;
  readonly stacks: {
    readonly keys: KeysStack;
    readonly network: NetworkStack;
    readonly data: DataStack;
    readonly auth: AuthStack;
    readonly migrations: MigrationsStack;
    readonly app: AppStack;
    readonly observability: ObservabilityStack;
  };
}

export interface BuildOptions {
  readonly env?: NodeJS.ProcessEnv;
  /** Overrides the loaded config (tests). */
  readonly config?: { readonly config: DeployConfig; readonly source: ConfigSource };
  readonly outdir?: string;
}

/**
 * The feature flags in cdk.json. The CDK CLI passes them to the app, but tests create the App directly, so they
 * are loaded here too: tests must synthesise exactly what CI deploys.
 */
const cdkJsonContext = (
  JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8')) as { context: Record<string, unknown> }
).context;

export function buildApp(options: BuildOptions = {}): SpendTrackerApp {
  const env = options.env ?? process.env;
  const { config, source } = options.config ?? loadDeployConfig(env);
  if (config.customDomain !== null || config.enableWaf) {
    throw new Error('customDomain and enableWaf need the Edge stack, which is not built yet. Set them to null and false.');
  }
  const artifacts = resolveArtifacts(source, config.frontends, env);

  const app = new App({ context: cdkJsonContext, ...(options.outdir === undefined ? {} : { outdir: options.outdir }) });
  const prefix = `SpendTracker-${config.environment}`;
  // Account comes from the deploy role's credentials in CI; region always from the config.
  const stackEnv = { account: env['CDK_DEFAULT_ACCOUNT'], region: config.region };
  const common = { env: stackEnv, terminationProtection: config.environment === 'prod' };

  const keys = new KeysStack(app, `${prefix}-Keys`, { ...common, environment: config.environment });
  const network = new NetworkStack(app, `${prefix}-Network`, { ...common, logsKey: keys.logsKey });
  const data = new DataStack(app, `${prefix}-Data`, {
    ...common,
    config,
    vpc: network.vpc,
    dataKey: keys.dataKey,
    logsKey: keys.logsKey,
  });
  const auth = new AuthStack(app, `${prefix}-Auth`, { ...common, config });
  const migrations = new MigrationsStack(app, `${prefix}-Migrations`, {
    ...common,
    config,
    artifacts,
    dataKey: keys.dataKey,
    logsKey: keys.logsKey,
    cluster: data.cluster,
    appSecret: data.appSecret,
    userPool: auth.userPool,
  });
  // The setup looks the first admin up, so all of Auth must exist, not just the pool it refers to.
  migrations.addStackDependency(auth);
  const appStack = new AppStack(app, `${prefix}-App`, {
    ...common,
    config,
    artifacts,
    dataKey: keys.dataKey,
    logsKey: keys.logsKey,
    cluster: data.cluster,
    appSecret: data.appSecret,
    userPool: auth.userPool,
    userPoolDomain: auth.domain,
  });
  // New API code must never meet an old schema.
  appStack.addStackDependency(migrations);
  const observability = new ObservabilityStack(app, `${prefix}-Observability`, {
    ...common,
    config,
    logsKey: keys.logsKey,
    apiFunction: appStack.apiFunction,
    importerFunction: appStack.importerFunction,
    httpApi: appStack.httpApi,
  });

  const stacks = { keys, network, data, auth, migrations, app: appStack, observability };
  for (const stack of Object.values(stacks) as Stack[]) {
    addDeployGuard(stack, artifacts.origin);
    applyPermissionsBoundary(stack);
    Tags.of(stack).add('app', 'spend-tracker');
    Tags.of(stack).add('environment', config.environment);
  }
  // Any unacknowledged finding, warning or error, fails synth. Acknowledgments are also written into the
  // templates' Metadata, so reviewers see each reason next to the resource.
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true, writeSuppressionsToCloudFormation: true }));

  return { app, config, artifacts, stacks };
}
