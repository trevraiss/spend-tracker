// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.Audit;

namespace SpendTracker.Data.Accounts;

public sealed class AccountRepository(ISqlDatabase database) : IAccountStore
{
    private const string EntityType = "account";

    private static readonly Sql Columns = Sql.Of(
        $"id, name, institution, type, currency, opening_balance, opening_balance_date, archived_at IS NOT NULL AS archived");

    /// <summary>
    /// Every query that reads accounts, or data belonging to one, for a user goes through this condition (solution design §4).
    /// All accounts are shared in v1, so it matches everything until private accounts exist.
    /// </summary>
    internal static Sql VisibleTo(long userId, bool isAdmin) => isAdmin
        ? Sql.Of($"TRUE")
        : Sql.Of($"(accounts.visibility = 'shared' OR accounts.owner_user_id = {userId})");

    public async Task<IReadOnlyList<Account>> ListAsync(long userId, bool isAdmin, CancellationToken cancellationToken = default)
    {
        var rows = await database.QueryAsync(
            Sql.Of($"SELECT {Columns} FROM accounts WHERE {VisibleTo(userId, isAdmin)} ORDER BY name"), cancellationToken).ConfigureAwait(false);
        return [.. rows.Select(Map)];
    }

    public Task<Account> CreateAsync(AccountDetails details, long userId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(details);
        return database.InTransactionAsync(
            async (transaction, token) =>
            {
                await transaction.ExecuteAsync(
                    Sql.Of($"""
                        INSERT INTO accounts (name, institution, type, currency, opening_balance, opening_balance_date)
                        VALUES ({details.Name}, {details.Institution}, {ToColumn(details.Type)}, {details.Currency},
                                {details.OpeningBalance?.Amount}, {details.OpeningBalance?.Date})
                        """),
                    token).ConfigureAwait(false);
                var id = (await transaction.QueryAsync(Sql.Of($"SELECT LAST_INSERT_ID() AS id"), token).ConfigureAwait(false))[0].GetInt64("id");
                await AuditLog.WriteAsync(transaction, userId, "account.create", EntityType, id, null, token).ConfigureAwait(false);
                return new Account(id, details, Archived: false);
            },
            cancellationToken);
    }

    public Task<Account?> UpdateAsync(long id, AccountDetails details, long userId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(details);
        return database.InTransactionAsync(
            async (transaction, token) =>
            {
                var current = await FindForUpdateAsync(transaction, id, token).ConfigureAwait(false);
                if (current is null || current.Details == details)
                {
                    return current;
                }

                if (details.Currency != current.Details.Currency && await HasImportedDataAsync(transaction, id, token).ConfigureAwait(false))
                {
                    throw new AccountCurrencyLockedException();
                }

                await transaction.ExecuteAsync(
                    Sql.Of($"""
                        UPDATE accounts
                        SET name = {details.Name}, institution = {details.Institution}, type = {ToColumn(details.Type)},
                            currency = {details.Currency}, opening_balance = {details.OpeningBalance?.Amount},
                            opening_balance_date = {details.OpeningBalance?.Date}
                        WHERE id = {id}
                        """),
                    token).ConfigureAwait(false);
                await AuditLog.WriteAsync(
                    transaction, userId, "account.update", EntityType, id, ChangedFields(current.Details, details), token).ConfigureAwait(false);
                return current with { Details = details };
            },
            cancellationToken);
    }

    public Task<Account?> SetArchivedAsync(long id, bool archived, long userId, CancellationToken cancellationToken = default) =>
        database.InTransactionAsync(
            async (transaction, token) =>
            {
                var current = await FindForUpdateAsync(transaction, id, token).ConfigureAwait(false);
                if (current is null || current.Archived == archived)
                {
                    return current;
                }

                await transaction.ExecuteAsync(
                    archived
                        ? Sql.Of($"UPDATE accounts SET archived_at = CURRENT_TIMESTAMP(3) WHERE id = {id}")
                        : Sql.Of($"UPDATE accounts SET archived_at = NULL WHERE id = {id}"),
                    token).ConfigureAwait(false);
                await AuditLog.WriteAsync(
                    transaction, userId, archived ? "account.archive" : "account.restore", EntityType, id, null, token).ConfigureAwait(false);
                return current with { Archived = archived };
            },
            cancellationToken);

    private static async Task<Account?> FindForUpdateAsync(ISqlExecutor transaction, long id, CancellationToken cancellationToken)
    {
        var rows = await transaction.QueryAsync(
            Sql.Of($"SELECT {Columns} FROM accounts WHERE id = {id} FOR UPDATE"), cancellationToken).ConfigureAwait(false);
        return rows.Count == 0 ? null : Map(rows[0]);
    }

    /// <summary>Whether the account has transactions, or an import that has read the account's currency.</summary>
    private static async Task<bool> HasImportedDataAsync(ISqlExecutor transaction, long id, CancellationToken cancellationToken)
    {
        var rows = await transaction.QueryAsync(
            Sql.Of($"""
                SELECT EXISTS (SELECT 1 FROM transactions WHERE account_id = {id})
                    OR EXISTS (SELECT 1 FROM import_batches
                               WHERE account_id = {id} AND status IN ('awaiting_format', 'reading', 'ready_for_review')) AS found
                """),
            cancellationToken).ConfigureAwait(false);
        return rows[0].GetBoolean("found");
    }

    private static List<string> ChangedFields(AccountDetails before, AccountDetails after)
    {
        var changed = new List<string>();
        AddIf(before.Name != after.Name, "name");
        AddIf(before.Institution != after.Institution, "institution");
        AddIf(before.Type != after.Type, "type");
        AddIf(before.Currency != after.Currency, "currency");
        AddIf(before.OpeningBalance != after.OpeningBalance, "openingBalance");
        return changed;

        void AddIf(bool condition, string field)
        {
            if (condition)
            {
                changed.Add(field);
            }
        }
    }

    private static Account Map(SqlRow row) => new(
        row.GetInt64("id"),
        new AccountDetails(
            row.GetString("name"),
            row.GetStringOrNull("institution"),
            FromColumn(row.GetString("type")),
            row.GetString("currency"),
            row.IsNull("opening_balance") ? null : new OpeningBalance(row.GetDecimal("opening_balance"), row.GetDate("opening_balance_date"))),
        row.GetBoolean("archived"));

    private static string ToColumn(AccountType type) => type switch
    {
        AccountType.Transaction => "transaction",
        AccountType.Savings => "savings",
        AccountType.Credit => "credit",
        AccountType.Other => "other",
        _ => throw new ArgumentOutOfRangeException(nameof(type)),
    };

    // An unknown value fails loudly rather than defaulting to a type.
    private static AccountType FromColumn(string type) => type switch
    {
        "transaction" => AccountType.Transaction,
        "savings" => AccountType.Savings,
        "credit" => AccountType.Credit,
        "other" => AccountType.Other,
        _ => throw new InvalidDataException($"Unknown account type '{type}'."),
    };
}
