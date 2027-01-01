# ADR-0004: ECB reference rates, converted through the euro and stored with each transaction

- **Status:** Accepted
- **Date:** 2027-01-01
- **Built in:** `backend/src/SpendTracker.Data/ExchangeRates`, `backend/src/SpendTracker.Importer`, `infra/src/stacks/importer.ts`
- **Related:** [ADR-0003](0003-rds-data-api.md), [ADR-0024](0024-one-background-importer.md), FR-2.2 to FR-2.6, NFR-S19, solution design §6

## Context

A household can have accounts in several currencies, but reports add everything up in one. Each transaction needs its amount in that base currency, at the rate for its own date. Imports often reach back years, so past rates matter as much as today's. The rates have to be free, and fetching them mustn't reveal anything about the household.

## Decision

- **Rates come from the European Central Bank's public files.** They need no key, cover about 30 currencies, and go back to January 1999. Any pair is worked out through the euro, with both rates from the same day.
- **The importer fetches them**, on working days at 16:30 UTC. The API also asks for them when a committed import has transactions without a rate, so a new deployment doesn't wait a day.
- **The first run loads the whole history. Later runs read the 90-day file**, not the daily one, so missed days fill themselves in.
- **A transaction uses the latest rate up to its date, at most 10 days old.** That covers weekends and holidays. An older rate means the ECB stopped publishing the currency.
- **The converted amount is stored with the transaction**, along with the rate and its date. When a rate arrives or changes, transactions from that day on are converted again.
- **Without a rate there is no converted amount.** The apps say so, and never show a guess.
- **The file is treated as untrusted.** Its size is limited, document type definitions are refused, and one bad value rejects the whole file.

## Alternatives considered

| Option | Why not |
|---|---|
| A commercial rates API | A key to store and rotate, usage limits, and often a charge for past rates. Asking for particular currencies also says something about the household |
| The Reserve Bank of Australia's rates | Only useful when the base currency is AUD |
| Converting when a report is read | Every report would look up a rate for each transaction, and a past report could change without a trace |
| A separate function for rates | Less access for the code that reads the ECB's file, but another binary to build, test and secure. The importer already has the database access it needs, and already treats its input as untrusted |
| Only the daily file | One missed run would leave a gap for good |

## Consequences

**Benefits:**
- There's no account, key or cost.
- Reports can add up a stored column.
- The requests are the same for every household.

**Costs we accept:**
- These are reference rates. A bank's own rate, with its margin, will differ by a few percent.
- Currencies the ECB doesn't publish, such as VND or AED, stay unconverted until manual rates are built (FR-2.5).
- A transaction dated today uses the previous rate until the evening's run.
- The job wakes the database once on each working day.
- If the base currency is changed, amounts are hidden until the next run converts them.

## Revisit when

- A household needs a currency that the ECB doesn't publish, often enough that manual rates are a chore.
- The ECB changes or withdraws the files. The importer's alarm reports that.
