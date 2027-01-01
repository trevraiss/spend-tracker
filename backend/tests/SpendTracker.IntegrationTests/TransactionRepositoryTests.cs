// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.ExchangeRates;
using SpendTracker.Data.Transactions;
using SpendTracker.Migrator;

namespace SpendTracker.IntegrationTests;

/// <summary>The transactions list on a real server, using the API's own restricted login.</summary>
public sealed class TransactionRepositoryTests(MySqlServer server) : IClassFixture<MySqlServer>
{
    private const string Password = "transactions-password_with.allowed=chars";

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Fact]
    public async Task List_IsNewestFirst_AndLeavesOutImportsThatArentFinal()
    {
        var t = await SetUpAsync("Order");
        await t.AddAsync("committed", ("2026-01-30", "CAFE", -4.5m), ("2026-02-01", "Näidis 🛒", -1054.2m), ("2026-01-30", "RENT", -500m));
        await t.AddAsync("staged", ("2026-03-01", "NOT YET", -1m));

        var page = await t.Transactions.ListAsync(t.UserId, isAdmin: true, t.AccountId, after: null, Token);

        Assert.False(page.More);
        Assert.Equal(["Näidis 🛒", "RENT", "CAFE"], page.Transactions.Select(static r => r.Description));
        Assert.Equal(
            (t.AccountId, new DateOnly(2026, 2, 1), -1054.2m, "AUD"),
            (page.Transactions[0].AccountId, page.Transactions[0].Date, page.Transactions[0].Amount, page.Transactions[0].Currency));
    }

    [Fact]
    public async Task Pages_FollowOnWithoutGapsOrRepeats_EvenWithinOneDay()
    {
        var t = await SetUpAsync("Pages");
        // Three days of 150, so both page boundaries fall in the middle of a day.
        await t.AddAsync("committed", [.. Enumerable.Range(0, 450).Select(static i => ($"2026-01-{(i % 3) + 10}", $"ROW {i}", -1m))]);

        var seen = new List<Transaction>();
        var sizes = new List<int>();
        TransactionPage page;
        do
        {
            TransactionPosition? after = seen.Count == 0 ? null : new(seen[^1].Date, seen[^1].Id);
            page = await t.Transactions.ListAsync(t.UserId, isAdmin: true, t.AccountId, after, Token);
            seen.AddRange(page.Transactions);
            sizes.Add(page.Transactions.Count);
        }
        while (page.More);

        Assert.Equal([200, 200, 50], sizes);
        Assert.Equal(450, seen.Select(static r => r.Id).Distinct().Count());
        Assert.Equal(seen.OrderByDescending(static r => r.Date).ThenByDescending(static r => r.Id), seen);
    }

    [Fact]
    public async Task PrivateAccounts_AreHiddenFromOtherMembers()
    {
        var shared = await SetUpAsync("Shared");
        var hidden = await SetUpAsync("Hidden");
        await shared.AddAsync("committed", ("2026-01-30", "SHARED", -1m));
        await hidden.AddAsync("committed", ("2026-01-30", "HIDDEN", -1m));
        await hidden.Admin.ExecuteAsync(Sql.Of($"UPDATE accounts SET visibility = 'private', owner_user_id = {hidden.UserId} WHERE id = {hidden.AccountId}"), Token);

        Assert.Equal((true, true), await SeesAsync(shared.UserId, isAdmin: false));
        Assert.Equal((true, true), await SeesAsync(long.MaxValue, isAdmin: true));
        Assert.Equal((true, false), await SeesAsync(long.MaxValue, isAdmin: false));
        Assert.Empty((await hidden.Transactions.ListAsync(long.MaxValue, isAdmin: false, hidden.AccountId, after: null, Token)).Transactions);

        async Task<(bool Shared, bool Hidden)> SeesAsync(long userId, bool isAdmin)
        {
            var page = await shared.Transactions.ListAsync(userId, isAdmin, accountId: null, after: null, Token);
            return (page.Transactions.Any(r => r.AccountId == shared.AccountId), page.Transactions.Any(r => r.AccountId == hidden.AccountId));
        }
    }

    private async Task<Household> SetUpAsync(string accountName)
    {
        var admin = server.Admin();
        await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token);
        await DatabaseSetup.EnsureAppUserAsync(admin, MySqlServer.DatabaseName, Password, Token);
        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-1", "admin@example.com", Token);
        var userId = (await admin.QueryAsync(Sql.Of($"SELECT id FROM users WHERE cognito_sub = 'sub-1'"), Token))[0].GetInt64("id");
        var database = server.As("app", Password);
        var account = await new AccountRepository(database).CreateAsync(
            new AccountDetails(accountName, null, AccountType.Transaction, "AUD", OpeningBalance: null), userId, Token);
        return new Household(admin, new TransactionRepository(database, new BaseCurrency("AUD")), userId, account.Id);
    }

    private sealed record Household(ISqlDatabase Admin, TransactionRepository Transactions, long UserId, long AccountId)
    {
        public Task<bool> AddAsync(string state, params (string Date, string Description, decimal Amount)[] rows) =>
            Admin.InTransactionAsync(
                async (transaction, token) =>
                {
                    await transaction.ExecuteAsync(
                        Sql.Of($"INSERT INTO import_batches (account_id, original_filename, created_by) VALUES ({AccountId}, 'test.csv', {UserId})"), token);
                    var batch = (await transaction.QueryAsync(Sql.Of($"SELECT LAST_INSERT_ID() AS id"), token))[0].GetInt64("id");
                    foreach (var (date, description, amount) in rows)
                    {
                        await transaction.ExecuteAsync(
                            Sql.Of($"""
                                INSERT INTO transactions (account_id, import_batch_id, posted_date, description_raw, description_norm, amount, currency, dedupe_hash, state)
                                VALUES ({AccountId}, {batch}, {date}, {description}, {description}, {amount}, 'AUD', SHA2(UUID(), 256), {state})
                                """),
                            token);
                    }

                    return true;
                },
                Token);
    }
}
