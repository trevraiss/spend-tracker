// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using SpendTracker.Api.Importing;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.Importing;
using SpendTracker.Data.Transactions;
using SpendTracker.Domain.Importing;
using SpendTracker.Importer;

namespace SpendTracker.E2eHost;

/// <summary>
/// The real importer on in-memory storage, so the browser suite can take a file from upload to undo. IntegrationTests
/// covers the real stores on MySQL.
/// </summary>
internal sealed class E2eImports(IAccountStore accounts)
    : IImportStore, IImportReadStore, ITransactionStore, IUploadedFiles, IImportUploads, IImporterStarter
{
    public const string BucketPath = "/e2e-bucket";

    private static readonly ImportStatus[] Unfinished =
        [ImportStatus.AwaitingUpload, ImportStatus.AwaitingFormat, ImportStatus.Reading, ImportStatus.ReadyForReview];

    private readonly Lock _lock = new();
    private readonly List<Batch> _batches = [];
    private readonly Dictionary<long, ImportFormatDocument> _formats = [];
    private readonly Dictionary<string, byte[]> _files = [];
    private long _lastTransaction;

    /// <summary>S3's part: takes the form that <see cref="CreateFormAsync"/> signed, then lets the importer know.</summary>
    public async Task ReceiveUploadAsync(HttpContext context)
    {
        var form = await context.Request.ReadFormAsync(context.RequestAborted);
        using var file = new MemoryStream();
        await form.Files.GetFile("file")!.CopyToAsync(file, context.RequestAborted);
        var key = form["key"].ToString();
        var version = Guid.NewGuid().ToString();
        lock (_lock)
        {
            _files[version] = file.ToArray();
        }

        StartImporter(new ImporterEvent(Detail: new ObjectCreated(new StoredFile(key, version))));
        context.Response.Headers.AccessControlAllowOrigin = context.Request.Headers.Origin;
        context.Response.StatusCode = StatusCodes.Status204NoContent;
    }

    public Task<UploadForm> CreateFormAsync(long importId) => Task.FromResult(new UploadForm(
        // localhost, like the site: the apps' policy turns http into https for anything else.
        $"http://localhost:4174{BucketPath}",
        new Dictionary<string, string> { ["key"] = ImportFiles.KeyFor(importId), ["Content-Type"] = "text/csv" }));

    public Task StartAsync(long importId, CancellationToken cancellationToken)
    {
        StartImporter(new ImporterEvent(importId));
        return Task.CompletedTask;
    }

    public Task RefreshRatesAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task<bool> NeedsRatesAsync(long id, CancellationToken cancellationToken = default) => Task.FromResult(false);

    public Task<byte[]?> ReadAsync(string key, string version, CancellationToken cancellationToken)
    {
        lock (_lock)
        {
            return Task.FromResult(_files.GetValueOrDefault(version));
        }
    }

    public Task DeleteAsync(string key, string version, CancellationToken cancellationToken)
    {
        lock (_lock)
        {
            _files.Remove(version);
        }

        return Task.CompletedTask;
    }

    public async Task<StartImportResult> StartAsync(long accountId, string fileName, long userId, CancellationToken cancellationToken = default)
    {
        var account = (await accounts.ListAsync(userId, isAdmin: true, cancellationToken)).SingleOrDefault(a => a.Id == accountId);
        lock (_lock)
        {
            if (account is null or { Archived: true })
            {
                return new StartImportResult(account is null ? StartImportOutcome.UnknownAccount : StartImportOutcome.ArchivedAccount);
            }

            var current = _batches.Find(b => b.Account.Id == accountId && Unfinished.Contains(b.Status));
            if (current is { Status: not ImportStatus.AwaitingUpload })
            {
                return new StartImportResult(StartImportOutcome.UnfinishedImport);
            }

            current?.Status = ImportStatus.Cancelled;
            var batch = new Batch(_batches.Count + 1, account, fileName);
            _batches.Add(batch);
            return new StartImportResult(StartImportOutcome.Started, batch.Id);
        }
    }

    public Task<IReadOnlyList<Import>> ListAsync(CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            return Task.FromResult<IReadOnlyList<Import>>([.. _batches.Select(static b => b.ToImport()).Reverse()]);
        }
    }

    public Task<ImportDetails?> FindAsync(long id, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            return Task.FromResult(Find(id) is { } b ? new ImportDetails(b.ToImport(), b.Error, b.Problems, b.Format, b.Detected) : null);
        }
    }

    public Task<IReadOnlyList<AccountImportFormat>> ListFormatsAsync(CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            return Task.FromResult<IReadOnlyList<AccountImportFormat>>([.. _formats.Select(static f => new AccountImportFormat(f.Key, f.Value))]);
        }
    }

    public Task<IReadOnlyList<ImportedTransaction>> ListTransactionsAsync(
        long id, bool possibleDuplicatesOnly, long afterId, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            var saved = _batches.SelectMany(static b => b.Transactions).ToDictionary(static t => t.Id, static t => t.Staged);
            return Task.FromResult<IReadOnlyList<ImportedTransaction>>(
            [
                .. (Find(id)?.Transactions ?? [])
                    .Where(t => t.Id > afterId && (!possibleDuplicatesOnly || t.Staged.PossibleDuplicateOf is not null))
                    .Take(ImportRepository.PageSize)
                    .Select(t => new ImportedTransaction(
                        t.Id, t.Staged.Source.Date, t.Staged.Source.Description, t.Staged.Source.Amount,
                        t.Staged.PossibleDuplicateOf is { } other && saved.TryGetValue(other, out var d)
                            ? new DuplicateCandidate(d.Source.Date, d.Source.Description, d.Source.Amount)
                            : null)),
            ]);
        }
    }

    public Task<TransactionPage> ListAsync(
        long userId, bool isAdmin, long? accountId, TransactionPosition? after, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            Transaction[] found =
            [
                .. _batches.Where(b => b.Status == ImportStatus.Committed && (accountId is null || b.Account.Id == accountId))
                    .SelectMany(static b => b.Transactions.Select(t => new Transaction(
                        t.Id, b.Account.Id, t.Staged.Source.Date, t.Staged.Source.Description, t.Staged.Source.Amount, b.Account.Details.Currency,
                        InBaseCurrency(t.Staged.Source.Amount, b.Account.Details.Currency))))
                    .Where(t => after is not { } last || t.Date < last.Date || (t.Date == last.Date && t.Id < last.Id))
                    .OrderByDescending(static t => t.Date).ThenByDescending(static t => t.Id)
                    .Take(TransactionRepository.PageSize + 1),
            ];
            return Task.FromResult(new TransactionPage(
                [.. found.Take(TransactionRepository.PageSize)], found.Length > TransactionRepository.PageSize, "AUD"));
        }
    }

    public Task<ImportChangeOutcome> ChooseFormatAsync(long id, ImportFormatDocument format, long userId, CancellationToken cancellationToken = default) =>
        Change(id, [ImportStatus.AwaitingFormat, ImportStatus.ReadyForReview], b =>
        {
            b.Status = ImportStatus.Reading;
            b.Format = format;
            b.Error = null;
            b.Counts = null;
        });

    public Task ReadingNotStartedAsync(long id, CancellationToken cancellationToken = default) =>
        Change(id, [ImportStatus.Reading], static b => b.Status = ImportStatus.AwaitingFormat);

    public Task<ImportChangeOutcome> CommitAsync(long id, IReadOnlyCollection<long> skip, long userId, CancellationToken cancellationToken = default) =>
        Change(id, [ImportStatus.ReadyForReview], b =>
        {
            var skipped = b.Transactions.RemoveAll(t => skip.Contains(t.Id));
            b.Counts = b.Counts! with
            {
                Transactions = b.Counts.Transactions - skipped,
                Duplicates = b.Counts.Duplicates + skipped,
                PossibleDuplicates = b.Counts.PossibleDuplicates - skipped,
            };
            b.Status = ImportStatus.Committed;
            b.Detected = null;
            _formats[b.Account.Id] = b.Format!;
        });

    public Task<ImportChangeOutcome> CancelAsync(long id, long userId, CancellationToken cancellationToken = default) =>
        Change(id, Unfinished, static b => b.Discard(ImportStatus.Cancelled));

    public Task<ImportChangeOutcome> RollBackAsync(long id, long userId, CancellationToken cancellationToken = default) =>
        Change(id, [ImportStatus.Committed], static b => b.Discard(ImportStatus.RolledBack));

    public Task<FileArrival> ReceiveFileAsync(long id, string fileVersion, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            if (Find(id) is not { Status: ImportStatus.AwaitingUpload } batch)
            {
                return Task.FromResult(new FileArrival(null, Unwanted: true));
            }

            batch.Status = ImportStatus.Reading;
            batch.FileVersion = fileVersion;
            batch.Format = _formats.GetValueOrDefault(batch.Account.Id);
            return Task.FromResult(new FileArrival(batch.ToRead(), Unwanted: false));
        }
    }

    public Task<ImportToRead?> FindToReadAsync(long id, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            return Task.FromResult(Find(id) is { Status: ImportStatus.Reading } batch ? batch.ToRead() : null);
        }
    }

    public Task AskForFormatAsync(long id, DetectedFormatDocument detected, string? reason, CancellationToken cancellationToken = default) =>
        Change(id, [ImportStatus.Reading], b =>
        {
            b.Status = ImportStatus.AwaitingFormat;
            b.Format = null;
            b.Detected = detected;
            b.Error = reason;
        });

    public Task SaveForReviewAsync(
        ImportToRead import, string fileSha256, DetectedFormatDocument? detected, StagedFile file, CancellationToken cancellationToken = default) =>
        Change(import.Id, [ImportStatus.Reading], b =>
        {
            var saved = _batches.Where(o => o.Account.Id == b.Account.Id && o.Id != b.Id).SelectMany(static o => o.Transactions)
                .Select(static t => new SavedTransaction(
                    t.Id, t.Staged.Source.Date, t.Staged.Source.Amount, t.Staged.NormalizedDescription, t.Staged.DedupeHash));
            var compared = file.CompareWith([.. saved]);
            b.Transactions = [.. compared.Transactions.Select(t => (++_lastTransaction, t))];
            b.Problems = [.. file.Problems.Select(static p => new ImportProblem(p.Line, p.Reason))];
            b.Counts = new ImportCounts(
                file.Transactions.Count + file.Problems.Count, compared.Transactions.Count, compared.Duplicates,
                compared.Transactions.Count(static t => t.PossibleDuplicateOf is not null), file.Problems.Count);
            b.Detected = detected;
            b.Status = ImportStatus.ReadyForReview;
        });

    public Task FailAsync(long id, string reason, CancellationToken cancellationToken = default) =>
        Change(id, [ImportStatus.Reading], b =>
        {
            b.Status = ImportStatus.Failed;
            b.Error = reason;
        });

    /// <summary>In the background, as in AWS, so the apps have to wait for it.</summary>
    private void StartImporter(ImporterEvent request) =>
        _ = Task.Run(() => new ImportHandler(this, this, static line => Console.WriteLine(string.Create(CultureInfo.InvariantCulture, $"importer: {line}")))
            .HandleAsync(request, CancellationToken.None));

    /// <summary>One made-up rate. Other currencies have none.</summary>
    private static decimal? InBaseCurrency(decimal amount, string currency) => currency switch
    {
        "AUD" => amount,
        "EUR" => amount * 1.6m,
        _ => null,
    };

    private Batch? Find(long id) => _batches.Find(b => b.Id == id);

    private Task<ImportChangeOutcome> Change(long id, ImportStatus[] from, Action<Batch> change)
    {
        lock (_lock)
        {
            if (Find(id) is not { } batch)
            {
                return Task.FromResult(ImportChangeOutcome.UnknownImport);
            }

            if (!from.Contains(batch.Status))
            {
                return Task.FromResult(ImportChangeOutcome.WrongStatus);
            }

            change(batch);
            return Task.FromResult(ImportChangeOutcome.Done);
        }
    }

    private sealed class Batch(long id, Account account, string fileName)
    {
        private readonly DateTime _createdAt = DateTime.UtcNow;

        public long Id => id;

        public Account Account => account;

        public ImportStatus Status { get; set; }

        public string FileVersion { get; set; } = "";

        public ImportFormatDocument? Format { get; set; }

        public DetectedFormatDocument? Detected { get; set; }

        public string? Error { get; set; }

        public ImportCounts? Counts { get; set; }

        public IReadOnlyList<ImportProblem> Problems { get; set; } = [];

        public List<(long Id, StagedTransaction Staged)> Transactions { get; set; } = [];

        public Import ToImport() => new(id, account.Id, fileName, Status, _createdAt, Counts);

        public ImportToRead ToRead() => new(id, account.Id, account.Details.Currency, FileVersion, Format);

        public void Discard(ImportStatus status)
        {
            Status = status;
            Transactions = [];
            Detected = null;
        }
    }
}
