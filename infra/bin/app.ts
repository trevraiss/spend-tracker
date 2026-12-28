// SPDX-License-Identifier: AGPL-3.0-only
// CDK entry point (cdk.json runs `node bin/app.ts`). There is deliberately no deploy script: only the GitHub
// deploy workflow deploys, and templates synthesised anywhere else carry a rule that blocks deployment.

import { buildApp } from '../src/app.ts';

const { app, artifacts, config } = buildApp();
if (artifacts.origin !== 'ci') {
  console.warn(
    `Synthesising ${config.environment} with ${process.env['DEPLOY_CONFIG'] ? 'a supplied config' : 'local settings'} ` +
      'and placeholder artifacts. These templates can be reviewed but not deployed.',
  );
}
app.synth();
