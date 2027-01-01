// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json;
using SpendTracker.Data.Audit;
using SpendTracker.Data.ExchangeRates;

namespace SpendTracker.Data.Importing;

public enum StartImportOutcome
{
    Started,
    UnknownAccount,
    ArchivedAccount,

    /// <summary>The account has an import that still needs a decision.</summary>
    UnfinishedImport,
}

/// <param name="Outcome">Whether the import started, or why not.</param>
/// <param name="ImportId">The new import, or 0 if it didn't start.</param>
public sealed record StartImportResult(StartImportOutcome Outcome, long ImportId = 0);

public enum ImportChangeOutcome
{
    Done,
    UnknownImport,

    /// <summary>The import isn't at a stage where this makes sense.</summary>
    WrongStatus,

    /// <summary>The importer is saving this import's transactions right now.</summary>
    Busy,

    /// <summary>A transaction to leave out isn't one of this import's possible duplicates.</summary>
    UnknownTransaction,
}

/// <summary>What admins do with imports. The importer uses <see cref="IImportReadStore"/>.</summary>
public interface IImportStore
{
    /// <summary>
    /// Records a new import that waits for its file. An account has one unfinished import at a time, but one whose file
    /// hasn't arrived is cancelled and replaced, so a failed upload can simply be tried again.
    /// </summary>
    Task<StartImportResult> StartAsync(long accountId, string fileName, long userId, CancellationToken cancellationToken = default);

    /// <summary>The latest imports, newest first.</summary>
    Task<IReadOnlyList<Import>> ListAsync(CancellationToken cancellationToken = default);

    /// <returns>The import, or null if it doesn't exist.</returns>
    Task<ImportDetails?> FindAsync(long id, CancellationToken cancellationToken = default);

    /// <summary>Every format an account remembers, in account name order, so one can be used for another account (FR-3.3).</summary>
    Task<IReadOnlyList<AccountImportFormat>> ListFormatsAsync(CancellationToken cancellationToken = default);

    /// <summary>One page of an import's transactions, in file order. Ask for the next with the last ID of this one.</summary>
    Task<IReadOnlyList<ImportedTransaction>> ListTransactionsAsync(
        long id, bool possibleDuplicatesOnly, long afterId, CancellationToken cancellationToken = default);

    /// <summary>Sets how to read the file. The caller then starts the importer.</summary>
    Task<ImportChangeOutcome> ChooseFormatAsync(long id, ImportFormatDocument format, long userId, CancellationToken cancellationToken = default);

    /// <summary>Goes back to choosing a format, when the importer couldn't be started.</summary>
    Task ReadingNotStartedAsync(long id, CancellationToken cancellationToken = default);

    /// <summary>Makes the import's transactions final, and remembers its format for the account.</summary>
    /// <param name="id">The import.</param>
    /// <param name="skip">Possible duplicates to leave out.</param>
    /// <param name="userId">Who is doing this.</param>
    /// <param name="cancellationToken">Cancels the request.</param>
    Task<ImportChangeOutcome> CommitAsync(long id, IReadOnlyCollection<long> skip, long userId, CancellationToken cancellationToken = default);

    /// <summary>Whether any of the import's transactions has no amount in the base currency yet, for want of an exchange rate.</summary>
    Task<bool> NeedsRatesAsync(long id, CancellationToken cancellationToken = default);

    /// <summary>Gives up on an import that isn't finished, and deletes its transactions.</summary>
    Task<ImportChangeOutcome> CancelAsync(long id, long userId, CancellationToken cancellationToken = default);

    /// <summary>Undoes a committed import by deleting its transactions (FR-3.7).</summary>
    Task<ImportChangeOutcome> RollBackAsync(long id, long userId, CancellationToken cancellationToken = default);
}

public sealed class ImportRepository(ISqlDatabase database, BaseCurrency baseCurrency) : IImportStore
{
    /// <summary>Keeps a page of long descriptions within the Data API's 1 MB limit.</summary>
    public const int PageSize = 200;

    private const string EntityType = "import";
    private const int ImportsToList = 100;

    private static readonly Sql Columns = Sql.Of(
        $"id, account_id, original_filename, status, created_at, rows_total, rows_staged, rows_duplicate, rows_possible_duplicate, rows_invalid");

    public Task<StartImportResult> StartAsync(long accountId, string fileName, long userId, CancellationToken cancellationToken = default) =>
        database.InTransactionAsync(
            async (transaction, token) =>
            {
                // The lock makes two imports started at once for this account take turns.
                var account = await transaction.QueryAsync(
                    Sql.Of($"SELECT archived_at IS NOT NULL AS archived FROM accounts WHERE id = {accountId} FOR UPDATE"), token).ConfigureAwait(false);
                if (account.Count == 0)
                {
                    return new StartImportResult(StartImportOutcome.UnknownAccount);
                }

                if (account[0].GetBoolean("archived"))
                {
                    return new StartImportResult(StartImportOutcome.ArchivedAccount);
                }

                var unfinished = await transaction.QueryAsync(
                    Sql.Of($"""
                        SELECT id, status FROM import_batches
                        WHERE account_id = {accountId} AND status IN ('awaiting_upload', 'awaiting_format', 'reading', 'ready_for_review')
                        FOR UPDATE
                        """),
                    token).ConfigureAwait(false);
                if (unfinished.Any(static b => b.GetString("status") != "awaiting_upload"))
                {
                    return new StartImportResult(StartImportOutcome.UnfinishedImport);
                }

                foreach (var abandoned in unfinished.Select(static b => b.GetInt64("id")))
                {
                    await transaction.ExecuteAsync(
                        Sql.Of($"UPDATE import_batches SET status = 'cancelled' WHERE id = {abandoned}"), token).ConfigureAwait(false);
                    await AuditLog.WriteAsync(transaction, userId, "import.cancel", EntityType, abandoned, null, token).ConfigureAwait(false);
                }

                await transaction.ExecuteAsync(
                    Sql.Of($"INSERT INTO import_batches (account_id, original_filename, created_by) VALUES ({accountId}, {fileName}, {userId})"),
                    token).ConfigureAwait(false);
                var id = (await transaction.QueryAsync(Sql.Of($"SELECT LAST_INSERT_ID() AS id"), token).ConfigureAwait(false))[0].GetInt64("id");
                await AuditLog.WriteAsync(transaction, userId, "import.start", EntityType, id, null, token).ConfigureAwait(false);
                return new StartImportResult(StartImportOutcome.Started, id);
            },
            cancellationToken);

    public async Task<IReadOnlyList<Import>> ListAsync(CancellationToken cancellationToken = default)
    {
        var rows = await database.QueryAsync(
            Sql.Of($"SELECT {Columns} FROM import_batches ORDER BY id DESC LIMIT {ImportsToList}"), cancellationToken).ConfigureAwait(false);
        return [.. rows.Select(Map)];
    }

    public async Task<ImportDetails?> FindAsync(long id, CancellationToken cancellationToken = default)
    {
        var rows = await database.QueryAsync(
            Sql.Of($"SELECT {Columns}, error_report, format, detected FROM import_batches WHERE id = {id}"), cancellationToken).ConfigureAwait(false);
        if (rows is not [var row])
        {
            return null;
        }

        var report = row.GetStringOrNull("error_report") is { } json ? JsonSerializer.Deserialize(json, ImportJsonContext.Default.ImportReport) : null;
        return new ImportDetails(
            Map(row),
            report?.Error,
            report?.Problems ?? [],
            row.GetStringOrNull("format") is { } format ? JsonSerializer.Deserialize(format, ImportJsonContext.Default.ImportFormatDocument) : null,
            row.GetStringOrNull("detected") is { } detected ? JsonSerializer.Deserialize(detected, ImportJsonContext.Default.DetectedFormatDocument) : null);
    }

    public async Task<IReadOnlyList<AccountImportFormat>> ListFormatsAsync(CancellationToken cancellationToken = default)
    {
        var rows = await database.QueryAsync(
            Sql.Of($"SELECT id, import_format FROM accounts WHERE import_format IS NOT NULL ORDER BY name"), cancellationToken).ConfigureAwait(false);
        return
        [
            .. rows.Select(static r => new AccountImportFormat(
                r.GetInt64("id"), JsonSerializer.Deserialize(r.GetString("import_format"), ImportJsonContext.Default.ImportFormatDocument)!)),
        ];
    }

    public async Task<IReadOnlyList<ImportedTransaction>> ListTransactionsAsync(
        long id, bool possibleDuplicatesOnly, long afterId, CancellationToken cancellationToken = default)
    {
        var filter = possibleDuplicatesOnly ? Sql.Of($"AND t.dup_of_transaction_id IS NOT NULL") : Sql.Of($"");
        var rows = await database.QueryAsync(
            Sql.Of($"""
                SELECT t.id, t.posted_date, LEFT(t.description_raw, 500) AS description, t.amount,
                       d.posted_date AS duplicate_date, LEFT(d.description_raw, 500) AS duplicate_description, d.amount AS duplicate_amount
                FROM transactions t LEFT JOIN transactions d ON d.id = t.dup_of_transaction_id
                WHERE t.import_batch_id = {id} AND t.id > {afterId} {filter}
                ORDER BY t.id LIMIT {PageSize}
                """),
            cancellationToken).ConfigureAwait(false);
        return
        [
            .. rows.Select(static r => new ImportedTransaction(
                r.GetInt64("id"),
                r.GetDate("posted_date"),
                r.GetString("description"),
                r.GetDecimal("amount"),
                r.IsNull("duplicate_date")
                    ? null
                    : new DuplicateCandidate(r.GetDate("duplicate_date"), r.GetString("duplicate_description"), r.GetDecimal("duplicate_amount")))),
        ];
    }

    public Task<ImportChangeOutcome> ChooseFormatAsync(
        long id, ImportFormatDocument format, long userId, CancellationToken cancellationToken = default)
    {
        var json = JsonSerializer.Serialize(format, ImportJsonContext.Default.ImportFormatDocument);
        return ChangeAsync(
            id,
            [ImportStatus.AwaitingFormat, ImportStatus.ReadyForReview],
            "import.format",
            userId,
            async (transaction, _, token) =>
            {
                await transaction.ExecuteAsync(
                    Sql.Of($"UPDATE import_batches SET status = 'reading', format = {json}, error_report = NULL, rows_total = NULL WHERE id = {id}"), token).ConfigureAwait(false);
                return ImportChangeOutcome.Done;
            },
            cancellationToken);
    }

    public Task ReadingNotStartedAsync(long id, CancellationToken cancellationToken = default) =>
        database.ExecuteAsync(
            Sql.Of($"UPDATE import_batches SET status = 'awaiting_format' WHERE id = {id} AND status = 'reading'"), cancellationToken);

    public Task<ImportChangeOutcome> CommitAsync(
        long id, IReadOnlyCollection<long> skip, long userId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(skip);
        var chosen = skip.ToHashSet();
        return ChangeAsync(
            id,
            [ImportStatus.ReadyForReview],
            "import.commit",
            userId,
            async (transaction, accountId, token) =>
            {
                if (chosen.Count > 0)
                {
                    var json = JsonSerializer.Serialize(chosen, ImportJsonContext.Default.IReadOnlyCollectionInt64);
                    var deleted = await transaction.ExecuteAsync(
                        Sql.Of($"""
                            DELETE FROM transactions
                            WHERE import_batch_id = {id} AND dup_of_transaction_id IS NOT NULL
                              AND id IN (SELECT chosen.id FROM JSON_TABLE({json}, '$[*]' COLUMNS (id BIGINT UNSIGNED PATH '$')) AS chosen)
                            """),
                        token).ConfigureAwait(false);
                    if (deleted != chosen.Count)
                    {
                        return ImportChangeOutcome.UnknownTransaction;
                    }
                }

                await transaction.ExecuteAsync(
                    Sql.Of($"UPDATE transactions SET state = 'committed' WHERE import_batch_id = {id}"), token).ConfigureAwait(false);
                await ExchangeRateRepository.ConvertAsync(transaction, baseCurrency, Sql.Of($"t.import_batch_id = {id}"), token).ConfigureAwait(false);
                await transaction.ExecuteAsync(
                    Sql.Of($"""
                        UPDATE import_batches
                        SET status = 'committed', committed_at = CURRENT_TIMESTAMP(3), detected = NULL,
                            rows_staged = rows_staged - {chosen.Count}, rows_duplicate = rows_duplicate + {chosen.Count},
                            rows_possible_duplicate = rows_possible_duplicate - {chosen.Count}
                        WHERE id = {id}
                        """),
                    token).ConfigureAwait(false);
                // Only now has an admin seen that this format reads the account's files correctly.
                await transaction.ExecuteAsync(
                    Sql.Of($"""
                        UPDATE accounts JOIN import_batches ON import_batches.account_id = accounts.id
                        SET accounts.import_format = import_batches.format
                        WHERE accounts.id = {accountId} AND import_batches.id = {id}
                        """),
                    token).ConfigureAwait(false);
                return ImportChangeOutcome.Done;
            },
            cancellationToken);
    }

    public async Task<bool> NeedsRatesAsync(long id, CancellationToken cancellationToken = default) =>
        (await database.QueryAsync(
            Sql.Of($"SELECT id FROM transactions WHERE import_batch_id = {id} AND amount_base IS NULL LIMIT 1"), cancellationToken).ConfigureAwait(false)).Count > 0;

    public Task<ImportChangeOutcome> CancelAsync(long id, long userId, CancellationToken cancellationToken = default) =>
        DiscardAsync(
            id,
            [ImportStatus.AwaitingUpload, ImportStatus.AwaitingFormat, ImportStatus.Reading, ImportStatus.ReadyForReview],
            "import.cancel",
            Sql.Of($"status = 'cancelled'"),
            userId,
            cancellationToken);

    public Task<ImportChangeOutcome> RollBackAsync(long id, long userId, CancellationToken cancellationToken = default) =>
        DiscardAsync(
            id,
            [ImportStatus.Committed],
            "import.rollback",
            Sql.Of($"status = 'rolled_back', rolled_back_at = CURRENT_TIMESTAMP(3)"),
            userId,
            cancellationToken);

    private Task<ImportChangeOutcome> DiscardAsync(
        long id, ImportStatus[] from, string action, Sql change, long userId, CancellationToken cancellationToken) =>
        ChangeAsync(
            id,
            from,
            action,
            userId,
            async (transaction, _, token) =>
            {
                await transaction.ExecuteAsync(Sql.Of($"DELETE FROM transactions WHERE import_batch_id = {id}"), token).ConfigureAwait(false);
                await transaction.ExecuteAsync(
                    Sql.Of($"UPDATE import_batches SET {change}, detected = NULL WHERE id = {id}"), token).ConfigureAwait(false);
                return ImportChangeOutcome.Done;
            },
            cancellationToken);

    /// <summary>Makes one audited change to an import that has one of these statuses. Nothing is saved unless the result is Done.</summary>
    private async Task<ImportChangeOutcome> ChangeAsync(
        long id,
        ImportStatus[] from,
        string action,
        long userId,
        Func<ISqlExecutor, long, CancellationToken, Task<ImportChangeOutcome>> change,
        CancellationToken cancellationToken)
    {
        try
        {
            return await database.InTransactionAsync(
                async (transaction, token) =>
                {
                    // Waiting for the importer could take longer than a request may last, so don't.
                    var locked = await transaction.QueryAsync(
                        Sql.Of($"SELECT account_id, status FROM import_batches WHERE id = {id} FOR UPDATE SKIP LOCKED"), token).ConfigureAwait(false);
                    if (locked is not [var import])
                    {
                        var exists = await transaction.QueryAsync(Sql.Of($"SELECT id FROM import_batches WHERE id = {id}"), token).ConfigureAwait(false);
                        return exists.Count == 0 ? ImportChangeOutcome.UnknownImport : ImportChangeOutcome.Busy;
                    }

                    if (!from.Contains(ImportStatusColumn.FromColumn(import.GetString("status"))))
                    {
                        return ImportChangeOutcome.WrongStatus;
                    }

                    var outcome = await change(transaction, import.GetInt64("account_id"), token).ConfigureAwait(false);
                    if (outcome != ImportChangeOutcome.Done)
                    {
                        throw new ChangeRefusedException(outcome);
                    }

                    await AuditLog.WriteAsync(transaction, userId, action, EntityType, id, null, token).ConfigureAwait(false);
                    return outcome;
                },
                cancellationToken).ConfigureAwait(false);
        }
        catch (ChangeRefusedException refused)
        {
            return refused.Outcome;
        }
    }

    private static Import Map(SqlRow row) => new(
        row.GetInt64("id"),
        row.GetInt64("account_id"),
        row.GetString("original_filename"),
        ImportStatusColumn.FromColumn(row.GetString("status")),
        row.GetDateTimeUtc("created_at"),
        row.IsNull("rows_total")
            ? null
            : new ImportCounts(
                row.GetInt64("rows_total"), row.GetInt64("rows_staged"), row.GetInt64("rows_duplicate"),
                row.GetInt64("rows_possible_duplicate"), row.GetInt64("rows_invalid")));

    /// <summary>Rolls a change back after part of it ran.</summary>
#pragma warning disable CA1032, CA1064 // Never leaves this class, and always carries the outcome.
    private sealed class ChangeRefusedException(ImportChangeOutcome outcome) : Exception
#pragma warning restore CA1032, CA1064
    {
        public ImportChangeOutcome Outcome { get; } = outcome;
    }
}
