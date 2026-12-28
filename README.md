# Spend Tracker

A self-hosted web app for households to **import bank CSV exports, categorise spending, and track it over time**.
Each household runs its own copy in its own AWS account, so financial data never passes through a shared service.

> **Status:** early development (milestone M1). Not ready for real data yet.

## Features (v1 scope)

- CSV import from any bank, with saved column-mapping profiles, including European formats (`;`, `,` decimals, `dd.mm.yyyy`)
- Multiple currencies, converted to one reporting currency using European Central Bank reference rates
- Automatic categorisation: exact rules → fuzzy matching → optional AI suggestions (Amazon Bedrock), followed by a review screen
- Two-level categories, tags, transfer and refund detection, budgets, and reports
- Invite-only household access with mandatory MFA. Two frontends, React and Angular, with identical features.

See the [PRD](docs/PRD.md) and the [solution design](docs/solution-design.md).

## Architecture in one line

CloudFront (geo-restricted) → S3 frontends + API Gateway → C# (.NET, Native AOT) Lambdas → Aurora MySQL Serverless v2
(scales to zero) through the RDS Data API. Cognito handles sign-in. Typical cost is about **US$6–10/month** for a household.

## Deploying your own copy

You'll need a GitHub account and an AWS account, but **no local tools**. All builds and deploys run in GitHub Actions.

1. Fork this repo, or use **Use this template**.
2. Download `aws-setup.yaml` from the release you want, and create a stack from it in the CloudFormation console.
3. Apply the repository settings checklist, and add your deployment config as a GitHub Environment secret.
4. Run the **Release** workflow for that release tag.

The full deployment guide arrives with milestone M6.

## Developing

See [CONTRIBUTING.md](CONTRIBUTING.md). You need the .NET SDK (version in `global.json`), Node.js (version in `.nvmrc`) and a
container runtime. No AWS account is needed.

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).

## Licence and source code

Copyright © 2026 trevraiss and contributors.

Licensed under the **GNU Affero General Public License v3.0 only** ([LICENSE](LICENSE)). If you run a modified version
for others over a network, you must offer them its source. Every instance shows a **Source code** link pointing to
the exact commit it was built from. By default that's your own fork, so this happens automatically.

## Disclaimer

This software is provided **without warranty** (see the licence). It isn't financial advice. If you deploy it, you're
responsible for securing your own AWS and GitHub accounts and for the data you put in it.
