# Security policy

Spend Tracker handles household financial data, so security reports are taken seriously.

## Reporting a vulnerability

**Please don't open a public issue.** Report it privately through GitHub's
[private vulnerability reporting](https://github.com/trevraiss/spend-tracker/security/advisories/new)
("Report a vulnerability" on the repository's **Security** tab).

Please include:

- what you found, and which component it affects (API, frontend, infrastructure, workflows or the setup template)
- steps to reproduce, or a proof of concept
- the version or commit you tested

You can expect an acknowledgement within 7 days. Once a fix is released, the advisory is published with credit to you, unless you'd rather not be named.

## Scope

In scope: this repository's code, GitHub workflows, the `deploy/aws-setup.yaml` template, and the
default configuration it deploys.

Out of scope: weaknesses that need a deployer to switch off documented security defaults, and vulnerabilities
in AWS or GitHub themselves, which should be reported to those vendors.

## Supported versions

Only the latest release gets security fixes. Deployers should upgrade by syncing their fork and running
the **Release** workflow for the new tag. See the release notes' *Security-relevant changes* section.

## Design

The threat model and the security tests are in [docs/solution-design.md](docs/solution-design.md), §7 and §10.1.
