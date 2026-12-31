# ADR-0024: One background function reads imports, without Step Functions for now

- **Status:** Accepted
- **Date:** 2026-12-31
- **Built in:** `backend/src/SpendTracker.Importer`, `backend/src/SpendTracker.Data/Importing`, `infra/src/stacks/importer.ts`
- **Related:** [ADR-0003](0003-rds-data-api.md), [ADR-0007](0007-csharp-native-aot-minimal-api.md), [ADR-0023](0023-file-uploads-direct-to-s3.md), FR-3.5 to FR-3.9, NFR-S19, SEC-6, solution design §5

## Context

An uploaded file has to be read in the background ([ADR-0023](0023-file-uploads-direct-to-s3.md)). The original design ran a Step Functions workflow with a function for each stage: parse, rules, fuzzy match, AI, transfers. Only the first stage exists so far. The admin also has to confirm the format part-way through, and may take days to do it.

## Decision

- **One Lambda function, the importer, does all the reading.** EventBridge starts it when S3 stores a file. The API starts it again, without waiting, when an admin chooses a format.
- **The status in `import_batches` is the workflow.** Each step checks the status and changes it in the same transaction, so a repeated or late event finds nothing to do.
- **A file's rows are saved in one transaction.** Either all of them are ready for review or none are.
- **The first version of a file that arrives is the only one read.** Its S3 version ID is stored with the import. Any other version is deleted.
- **Lambda retries a failed run twice.** An alarm reports each failure. If every try fails, the import stays at `reading` and the admin can cancel it.
- **Error messages are never logged**, only the kind of error and where it happened, because a database error can quote a value from the file.

## Alternatives considered

| Option | Why not |
|---|---|
| Step Functions now | One stage needs no orchestration. It would add a state machine, a role and state to keep in step with the database |
| Step Functions waiting for the admin's answer | A paused workflow for each import, with a token to store and expire, only to record what the status already says |
| An SQS queue in front of the importer | Better control of retries, and a place for failed events, but one more resource to secure for a few imports a month |
| Reading the file in the API | See [ADR-0023](0023-file-uploads-direct-to-s3.md): size and time limits, and untrusted files in the internet-facing function |

## Consequences

**Benefits:**
- There's one place to look for an import's progress, and it's the same place the apps read.
- Waiting for the admin costs nothing, however long it takes.
- The whole import can be tested on real MySQL without AWS.

**Costs we accept:**
- One run has to finish within the function's 10-minute limit.
- While a very large file is being saved, changes to its account have to wait.
- If the importer fails every time, nothing marks the import as failed. The alarm and the cancel button cover this.

## Revisit when

- The AI stage is built (M4). Calling Bedrock for many chunks, with limits and retries, is what Step Functions is good at.
- A run takes more than about half its time limit.
