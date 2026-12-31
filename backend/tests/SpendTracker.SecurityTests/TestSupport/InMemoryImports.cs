// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Api.Importing;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.Importing;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>Files never arrive here, so a new import always replaces the last. IntegrationTests covers the real store.</summary>
internal sealed class InMemoryImportStore(IAccountStore accounts) : IImportStore
{
    private long _lastId;

    public async Task<StartImportResult> StartAsync(long accountId, string fileName, long userId, CancellationToken cancellationToken = default)
    {
        var all = await accounts.ListAsync(userId, isAdmin: true, cancellationToken);
        return all.SingleOrDefault(a => a.Id == accountId) switch
        {
            null => new StartImportResult(StartImportOutcome.UnknownAccount),
            { Archived: true } => new StartImportResult(StartImportOutcome.ArchivedAccount),
            _ => new StartImportResult(StartImportOutcome.Started, Interlocked.Increment(ref _lastId)),
        };
    }
}

internal sealed class FakeImportUploads : IImportUploads
{
    public Task<UploadForm> CreateFormAsync(long importId) => Task.FromResult(
        new UploadForm("https://imports.example.test/", new Dictionary<string, string> { ["key"] = S3ImportUploads.KeyFor(importId) }));
}
