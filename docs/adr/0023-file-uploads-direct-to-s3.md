# ADR-0023: File uploads of any size go straight from the browser to S3

- **Status:** Accepted
- **Date:** 2026-12-31
- **Built in:** `backend/src/SpendTracker.Api/Importing/ImportUploads.cs`, `Endpoints/ImportEndpoints.cs`, the `Imports` bucket in `infra/src/stacks/app.ts` (bank files, the first and so far only upload)
- **Related:** [ADR-0007](0007-csharp-native-aot-minimal-api.md), [ADR-0011](0011-deny-by-default-authorisation.md), FR-3.1, FR-3.9, NFR-S17, NFR-S19, SEC-6, solution design §5 and §7.1

## Context

Users need to give the app files. Bank CSV files of up to 10 MB (FR-3.9) come first, and later features may add other kinds.

The API is one Lambda function behind an API Gateway HTTP API. Lambda accepts at most 6 MB per synchronous request, and less for a body that API Gateway has to base64-encode. The API's own timeout is 29 seconds.

Every uploaded file is untrusted input, whatever its size, and may hold private data that must never reach the logs (NFR-S19).

## Decision

**Every file a user uploads goes from the browser to S3 with a presigned POST form. The API never receives file contents.** For each kind of file:

1. **The API authorises the upload.** It checks the user's role, records the upload, and returns the form. The API role can write to that kind's key prefix but can't read from it.
2. **The signed policy sets the limits, and S3 enforces them:** one exact key chosen by the server, a minimum and maximum size, the content type, SSE-KMS with our key, and an expiry of 5 minutes.
3. **A separate function reads the file**, with its own permissions and its own resource limits. It processes a file only if there's a record waiting for it.
4. **Stored files have a retention period**, after which they're deleted.

**Small files are not an exception.** Size isn't what makes a file risky: a 5 KB file can attack a parser as well as a 5 MB one can. A second route would need its own size, type, encryption and logging controls and its own tests, and each new feature would have to choose between the two. All we'd save is one extra request per upload, plus the wait for the file to be processed in the background.

This covers files. Ordinary form data, such as an account's details, is still sent to the API as JSON.

### Bank files

| Setting | Value |
|---|---|
| Who can upload | Admins |
| Key | `imports/{batchId}/source.csv` |
| Size | 1 byte to 10 MB |
| Content type | `text/csv` |
| Retention | `rawFileRetentionDays` in the deploy config |
| If the upload fails | The admin starts again, and the import that never got its file is cancelled and replaced |

## Alternatives considered

| Option | Why not |
|---|---|
| Send files through the API | Can't carry 10 MB, and puts untrusted file contents in the internet-facing function |
| Send small files through the API and large ones to S3 | Two routes to secure, test and maintain, for a small gain in speed |
| Send files through the API in pieces | Gets around the size limit, but we'd have to build and secure reassembly, ordering and clean-up |
| Presigned PUT URL | Simpler for the browser, but its signature can't express a size range the way a POST policy can |
| Read the file in the browser and send its contents as JSON | The server would still have to check everything, both frontends would need the parser, and there would be no original file to read again |

## Consequences

**Benefits:**
- There's one upload pattern to secure, test and reuse.
- File size isn't tied to Lambda's request limit, and a slow upload doesn't use API time.
- The internet-facing function never parses a file and can't log its contents.
- A stored file can be read again without another upload.

**Costs we accept:**
- Even a tiny file needs two requests and background processing, so the user sees a short wait instead of an immediate answer.
- The browser talks to a second origin, so the bucket needs a CORS rule and the CSP needs the bucket's address in `connect-src`.
- S3 checks the declared content type, not the contents. A file of the wrong kind is found only when it's read.
- The form's fields are a credential. Anyone who has them can upload to that one key until they expire, more than once. They must never be logged, and a reader must not process a second upload to the same key.
- An upload can fail after it's been recorded, so each feature has to handle records that never received a file.

## Revisit when

- A feature needs an answer about a small file immediately, and background processing is too slow for it. Record that exception in its own ADR.
- A file has to be larger than 5 GB, the most a single S3 POST can carry.
- We need to check a file's contents before it's stored.
