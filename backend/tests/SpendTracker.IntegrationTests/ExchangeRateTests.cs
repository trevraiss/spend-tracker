// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.ExchangeRates;
using SpendTracker.Data.Importing;
using SpendTracker.Data.Transactions;
using SpendTracker.Domain.ExchangeRates;
using SpendTracker.Migrator;

namespace SpendTracker.IntegrationTests;

/// <summary>Rates and conversion on a real server, using the app's own restricted login.</summary>
public sealed class ExchangeRateTests(MySqlServer server) : IClassFixture<MySqlServer>
{
    private const string Password = "rates-password_with.allowed=chars";

    private static readonly BaseCurrency Aud = new("AUD");

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Amounts_UseTheLatestRateUpToTheirDate_AndFollowItWhenItChanges()
    {
        var t = await SetUpAsync();
        var rates = new ExchangeRateRepository(t.Database, Aud);
        // Friday 9 January 2026. The dollar's last rate is long before its transaction.
        await rates.SaveAsync([.. Day("2026-01-09", ("AUD", 1.6m), ("JPY", 180m)), .. Day("2025-11-03", ("AUD", 1.5m), ("USD", 1.1m))], Token);
        Assert.Equal(new DateOnly(2026, 1, 9), await rates.LatestDateAsync(Token));

        var euro = await t.CommitAsync("EUR", ("2026-01-08", -1m), ("2026-01-09", -4.5m), ("2026-01-11", 100m), ("2026-01-12", -10m));
        var yen = await t.CommitAsync("JPY", ("2026-01-09", -1000m));
        var dollar = await t.CommitAsync("USD", ("2026-01-09", -1m));
        var aud = await t.CommitAsync("AUD", ("2020-01-01", -7.25m));

        Assert.Equal([null, -7.2m, 160m, -16m], await t.BaseAmountsAsync(euro));
        Assert.Equal([-8.8889m], await t.BaseAmountsAsync(yen));
        Assert.Equal([null], await t.BaseAmountsAsync(dollar));
        Assert.Equal([-7.25m], await t.BaseAmountsAsync(aud));
        Assert.True(await t.Imports.NeedsRatesAsync(euro, Token));
        Assert.False(await t.Imports.NeedsRatesAsync(yen, Token));

        // Saving the same again changes nothing. Monday's rate changes only Monday's transaction, and an earlier day's
        // rate fills the gap.
        Assert.Equal(0, await rates.SaveAsync([.. Day("2026-01-09", ("AUD", 1.6m), ("JPY", 180m))], Token));
        Assert.Equal(1, await rates.SaveAsync([.. Day("2026-01-12", ("AUD", 1.7m))], Token));
        Assert.Equal([null, -7.2m, 160m, -17m], await t.BaseAmountsAsync(euro));
        await rates.SaveAsync([.. Day("2026-01-08", ("AUD", 1.9m))], Token);
        Assert.Equal([-1.9m, -7.2m, 160m, -17m], await t.BaseAmountsAsync(euro));
        Assert.False(await t.Imports.NeedsRatesAsync(euro, Token));

        // A corrected rate.
        await rates.SaveAsync([.. Day("2026-01-09", ("AUD", 2m), ("JPY", 180m))], Token);
        Assert.Equal([-1.9m, -9m, 200m, -17m], await t.BaseAmountsAsync(euro));
        Assert.Equal([-11.1111m], await t.BaseAmountsAsync(yen));
    }

    [Fact]
    public async Task ChangingTheBaseCurrency_HidesOldAmounts_UntilTheyAreConvertedAgain()
    {
        var t = await SetUpAsync();
        var day = Day("2024-06-03", ("AUD", 1.6m), ("GBP", 0.8m)).ToArray();
        await new ExchangeRateRepository(t.Database, Aud).SaveAsync(day, Token);
        var id = await t.CommitAsync("AUD", ("2024-06-03", -16m));
        var pound = new BaseCurrency("GBP");

        Assert.Equal([null], await t.BaseAmountsAsync(id, pound));
        await new ExchangeRateRepository(t.Database, pound).SaveAsync(day, Token);
        Assert.Equal([-8m], await t.BaseAmountsAsync(id, pound));

        // Leave the shared server as the other test expects it.
        await new ExchangeRateRepository(t.Database, Aud).SaveAsync(day, Token);
    }

    private static IEnumerable<ExchangeRate> Day(string date, params (string Currency, decimal PerEuro)[] rates) =>
        rates.Prepend(("EUR", 1m)).Select(r => new ExchangeRate(DateOnly.ParseExact(date, "yyyy-MM-dd"), r.Item1, r.Item2));

    private async Task<Household> SetUpAsync()
    {
        var admin = server.Admin();
        await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token);
        await DatabaseSetup.EnsureAppUserAsync(admin, MySqlServer.DatabaseName, Password, Token);
        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-1", "admin@example.com", Token);
        var userId = (await admin.QueryAsync(Sql.Of($"SELECT id FROM users WHERE cognito_sub = 'sub-1'"), Token))[0].GetInt64("id");
        return new Household(server.As("app", Password), userId);
    }

    private sealed record Household(ISqlDatabase Database, long UserId)
    {
        private readonly Dictionary<long, long> _accounts = [];

        public ImportRepository Imports { get; } = new(Database, Aud);

        /// <summary>A new account with one import, committed the way the API does it.</summary>
        public async Task<long> CommitAsync(string currency, params (string Date, decimal Amount)[] rows)
        {
            var account = await new AccountRepository(Database).CreateAsync(
                new AccountDetails($"{currency} {Guid.NewGuid()}", null, AccountType.Transaction, currency, OpeningBalance: null), UserId, Token);
            var id = (await Imports.StartAsync(account.Id, "test.csv", UserId, Token)).ImportId;
            foreach (var (date, amount) in rows)
            {
                await Database.ExecuteAsync(
                    Sql.Of($"""
                        INSERT INTO transactions (account_id, import_batch_id, posted_date, description_raw, description_norm, amount, currency, dedupe_hash)
                        VALUES ({account.Id}, {id}, {date}, 'X', 'X', {amount}, {currency}, SHA2(UUID(), 256))
                        """),
                    Token);
            }

            await Database.ExecuteAsync(
                Sql.Of($"UPDATE import_batches SET status = 'ready_for_review', rows_staged = 0, rows_duplicate = 0, rows_possible_duplicate = 0 WHERE id = {id}"), Token);
            Assert.Equal(ImportChangeOutcome.Done, await Imports.CommitAsync(id, [], UserId, Token));
            _accounts[id] = account.Id;
            return id;
        }

        /// <summary>As the transactions list shows them, oldest first.</summary>
        public async Task<decimal?[]> BaseAmountsAsync(long import, BaseCurrency? baseCurrency = null)
        {
            var page = await new TransactionRepository(Database, baseCurrency ?? Aud).ListAsync(UserId, isAdmin: true, _accounts[import], after: null, Token);
            return [.. page.Transactions.Reverse().Select(static r => r.BaseAmount)];
        }
    }
}
