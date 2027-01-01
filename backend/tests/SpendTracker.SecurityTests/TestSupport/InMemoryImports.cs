// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.Runtime;
using SpendTracker.Api.Importing;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.Importing;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>
/// Every import looks ready for review, and every change to one works, so the role matrix can call each route in any
/// order. Import 404 doesn't exist and 409 is always at the wrong stage. IntegrationTests covers the real store.
/// </summary>
internal sealed class InMemoryImportStore(IAccountStore accounts) : IImportStore
{
    public const long MissingId = 404;
    public const long WrongStatusId = 409;

    /// <summary>Has a transaction in a currency with no rate yet.</summary>
    public const long NoRateId = 503;

    private static readonly ImportFormatDocument SampleFormat = new(
        "utf-8", ",", "\"", 0, HasHeader: true, "d/M/yyyy", ".", null,
        new ImportColumnsDocument(0, [1], new ImportAmountDocument(ImportAmountMode.SignedAmount, 2, false, null, null, null, null, null), null, 3, null));

    private long _lastId;

    /// <summary>Set when the importer couldn't be started.</summary>
    public long? ReturnedToFormat { get; private set; }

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

    public Task<IReadOnlyList<Import>> ListAsync(CancellationToken cancellationToken = default) =>
        Task.FromResult<IReadOnlyList<Import>>([Sample(1)]);

    public Task<ImportDetails?> FindAsync(long id, CancellationToken cancellationToken = default)
    {
        var format = SampleFormat;
        return Task.FromResult(id == MissingId
            ? null
            : new ImportDetails(
                Sample(id), Error: null, [new ImportProblem(7, "The date isn't in the chosen format.")], format,
                new DetectedFormatDocument("utf-8", ",", 0, ["Date", "Description", "Amount", "Balance"], [["31/01/2026", "CAFE", "-4.50", "95.50"]], format, false)));
    }

    public Task<IReadOnlyList<AccountImportFormat>> ListFormatsAsync(CancellationToken cancellationToken = default) =>
        Task.FromResult<IReadOnlyList<AccountImportFormat>>([new AccountImportFormat(1, SampleFormat)]);

    public Task<IReadOnlyList<ImportedTransaction>> ListTransactionsAsync(
        long id, bool possibleDuplicatesOnly, long afterId, CancellationToken cancellationToken = default)
    {
        var date = new DateOnly(2026, 1, 31);
        ImportedTransaction[] all =
        [
            new(10, date, "CAFE", -4.5m, null),
            new(11, date, "GROCER", -20m, new DuplicateCandidate(date.AddDays(-1), "GROCER PENDING", -20m)),
        ];
        return Task.FromResult<IReadOnlyList<ImportedTransaction>>(
            [.. all.Where(t => t.Id > afterId && (!possibleDuplicatesOnly || t.PossibleDuplicateOf is not null))]);
    }

    public Task<ImportChangeOutcome> ChooseFormatAsync(long id, ImportFormatDocument format, long userId, CancellationToken cancellationToken = default) =>
        ChangeAsync(id);

    public Task ReadingNotStartedAsync(long id, CancellationToken cancellationToken = default)
    {
        ReturnedToFormat = id;
        return Task.CompletedTask;
    }

    public Task<ImportChangeOutcome> CommitAsync(long id, IReadOnlyCollection<long> skip, long userId, CancellationToken cancellationToken = default) =>
        skip.All(static t => t == 11) ? ChangeAsync(id) : Task.FromResult(ImportChangeOutcome.UnknownTransaction);

    public Task<bool> NeedsRatesAsync(long id, CancellationToken cancellationToken = default) => Task.FromResult(id == NoRateId);

    public Task<ImportChangeOutcome> CancelAsync(long id, long userId, CancellationToken cancellationToken = default) => ChangeAsync(id);

    public Task<ImportChangeOutcome> RollBackAsync(long id, long userId, CancellationToken cancellationToken = default) => ChangeAsync(id);

    private static Task<ImportChangeOutcome> ChangeAsync(long id) => Task.FromResult(id switch
    {
        MissingId => ImportChangeOutcome.UnknownImport,
        WrongStatusId => ImportChangeOutcome.WrongStatus,
        _ => ImportChangeOutcome.Done,
    });

    private static Import Sample(long id) => new(
        id, 1, "statement.csv", ImportStatus.ReadyForReview, new DateTime(2026, 2, 1, 0, 0, 0, DateTimeKind.Utc), new ImportCounts(4, 2, 1, 1, 1));
}

internal sealed class FakeImportUploads : IImportUploads
{
    public Task<UploadForm> CreateFormAsync(long importId) => Task.FromResult(
        new UploadForm("https://imports.example.test/", new Dictionary<string, string> { ["key"] = ImportFiles.KeyFor(importId) }));
}

/// <summary>Records what was started. Import 500 can't be.</summary>
internal sealed class FakeImporterStarter : IImporterStarter
{
    public const long FailingId = 500;

    public List<long> Started { get; } = [];

    /// <summary>How often rates were asked for. Every second time fails.</summary>
    public int RefreshesAsked { get; private set; }

    public Task RefreshRatesAsync(CancellationToken cancellationToken) =>
        ++RefreshesAsked % 2 == 0 ? throw new AmazonClientException("Test failure.") : Task.CompletedTask;

    public Task StartAsync(long importId, CancellationToken cancellationToken)
    {
        if (importId == FailingId)
        {
            throw new InvalidOperationException("Test failure.");
        }

        Started.Add(importId);
        return Task.CompletedTask;
    }
}
