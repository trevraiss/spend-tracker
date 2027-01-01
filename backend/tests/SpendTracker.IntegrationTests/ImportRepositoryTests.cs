// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.ExchangeRates;
using SpendTracker.Data.Importing;
using SpendTracker.Migrator;

namespace SpendTracker.IntegrationTests;

/// <summary>Imports and their audit entries on a real server, using the API's own restricted login.</summary>
public sealed class ImportRepositoryTests(MySqlServer server) : IClassFixture<MySqlServer>
{
    private const string Password = "imports-password_with.allowed=chars";

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Start_RecordsTheImport_AndReplacesOneWhoseFileNeverArrived()
    {
        var (database, userId, accountId) = await SetUpAsync("Replace");
        var imports = new ImportRepository(database, new BaseCurrency("AUD"));

        var first = await imports.StartAsync(accountId, "Käive 🛒.csv", userId, Token);
        var second = await imports.StartAsync(accountId, "again.csv", userId, Token);

        Assert.Equal((StartImportOutcome.Started, StartImportOutcome.Started), (first.Outcome, second.Outcome));
        var rows = await database.QueryAsync(
            Sql.Of($"SELECT id, original_filename, status, created_by FROM import_batches WHERE account_id = {accountId} ORDER BY id"), Token);
        Assert.Equal(
            [(first.ImportId, "Käive 🛒.csv", "cancelled", userId), (second.ImportId, "again.csv", "awaiting_upload", userId)],
            rows.Select(static r => (r.GetInt64("id"), r.GetString("original_filename"), r.GetString("status"), r.GetInt64("created_by"))));
        Assert.Equal(["import.start", "import.cancel"], await AuditAsync(database, first.ImportId));
        Assert.Equal(["import.start"], await AuditAsync(database, second.ImportId));
    }

    [Theory]
    [InlineData("awaiting_format", false)]
    [InlineData("reading", false)]
    [InlineData("ready_for_review", false)]
    [InlineData("committed", true)]
    [InlineData("rolled_back", true)]
    [InlineData("failed", true)]
    [InlineData("cancelled", true)]
    public async Task Start_IsRefusedWhileAnotherImportIsUnfinished(string status, bool allowed)
    {
        var (database, userId, accountId) = await SetUpAsync(status);
        var imports = new ImportRepository(database, new BaseCurrency("AUD"));
        var first = await imports.StartAsync(accountId, "a.csv", userId, Token);
        await database.ExecuteAsync(Sql.Of($"UPDATE import_batches SET status = {status} WHERE id = {first.ImportId}"), Token);

        var second = await imports.StartAsync(accountId, "b.csv", userId, Token);

        Assert.Equal(allowed ? StartImportOutcome.Started : StartImportOutcome.UnfinishedImport, second.Outcome);
        var current = await database.QueryAsync(Sql.Of($"SELECT status FROM import_batches WHERE id = {first.ImportId}"), Token);
        Assert.Equal(status, current[0].GetString("status"));
    }

    [Fact]
    public async Task Start_AtTheSameTime_LeavesOneUnfinishedImport()
    {
        var (database, userId, accountId) = await SetUpAsync("Race");
        var imports = new ImportRepository(database, new BaseCurrency("AUD"));

        await Task.WhenAll(Enumerable.Range(0, 5).Select(i => imports.StartAsync(accountId, $"{i}.csv", userId, Token)));

        var waiting = await database.QueryAsync(
            Sql.Of($"SELECT id FROM import_batches WHERE account_id = {accountId} AND status = 'awaiting_upload'"), Token);
        Assert.Single(waiting);
    }

    [Fact]
    public async Task Start_IsRefusedForAnUnknownOrArchivedAccount()
    {
        var (database, userId, accountId) = await SetUpAsync("Archived");
        var imports = new ImportRepository(database, new BaseCurrency("AUD"));
        await new AccountRepository(database).SetArchivedAsync(accountId, archived: true, userId, Token);

        Assert.Equal(StartImportOutcome.ArchivedAccount, (await imports.StartAsync(accountId, "a.csv", userId, Token)).Outcome);
        Assert.Equal(StartImportOutcome.UnknownAccount, (await imports.StartAsync(long.MaxValue, "a.csv", userId, Token)).Outcome);
    }

    private static async Task<IEnumerable<string>> AuditAsync(ISqlExecutor database, long importId) =>
        (await database.QueryAsync(
            Sql.Of($"SELECT action FROM audit_log WHERE entity_type = 'import' AND entity_id = {importId} ORDER BY id"), Token))
        .Select(static r => r.GetString("action"));

    private async Task<(ISqlDatabase Database, long UserId, long AccountId)> SetUpAsync(string accountName)
    {
        var admin = server.Admin();
        await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token);
        await DatabaseSetup.EnsureAppUserAsync(admin, MySqlServer.DatabaseName, Password, Token);
        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-1", "admin@example.com", Token);
        var user = await admin.QueryAsync(Sql.Of($"SELECT id FROM users WHERE cognito_sub = 'sub-1'"), Token);
        var userId = user[0].GetInt64("id");
        var database = server.As("app", Password);
        var account = await new AccountRepository(database).CreateAsync(
            new AccountDetails(accountName, null, AccountType.Transaction, "AUD", OpeningBalance: null), userId, Token);
        return (database, userId, account.Id);
    }
}
