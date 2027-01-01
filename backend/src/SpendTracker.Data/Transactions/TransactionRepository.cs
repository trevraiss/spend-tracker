// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.Accounts;
using SpendTracker.Data.ExchangeRates;

namespace SpendTracker.Data.Transactions;

/// <summary>An imported transaction. Money out is negative. The base amount is null if there's no exchange rate for it.</summary>
public sealed record Transaction(
    long Id, long AccountId, DateOnly Date, string Description, decimal Amount, string Currency, decimal? BaseAmount);

/// <summary>The last transaction of a page, which the next page starts after.</summary>
public readonly record struct TransactionPosition(DateOnly Date, long Id);

/// <param name="Transactions">The page, newest first.</param>
/// <param name="More">Whether older transactions follow.</param>
/// <param name="BaseCurrency">The currency of the base amounts.</param>
public sealed record TransactionPage(IReadOnlyList<Transaction> Transactions, bool More, string BaseCurrency);

public interface ITransactionStore
{
    /// <summary>One page of the imported transactions in accounts this user can see, newest first.</summary>
    /// <param name="userId">Who is asking.</param>
    /// <param name="isAdmin">Whether they're an admin.</param>
    /// <param name="accountId">Only this account, or null for all of them.</param>
    /// <param name="after">Where the previous page ended, or null for the first page.</param>
    /// <param name="cancellationToken">Cancels the request.</param>
    Task<TransactionPage> ListAsync(
        long userId, bool isAdmin, long? accountId, TransactionPosition? after, CancellationToken cancellationToken = default);
}

public sealed class TransactionRepository(ISqlDatabase database, BaseCurrency baseCurrency) : ITransactionStore
{
    /// <summary>Keeps a page of long descriptions within the Data API's 1 MB limit.</summary>
    public const int PageSize = 200;

    public async Task<TransactionPage> ListAsync(
        long userId, bool isAdmin, long? accountId, TransactionPosition? after, CancellationToken cancellationToken = default)
    {
        var account = accountId is { } id ? Sql.Of($"AND t.account_id = {id}") : Sql.Of($"");
        // The first comparison looks redundant, but it lets MySQL start reading the index at this date.
        var older = after is { } last
            ? Sql.Of($"AND t.posted_date <= {last.Date} AND (t.posted_date < {last.Date} OR t.id < {last.Id})")
            : Sql.Of($"");
        // STRAIGHT_JOIN reads transactions first, in index order, so a page never sorts the whole table. One extra row
        // tells whether there are more.
        var rows = await database.QueryAsync(
            Sql.Of($"""
                SELECT t.id, t.account_id, t.posted_date, LEFT(t.description_raw, 500) AS description, t.amount, t.currency,
                       IF(t.base_currency = {baseCurrency.Code}, t.amount_base, NULL) AS amount_base
                FROM transactions t STRAIGHT_JOIN accounts ON accounts.id = t.account_id
                WHERE t.state = 'committed' AND {AccountRepository.VisibleTo(userId, isAdmin)} {account} {older}
                ORDER BY t.posted_date DESC, t.id DESC LIMIT {PageSize + 1}
                """),
            cancellationToken).ConfigureAwait(false);
        return new TransactionPage(
            [
                .. rows.Take(PageSize).Select(static r => new Transaction(
                    r.GetInt64("id"), r.GetInt64("account_id"), r.GetDate("posted_date"), r.GetString("description"),
                    r.GetDecimal("amount"), r.GetString("currency"), r.IsNull("amount_base") ? null : r.GetDecimal("amount_base"))),
            ],
            rows.Count > PageSize,
            baseCurrency.Code);
    }
}
