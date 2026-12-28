# Spend Tracker: Product Requirements Document

| | |
|---|---|
| Status | Draft v0.1 |
| Last updated | 2026-12-28 |
| Owner | traiss |
| Related | [Solution design](solution-design.md) |

## 1. Summary

Spend Tracker is an open-source, self-hosted web app. A household uses it to import bank transactions from CSV files, sort them into categories with as little manual work as possible, and see how their spending changes over time.

It's licensed under **AGPL-3.0**. Anyone can fork the repo, or create their own copy from it as a template, and deploy it to their own AWS account through GitHub Actions. They don't need any build tools on their own machine. Each deployment serves one household. Financial data stays in that household's AWS account and is never sent to a shared service.

## 2. Goals and non-goals

### Goals
- **G1.** Import CSV exports from any bank, in any currency, without writing code.
- **G2.** Categorise most transactions automatically, and make reviewing and correcting the rest quick.
- **G3.** Track spending over time: category totals, trends and budgets in one reporting currency.
- **G4.** Be secure by default for deployers who aren't security specialists.
- **G5.** Keep running costs very low, targeting **under ~US$10/month** for a typical household.
- **G6.** Need close to no ongoing maintenance: no servers to patch.

### Non-goals (v1)
- Direct bank connections (open banking, screen scraping) or automatic syncing.
- Multi-household or SaaS hosting from a single deployment.
- Investment, asset or net-worth tracking.
- Native mobile apps. The web app will work well on mobile instead.
- Bill payment or moving money.

## 3. Users and roles

| Role | Description | v1 permissions |
|---|---|---|
| **Admin** | The person who deploys and owns the instance. There can be more than one. | Everything: manage users, accounts, import profiles, imports, rules, categories, budgets, settings, export |
| **Member** | A household member who has been invited | View transactions, reports and budgets. Edit the categories, tags and notes on existing transactions. Cannot import, manage users or change settings. |

- **Invite-only.** Self-registration is disabled. An admin invites people by email.
- **Account visibility (designed now, built later).** The data model allows each account to be either *shared* (visible to the whole household) or *private* (visible only to its owner and admins). In v1, every account is shared.

## 4. Scope

### In v1
Authentication with MFA, user invites, multi-currency accounts, CSV import profiles, staged imports with deduplication, the three-tier categorisation pipeline (exact, fuzzy, AI), the import review screen, rules created from corrections, two-level categories and tags, transfer and refund detection, reports, monthly budgets, data export, and backups.

### Planned later (v1.x)
Private accounts, split transactions, email alerts (budget thresholds, new subscriptions), detection of recurring payments and subscriptions, and optional bundled import profiles for common banks.

## 5. Functional requirements

Priorities: **M** = must have in v1, **S** = should have in v1, **L** = later.

### 5.1 Authentication and users
| ID | Requirement | Pri |
|---|---|---|
| FR-1.1 | Users sign in with email and password, plus **TOTP MFA (authenticator app), which is mandatory for every user**. | M |
| FR-1.2 | Self-registration is disabled. An admin invites a user by email, and the user sets a password and enrols MFA on first sign-in. | M |
| FR-1.3 | An admin can deactivate a user, remove a user, and reset a user's MFA. | M |
| FR-1.4 | Sessions expire after inactivity, configurable with a default of 60 minutes. Users can sign out of all sessions. | M |
| FR-1.5 | The first admin is created at deploy time from an email address in the deployment config. | M |

### 5.2 Accounts and currencies
| ID | Requirement | Pri |
|---|---|---|
| FR-2.1 | An admin can create, edit and archive accounts. Each account has a name, institution, type (transaction, savings, credit card, other), **currency (ISO 4217)**, default import profile, and an optional opening balance. | M |
| FR-2.2 | The deployment has one **reporting (base) currency**, set in settings with AUD as the default. | M |
| FR-2.3 | Every transaction keeps its **original amount and currency**. Each transaction also stores its amount in the base currency, using the **exchange rate for the transaction date**. | M |
| FR-2.4 | Exchange rates are fetched automatically every day from a public reference source. If the transaction date has no rate (a weekend or holiday), the most recent earlier rate is used. | M |
| FR-2.5 | An admin can enter a rate manually for any date or currency pair, which overrides the fetched rate. This covers currencies the reference source doesn't publish. | S |
| FR-2.6 | When a rate changes, the base-currency amounts that depend on it are recalculated. | S |
| FR-2.7 | Accounts have a `visibility` (shared or private) and an `owner` field. Only `shared` is available in v1. | M (model) / L (feature) |

### 5.3 CSV import
| ID | Requirement | Pri |
|---|---|---|
| FR-3.1 | Only admins can import. Each import is one CSV file for one account. | M |
| FR-3.2 | **Import profiles** describe a bank's CSV format: delimiter (`,` `;` tab), encoding (UTF-8, Windows-1252, ISO-8859-x), header row and rows to skip, date format, decimal separator (`.` or `,`), thousands separator, column mapping (date, description, amount *or* debit and credit columns, optional balance, optional reference, optional currency), and the sign convention. | M |
| FR-3.3 | The first time an account is imported, a **mapping wizard** previews the file, suggests a mapping, and saves the result as a profile. Profiles can be reused for other accounts. | M |
| FR-3.4 | The parser handles European conventions (`;` delimiter, `,` decimal separator, `dd.mm.yyyy` dates), so it works with Estonian bank exports. | M |
| FR-3.5 | Imports are **staged** as a *batch*. Staged transactions don't appear in reports until the batch is **committed**. | M |
| FR-3.6 | **Duplicates.** Exact duplicates of transactions already in the system (same account, date, amount and normalised description, with an allowance for identical rows within one file) are skipped automatically and counted. Near-duplicates (same account and amount, dates within ±3 days, similar description) are flagged for review. | M |
| FR-3.7 | An admin can **roll back** a committed batch, which removes all of its transactions. Rules created during that review are kept. | M |
| FR-3.8 | Rows that fail validation (bad date, non-numeric amount) are listed with the reason, and the rest of the file still imports. | M |
| FR-3.9 | Files are limited to 10 MB. The system is designed to handle at least 20,000 rows in one file, for loading history at the start. | M |
| FR-3.10 | Raw uploaded files are kept for a configurable period (default 90 days) and then deleted automatically. Transaction data is kept indefinitely. | S |

### 5.4 Categorisation pipeline
| ID | Requirement | Pri |
|---|---|---|
| FR-4.1 | Each staged transaction goes through the tiers in order and stops at the first tier that resolves it: **(1) exact rules → (2) fuzzy match → (3) AI suggestion (optional) → (4) unknown**. | M |
| FR-4.2 | **Exact rules** match the normalised description using `equals`, `contains`, `starts with` or `regex` (with the limits in NFR-S16). They can be limited by account, amount range and direction (debit or credit). Rules have a priority, and the highest-priority match wins. Confidence is 1.0. | M |
| FR-4.3 | **Fuzzy matching** compares the normalised description with descriptions of previously **confirmed** transactions, and produces a suggested category and a confidence score (0–1). | M |
| FR-4.4 | **Normalisation** removes the noise that bank descriptions carry: card numbers, long digit runs, dates and times, reference codes and repeated whitespace. It also converts text to upper case. Normalisation rules can be configured. | M |
| FR-4.5 | **AI suggestion** sends transactions that are still unresolved to a model on Amazon Bedrock and gets back a category and a confidence score. Only the **normalised description, amount, currency, direction and date** are sent, together with the category list. Account names, numbers and balances are never sent. | M |
| FR-4.6 | AI suggestion can be switched off in the deployment config. When it's off, the pipeline goes from fuzzy matching straight to unknown. | M |
| FR-4.7 | The confidence thresholds can be configured. Defaults: fuzzy ≥ 0.90 counts as a *strong suggestion*, 0.60–0.90 as a *weak suggestion*, and anything below 0.60 moves on to AI or unknown. | S |
| FR-4.8 | Every categorised transaction records its **source** (`rule`, `fuzzy`, `ai` or `manual`), its confidence, and the rule or match that produced the result. | M |

### 5.5 Import review
| ID | Requirement | Pri |
|---|---|---|
| FR-5.1 | After processing, the batch shows a **review screen with three groups**: **Matched** (exact rule), **Suggested** (fuzzy or AI, with its source and confidence), and **Unknown**. Each group shows how many transactions it holds. A fourth panel lists **flagged near-duplicates**. | M |
| FR-5.2 | **Matched**: collapsed by default, accepted in bulk, and each one can be overridden. | M |
| FR-5.3 | **Suggested**: sorted with the lowest confidence first. Each can be confirmed with one click, and filtered selections can be confirmed in bulk (e.g. "confirm all ≥ 0.9"). Each can be changed. | M |
| FR-5.4 | **Unknown**: the user picks a category using searchable, keyboard-friendly input. Transactions with the same normalised description can be categorised together. | M |
| FR-5.5 | When the user confirms or corrects a transaction, they can tick **"Always categorise like this"**, which creates an exact rule and lets them edit its pattern first. Confirmations without a rule still teach the fuzzy matcher. | M |
| FR-5.6 | A batch **can be committed while some transactions are still unknown**. They appear in a global **Uncategorised** queue for later. | M |
| FR-5.7 | The review screen shows the batch totals (number of rows, debits and credits, and the date range), so the user can check them against the bank statement. | S |

### 5.6 Transactions, categories and tags
| ID | Requirement | Pri |
|---|---|---|
| FR-6.1 | Categories have **two levels** (group → category, e.g. *Food → Groceries*), and each is one of three kinds: `expense`, `income` or `transfer`. A starter set is created on first deploy and can be edited. | M |
| FR-6.2 | Transactions can have any number of free-form **tags** (e.g. `holiday-2026`, `tax-deductible`). | M |
| FR-6.3 | A transaction list with filters: date range, account, category, tag, amount, text search, source and uncategorised. | M |
| FR-6.4 | A user can edit a transaction's category, tags and notes. Changes go to the audit log. | M |
| FR-6.5 | **Transfers between your own accounts** are detected: matching debit and credit amounts in two household accounts within ±3 days. Across currencies, the match allows for the FX difference (default ±3%). Detected transfers are suggested, then linked once confirmed, and they're left out of spending totals. | M |
| FR-6.6 | **Refunds** are credits categorised as expenses. They reduce that category's spending total instead of counting as income. | M |
| FR-6.7 | **Split transactions**: one transaction divided across several categories. | L |

### 5.7 Reporting and budgets
| ID | Requirement | Pri |
|---|---|---|
| FR-7.1 | A **dashboard** shows this month's spending by category group compared with last month and the average of the last 12 months, plus progress against each budget. | M |
| FR-7.2 | **Spending by category** over a chosen period, with monthly bars and drill-down from group to category to transactions. | M |
| FR-7.3 | **Trends**: monthly spending for each category over 12 to 60 months. | M |
| FR-7.4 | **Cash flow**: monthly income, spending and net, excluding transfers. | M |
| FR-7.5 | Reports are in the base currency by default. A report can be filtered to one account and shown in that account's own currency. | M |
| FR-7.6 | **Monthly budgets** for each category or category group, in the base currency, with progress shown and a budget-versus-actual history. | M |
| FR-7.7 | Email alerts when a budget passes a threshold. | L |
| FR-7.8 | Detection of recurring payments and subscriptions. | L |

### 5.8 Administration and data
| ID | Requirement | Pri |
|---|---|---|
| FR-8.1 | **Export** all data (transactions, accounts, categories, rules, budgets) as CSV and JSON. | M |
| FR-8.2 | An **audit log** of security and data events: sign-ins handled by Cognito; imports, commits, rollbacks, rule changes, user changes and exports logged by the app. Admins can view it. | M |
| FR-8.3 | Settings for the base currency, categorisation thresholds, session timeout and raw-file retention. | M |
| FR-8.4 | A documented way to **delete everything** for good (tearing down the stack, including retained resources). | M |

## 6. Non-functional requirements

### 6.1 Security (detail in the solution design, §7)
| ID | Requirement |
|---|---|
| NFR-S1 | **Single-tenant.** Each deployment is isolated in its own AWS account. The account should be dedicated to this app. |
| NFR-S2 | MFA is mandatory for every user. Strong password policy. Invite-only. |
| NFR-S3 | **Geographic restriction.** The web app and API are only served to countries on a configured allowlist (default: `AU`). |
| NFR-S4 | All data is encrypted in transit (TLS 1.2+) and at rest with customer-managed KMS keys. |
| NFR-S5 | No servers, SSH or open inbound ports. The database is in isolated subnets and can't be reached from the internet. |
| NFR-S6 | Every component has least-privilege IAM. No long-lived credentials in code or config. |
| NFR-S7 | Security response headers (strict CSP, HSTS, frame-ancestors none). |
| NFR-S8 | CloudTrail is enabled. App audit log. Alarms on authentication anomalies and errors. |
| NFR-S9 | Supply chain: dependencies are pinned with lockfiles, automated dependency updates, and an SBOM produced in CI. |
| NFR-S10 | AWS WAF is available as an **optional** add-on (off by default, ~US$8–10/month). |
| NFR-S11 | Data sent to Bedrock is kept to the minimum (FR-4.5) and stays inside AWS. Bedrock doesn't use prompts for training. |
| NFR-S12 | **Deny-by-default authorisation.** Every API route has an explicit authorisation policy, and only the health check allows anonymous access. CI checks this with a route inventory and a role-matrix test across anonymous, member, admin and disabled users. |
| NFR-S13 | User identity comes only from the token validated by the platform, never from request headers. Requests that skip the CDN are rejected. |
| NFR-S14 | All database access uses parameters, and a build-time analyzer enforces this. Sort and filter fields come from allowlists. Each database user has the least privilege it needs, and tests check the grants. |
| NFR-S15 | AI output is treated as untrusted. It's validated strictly against the category list and the batch, and can only produce *suggestions* that a person reviews. Transaction text that tries to instruct the model can't change anything beyond a suggestion. |
| NFR-S16 | User-defined regex rules can't cause catastrophic backtracking: matching is linear-time, with a timeout and a pattern length limit, and patterns are checked when saved. |
| NFR-S17 | **Uploads are constrained:** an exact storage key for each batch, 10 MB maximum, 5-minute expiry, and encryption required. The CSV parser has row, column and field limits. CSV export escapes formula-injection characters (`= + - @`, tab, carriage return). |
| NFR-S18 | Tokens are never stored in browser-persistent storage. Signing out revokes the refresh token. |
| NFR-S19 | Logs never contain transaction descriptions, amounts, account names, tokens or presigned URLs. |
| NFR-S20 | **Security gates.** Every threat in the threat model has an automated test. Failing security tests block merges and releases, as set out in solution design §10.1. Covered: SAST, dependency and secret scanning, IaC policy checks, fuzzing, DAST, and a restore drill before each release. |
| NFR-S21 | **GitHub is part of the production trust boundary.** Maintainer accounts use phishing-resistant 2FA, a private email, and signed commits and tags. Every deploy, and every assumption of the deploy role, sends an alert from AWS, outside GitHub. |
| NFR-S22 | **Nothing sensitive in public CI output.** Deployment config and test credentials are masked secrets. Build artifacts carry no config. Test traces are redacted and scanned for secrets before upload, and retention is short. |
| NFR-S23 | The AWS trust for GitHub OIDC is pinned to **immutable** repository and owner IDs, the environment and the deploy workflow. There's one role per environment. |
| NFR-S24 | The deploy pipeline can't escalate privileges. A permissions boundary covers the deploy role and every role it creates, and it can't create IAM users or access keys. |
| NFR-S25 | CI is hardened against malicious contributions: outside contributors' workflows need approval, tokens are read-only by default, deployable builds use no caches, actions are pinned and allowlisted, workflows are scanned for injection, and self-hosted runners are never used. |
| NFR-S26 | `main` and release tags are protected by rulesets (reviews, signed commits, status checks, no force-push or deletion). CODEOWNERS covers workflows, infrastructure and security code. |
| NFR-S27 | Deployers deploy **only tagged, attested releases**. A preflight check of the repo's settings runs before every deploy and fails closed for prod. |
| NFR-S28 | **The dev environment never holds real data.** It's seeded only with synthetic data and shows a visible "DEV" banner. |

### 6.2 Cost
| ID | Requirement |
|---|---|
| NFR-C1 | Target **under ~US$10/month** for a typical household (≤ 5 users, a few hundred transactions a month). No always-on compute, NAT gateways or load balancers. |
| NFR-C2 | The database scales to zero when idle. |
| NFR-C3 | An AWS Budgets alarm is created at deploy time, with a configurable threshold (default US$15). |

### 6.3 Performance and availability
| ID | Requirement |
|---|---|
| NFR-P1 | Once the database is awake, pages load in < 2 s at p95 for up to 100k transactions. |
| NFR-P2 | **Cold start.** The first request after the database has been idle may take up to ~30 s. The UI shows a "waking up" state and retries automatically. |
| NFR-P3 | A monthly import of 500 rows finishes processing, AI tier included, within 2 minutes. |
| NFR-P4 | Availability target 99% (household use). Single-region deployment. |

### 6.4 Data protection
| ID | Requirement |
|---|---|
| NFR-D1 | Point-in-time recovery for at least 14 days (configurable). |
| NFR-D2 | Optional copy of database snapshots to a second region. |
| NFR-D3 | Deletion protection on the database. Stack teardown keeps data unless explicitly told to delete it. |

### 6.5 Deployability and maintainability
| ID | Requirement |
|---|---|
| NFR-M1 | **Deploying only through GitHub Actions.** A deployer forks the repo or creates a copy from the template, runs a one-time AWS setup with a versioned CloudFormation template from a GitHub release (which creates the GitHub OIDC trust, the deploy role, the permissions boundary and the deploy alarms), stores the deployment config as a GitHub Environment **secret**, and runs the Release workflow for a tagged release. They need no local tools, and the repo never contains deployment config. |
| NFR-M2 | Works in any AWS region that offers Aurora Serverless v2 and Cognito. Bedrock is optional, and its region can be configured separately. |
| NFR-M3 | To upgrade, sync the fork with upstream and run the release workflow. Database schema migrations run automatically and only move forward. |
| NFR-M4 | Licensed **AGPL-3.0-only**. README, deployment guide, threat model, contribution guide. Contributions need a DCO sign-off (`git commit -s`). |
| NFR-M5 | Accessibility: WCAG 2.1 AA for the core flows. Works on current evergreen browsers, both desktop and mobile. |
| NFR-M6 | **Two equivalent frontends**, one in React and one in Angular, with the same features and behaviour, both built against one API contract. A deployer can deploy either or both. Every user-facing requirement applies to both. |
| NFR-M7 | The backend is written in **C# (.NET LTS)**. |
| NFR-M8 | **Source availability (AGPL §13).** Every running instance shows a "Source code" link to the exact source it was built from: repository URL plus commit. The repository URL defaults to the deployer's own repo, so modified forks meet the AGPL automatically. |
| NFR-M9 | **Portable development.** The repo builds and tests on Windows, macOS and Linux with only the pinned .NET SDK, Node.js LTS and a Docker-compatible container runtime. There are no OS-specific scripts. Tests that need containers are skipped locally when no runtime is available, but CI never skips them. |
| NFR-M10 | **Only CI builds deployable artifacts.** Lambda packages and web bundles are built once in GitHub Actions, given a build-provenance attestation, and the same artifact is promoted from dev to prod. Artifacts carry no environment config: frontends read runtime config, and infrastructure is synthesised inside the deploy job. Local builds are for development and testing only, and there's no local deploy command. |
| NFR-M11 | Every dependency's licence must be compatible with AGPL-3.0. CI checks this. |

## 7. Key user flows

1. **First deploy.**
   1. The deployer forks the repo or creates a copy from the template.
   2. They create a CloudFormation stack in their AWS account from the release's `aws-setup.yaml` (it creates the OIDC trust, deploy role, permissions boundary and deploy alarms).
   3. They apply the repo settings checklist, and add the `prod` environment's config (region, admin email, allowed countries, base currency, options) as a secret in GitHub settings.
   4. They run the **Release** workflow for a release tag. A preflight check confirms the repo settings before anything deploys.

   The admin then gets an invite email, sets a password and enrols TOTP.
2. **Set up an account.** Admin → Accounts → New (name, currency EUR, institution) → first import → mapping wizard → profile saved.
3. **Monthly import.** Admin uploads a CSV → processing (a few seconds to minutes) → review screen → confirm the suggested transactions in bulk → resolve the unknowns, ticking "always categorise like this" for recurring merchants → commit.
4. **Check spending.** A member opens the dashboard → sees groceries are 20% over budget → drills into the transactions.
5. **Fix a bad import.** Admin → Imports → batch → Roll back → re-import with a corrected profile.

## 8. Assumptions and constraints
- Households have up to ~10 users and up to ~200k transactions in total.
- Users can download CSV files from their banks. CSV formats differ by bank and can change without warning.
- One reporting currency per deployment.
- Exchange rates come from the European Central Bank's daily reference rates, which cover about 30 currencies including AUD and EUR. Other currencies need manual rates (FR-2.5).
- Bedrock model availability differs by region. Deployers outside supported regions can point to a different region for Bedrock, or turn AI off.

## 9. Risks
| Risk | Impact | Mitigation |
|---|---|---|
| Waking the database takes too long for the UI | Bad first impression | A "waking up" state, background retry, a warm-up call on page load, and a configurable auto-pause delay |
| Bank CSV formats change | Imports break | Validation errors for each row, an editable profile, rollback |
| AI miscategorises transactions | Wrong reports | AI results are always *suggestions* that a person confirms. Rules take precedence. |
| A deployer weakens security settings | Data exposure | Secure defaults, guard-rails in the config schema, and a threat-model document |
| Costs grow unexpectedly | Budget overrun | A Budgets alarm, no always-on resources, and costs documented per feature |

## 10. Success measures
- After three months of use, at least 80% of transactions in a monthly import are categorised automatically by a rule or a fuzzy match.
- Reviewing a monthly import takes under 5 minutes.
- Median monthly AWS cost is under US$10.
- A new deployer gets a working instance in under 30 minutes by following the README.

## 11. Open questions
1. ~~Licence choice~~: resolved as **AGPL-3.0-only** (2026-12-28).
2. Whether to include ready-made import profiles for common banks in v1.1.
3. Whether to offer an optional upgrade to Cognito threat protection (adaptive authentication, compromised-credential checks). It costs about US$0.02 per user per month.
