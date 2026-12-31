// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Text;
using System.Text.Json;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Data.Importing;

/// <summary>A file the importer has to read.</summary>
/// <param name="Id">The import.</param>
/// <param name="AccountId">Its account.</param>
/// <param name="Currency">The account's currency.</param>
/// <param name="FileVersion">The S3 version to read.</param>
/// <param name="Format">Chosen by an admin or remembered for the account. Null if there's neither.</param>
public sealed record ImportToRead(long Id, long AccountId, string Currency, string FileVersion, ImportFormatDocument? Format);

/// <param name="Import">The import to read now, if any.</param>
/// <param name="Unwanted">No import is waiting for this file, so it should be deleted.</param>
public sealed record FileArrival(ImportToRead? Import, bool Unwanted);

/// <summary>
/// What the importer saves. AWS can deliver an event twice or retry a failed one, so each step does nothing unless the
/// import is still being read.
/// </summary>
public interface IImportReadStore
{
    /// <summary>Accepts the first file that arrives for an import, and refuses any other.</summary>
    Task<FileArrival> ReceiveFileAsync(long id, string fileVersion, CancellationToken cancellationToken = default);

    /// <returns>The import, or null if it isn't being read.</returns>
    Task<ImportToRead?> FindToReadAsync(long id, CancellationToken cancellationToken = default);

    /// <summary>Asks the admin how to read the file.</summary>
    /// <param name="id">The import.</param>
    /// <param name="detected">What the file looks like.</param>
    /// <param name="reason">Why the format they chose didn't work, if they chose one.</param>
    /// <param name="cancellationToken">Cancels the work.</param>
    Task AskForFormatAsync(long id, DetectedFormatDocument detected, string? reason, CancellationToken cancellationToken = default);

    /// <summary>Saves the file's transactions for review, without those the account already has.</summary>
    Task SaveForReviewAsync(
        ImportToRead import, string fileSha256, DetectedFormatDocument? detected, StagedFile file, CancellationToken cancellationToken = default);

    /// <summary>Ends an import whose file can't be used at all.</summary>
    Task FailAsync(long id, string reason, CancellationToken cancellationToken = default);
}

public sealed class ImportReadRepository(ISqlDatabase database) : IImportReadStore
{
    // The Data API takes requests of up to 4 MB and returns up to 1 MB.
    private const int MaximumRowsPerInsert = 500;
    private const int MaximumCharactersPerInsert = 500_000;
    private const int SavedRowsPerQuery = 400;

    private const int MaximumReferenceLength = 255;

    public Task<FileArrival> ReceiveFileAsync(long id, string fileVersion, CancellationToken cancellationToken = default) =>
        database.InTransactionAsync(
            async (transaction, token) =>
            {
                // Locking the account too means its currency can't change between this and the new status.
                var rows = await transaction.QueryAsync(
                    Sql.Of($"SELECT b.status, b.file_version FROM import_batches b JOIN accounts a ON a.id = b.account_id WHERE b.id = {id} FOR UPDATE"),
                    token).ConfigureAwait(false);
                if (rows is not [var batch])
                {
                    return new FileArrival(null, Unwanted: true);
                }

                if (batch.GetStringOrNull("file_version") == fileVersion)
                {
                    // Seen before. If it's still being read, the first attempt may have failed part-way.
                    return new FileArrival(await FindToReadAsync(transaction, id, token).ConfigureAwait(false), Unwanted: false);
                }

                if (batch.GetString("status") != "awaiting_upload")
                {
                    return new FileArrival(null, Unwanted: true);
                }

                await transaction.ExecuteAsync(
                    Sql.Of($"""
                        UPDATE import_batches b JOIN accounts a ON a.id = b.account_id
                        SET b.status = 'reading', b.file_version = {fileVersion}, b.format = a.import_format
                        WHERE b.id = {id}
                        """),
                    token).ConfigureAwait(false);
                return new FileArrival(await FindToReadAsync(transaction, id, token).ConfigureAwait(false), Unwanted: false);
            },
            cancellationToken);

    public Task<ImportToRead?> FindToReadAsync(long id, CancellationToken cancellationToken = default) =>
        FindToReadAsync(database, id, cancellationToken);

    public Task AskForFormatAsync(long id, DetectedFormatDocument detected, string? reason, CancellationToken cancellationToken = default) =>
        database.ExecuteAsync(
            Sql.Of($"""
                UPDATE import_batches
                SET status = 'awaiting_format', format = NULL, error_report = {Report(reason, [])},
                    detected = {JsonSerializer.Serialize(detected, ImportJsonContext.Default.DetectedFormatDocument)}
                WHERE id = {id} AND status = 'reading'
                """),
            cancellationToken);

    public Task FailAsync(long id, string reason, CancellationToken cancellationToken = default) =>
        database.ExecuteAsync(
            Sql.Of($"""
                UPDATE import_batches SET status = 'failed', detected = NULL, error_report = {Report(reason, [])}
                WHERE id = {id} AND status = 'reading'
                """),
            cancellationToken);

    public Task SaveForReviewAsync(
        ImportToRead import, string fileSha256, DetectedFormatDocument? detected, StagedFile file, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(import);
        ArgumentNullException.ThrowIfNull(file);
        return database.InTransactionAsync(
            async (transaction, token) =>
            {
                // Holding this lock until the end makes a second delivery wait, and then find nothing left to do.
                var rows = await transaction.QueryAsync(
                    Sql.Of($"SELECT status FROM import_batches WHERE id = {import.Id} FOR UPDATE"), token).ConfigureAwait(false);
                if (rows is not [var batch] || batch.GetString("status") != "reading")
                {
                    return false;
                }

                // From reading the file with another format.
                await transaction.ExecuteAsync(Sql.Of($"DELETE FROM transactions WHERE import_batch_id = {import.Id}"), token).ConfigureAwait(false);

                var compared = file.DatesToCompare is var (from, to)
                    ? file.CompareWith(await SavedTransactionsAsync(transaction, import.AccountId, from, to, token).ConfigureAwait(false))
                    : file;
                foreach (var chunk in Chunks(compared.Transactions))
                {
                    await InsertAsync(transaction, import, chunk, token).ConfigureAwait(false);
                }

                var problems = file.Problems.Take(ImportReport.MaximumProblems).Select(static p => new ImportProblem(p.Line, p.Reason)).ToList();
                var detectedJson = detected is null ? null : JsonSerializer.Serialize(detected, ImportJsonContext.Default.DetectedFormatDocument);
                await transaction.ExecuteAsync(
                    Sql.Of($"""
                        UPDATE import_batches
                        SET status = 'ready_for_review', file_sha256 = {fileSha256}, detected = {detectedJson}, error_report = {Report(null, problems)},
                            rows_total = {file.Transactions.Count + file.Problems.Count}, rows_staged = {compared.Transactions.Count},
                            rows_duplicate = {compared.Duplicates}, rows_invalid = {file.Problems.Count},
                            rows_possible_duplicate = {compared.Transactions.Count(static t => t.PossibleDuplicateOf is not null)}
                        WHERE id = {import.Id}
                        """),
                    token).ConfigureAwait(false);
                return true;
            },
            cancellationToken);
    }

    private static async Task<ImportToRead?> FindToReadAsync(ISqlExecutor executor, long id, CancellationToken cancellationToken)
    {
        var rows = await executor.QueryAsync(
            Sql.Of($"""
                SELECT b.account_id, a.currency, b.file_version, b.format
                FROM import_batches b JOIN accounts a ON a.id = b.account_id
                WHERE b.id = {id} AND b.status = 'reading'
                """),
            cancellationToken).ConfigureAwait(false);
        return rows is [var row]
            ? new ImportToRead(
                id,
                row.GetInt64("account_id"),
                row.GetString("currency"),
                row.GetString("file_version"),
                row.GetStringOrNull("format") is { } json ? JsonSerializer.Deserialize(json, ImportJsonContext.Default.ImportFormatDocument) : null)
            : null;
    }

    private static async Task<List<SavedTransaction>> SavedTransactionsAsync(
        ISqlExecutor transaction, long accountId, DateOnly from, DateOnly to, CancellationToken cancellationToken)
    {
        var saved = new List<SavedTransaction>();
        IReadOnlyList<SqlRow> page;
        do
        {
            page = await transaction.QueryAsync(
                Sql.Of($"""
                    SELECT id, posted_date, amount, description_norm, dedupe_hash FROM transactions
                    WHERE account_id = {accountId} AND posted_date BETWEEN {from} AND {to} AND id > {(saved.Count == 0 ? 0 : saved[^1].Id)}
                    ORDER BY id LIMIT {SavedRowsPerQuery}
                    """),
                cancellationToken).ConfigureAwait(false);
            saved.AddRange(page.Select(static r => new SavedTransaction(
                r.GetInt64("id"), r.GetDate("posted_date"), r.GetDecimal("amount"), r.GetString("description_norm"), r.GetString("dedupe_hash"))));
        }
        while (page.Count == SavedRowsPerQuery);
        return saved;
    }

    /// <summary>JSON arrays of rows, each small enough for one request.</summary>
    private static IEnumerable<string> Chunks(IReadOnlyList<StagedTransaction> transactions)
    {
        var chunk = new StringBuilder();
        var rows = 0;
        foreach (var transaction in transactions)
        {
            var row = JsonSerializer.Serialize(ToRow(transaction), ImportJsonContext.Default.TransactionRow);
            if (rows == MaximumRowsPerInsert || (rows > 0 && chunk.Length + row.Length > MaximumCharactersPerInsert))
            {
                yield return chunk.Append(']').ToString();
                chunk.Clear();
                rows = 0;
            }

            chunk.Append(rows == 0 ? '[' : ',').Append(row);
            rows++;
        }

        if (rows > 0)
        {
            yield return chunk.Append(']').ToString();
        }
    }

    private static TransactionRow ToRow(StagedTransaction transaction)
    {
        var source = transaction.Source;
        return new TransactionRow(
            source.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            source.Description,
            transaction.NormalizedDescription,
            source.Amount.ToString(CultureInfo.InvariantCulture),
            source.Balance?.ToString(CultureInfo.InvariantCulture),
            source.Reference is { } reference ? Descriptions.Shorten(reference, MaximumReferenceLength) : null,
            transaction.DedupeHash,
            transaction.PossibleDuplicateOf);
    }

    /// <summary>One parameter for all the rows. ERROR ON ERROR, because MySQL would otherwise store NULL for a value it can't convert.</summary>
    private static Task<long> InsertAsync(ISqlExecutor transaction, ImportToRead import, string rows, CancellationToken cancellationToken) =>
        transaction.ExecuteAsync(
            Sql.Of($"""
                INSERT INTO transactions (account_id, import_batch_id, posted_date, description_raw, description_norm, amount, currency,
                                          balance, bank_reference, dedupe_hash, dup_of_transaction_id)
                SELECT {import.AccountId}, {import.Id}, r.posted_date, r.raw, r.norm, r.amount, {import.Currency},
                       r.balance, r.reference, r.hash, r.duplicate_of
                FROM JSON_TABLE({rows}, '$[*]' COLUMNS (
                       position FOR ORDINALITY,
                       posted_date DATE PATH '$.date' ERROR ON ERROR,
                       raw TEXT PATH '$.raw' ERROR ON ERROR,
                       norm VARCHAR(500) PATH '$.norm' ERROR ON ERROR,
                       amount DECIMAL(19,4) PATH '$.amount' ERROR ON ERROR,
                       balance DECIMAL(19,4) PATH '$.balance' ERROR ON ERROR,
                       reference VARCHAR(255) PATH '$.reference' ERROR ON ERROR,
                       hash CHAR(64) PATH '$.hash' ERROR ON ERROR,
                       duplicate_of BIGINT UNSIGNED PATH '$.duplicateOf' ERROR ON ERROR)) AS r
                ORDER BY r.position
                """),
            cancellationToken);

    private static string? Report(string? error, List<ImportProblem> problems) =>
        error is null && problems.Count == 0
            ? null
            : JsonSerializer.Serialize(new ImportReport(error, problems), ImportJsonContext.Default.ImportReport);
}
