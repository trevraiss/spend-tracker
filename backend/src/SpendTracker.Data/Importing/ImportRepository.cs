// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.Audit;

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

public interface IImportStore
{
    /// <summary>
    /// Records a new import that waits for its file. An account has one unfinished import at a time, but one whose file
    /// hasn't arrived is cancelled and replaced, so a failed upload can simply be tried again.
    /// </summary>
    Task<StartImportResult> StartAsync(long accountId, string fileName, long userId, CancellationToken cancellationToken = default);
}

public sealed class ImportRepository(ISqlDatabase database) : IImportStore
{
    private const string EntityType = "import";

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
}
