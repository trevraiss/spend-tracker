// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Migrator;

namespace SpendTracker.IntegrationTests;

/// <summary>Accounts and their audit entries on a real server, using the API's own restricted login.</summary>
public sealed class AccountRepositoryTests(MySqlServer server) : IClassFixture<MySqlServer>
{
    private const string Password = "accounts-password_with.allowed=chars";

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Account_KeepsEveryFieldThroughItsLife_AndEachChangeIsAudited()
    {
        var (database, userId) = await SetUpAsync();
        var accounts = new AccountRepository(database);
        var details = Details("Life", new OpeningBalance(-99_999_999_999.9999m, new DateOnly(2026, 2, 28)));

        var created = await accounts.CreateAsync(details, userId, Token);
        Assert.Equal(new Account(created.Id, details, Archived: false), await FindAsync(accounts, userId, created.Id));

        var changed = details with { Name = "Life 2", Institution = null, Type = AccountType.Credit, Currency = "EUR", OpeningBalance = null };
        Assert.Equal(new Account(created.Id, changed, Archived: false), await accounts.UpdateAsync(created.Id, changed, userId, Token));
        Assert.Equal(changed, (await FindAsync(accounts, userId, created.Id)).Details);

        await accounts.SetArchivedAsync(created.Id, archived: true, userId, Token);
        Assert.True((await FindAsync(accounts, userId, created.Id)).Archived);
        await accounts.SetArchivedAsync(created.Id, archived: false, userId, Token);
        Assert.False((await FindAsync(accounts, userId, created.Id)).Archived);

        // Repeating what's already true changes nothing, so it isn't audited.
        await accounts.UpdateAsync(created.Id, changed, userId, Token);
        await accounts.SetArchivedAsync(created.Id, archived: false, userId, Token);

        var audit = await database.QueryAsync(
            Sql.Of($"SELECT user_id, action, detail FROM audit_log WHERE entity_type = 'account' AND entity_id = {created.Id} ORDER BY id"), Token);
        Assert.Equal(["account.create", "account.update", "account.archive", "account.restore"], audit.Select(static r => r.GetString("action")));
        Assert.All(audit, r => Assert.Equal(userId, r.GetInt64("user_id")));
        Assert.Equal("""{"changed": ["name", "institution", "type", "currency", "openingBalance"]}""", audit[1].GetString("detail"));
    }

    [Fact]
    public async Task DuplicateName_IsRefusedWhateverItsCase_AndLeavesNoAuditEntry()
    {
        var (database, userId) = await SetUpAsync();
        var accounts = new AccountRepository(database);
        var first = await accounts.CreateAsync(Details("Taken"), userId, Token);
        await accounts.SetArchivedAsync(first.Id, archived: true, userId, Token);
        var second = await accounts.CreateAsync(Details("Free"), userId, Token);
        var before = await CountAuditAsync(database);

        await Assert.ThrowsAsync<SqlDuplicateKeyException>(() => accounts.CreateAsync(Details("TAKEN"), userId, Token));
        await Assert.ThrowsAsync<SqlDuplicateKeyException>(() => accounts.UpdateAsync(second.Id, Details("taken"), userId, Token));

        Assert.Equal(before, await CountAuditAsync(database));
        Assert.Equal("Free", (await FindAsync(accounts, userId, second.Id)).Details.Name);
    }

    [Fact]
    public async Task Change_IsUndoneWhenItsAuditEntryCannotBeSaved()
    {
        var (database, userId) = await SetUpAsync();
        var accounts = new AccountRepository(database);

        // audit_log.user_id is a foreign key, so an unknown user makes the second statement fail.
        await Assert.ThrowsAnyAsync<Exception>(() => accounts.CreateAsync(Details("Unaudited"), userId: long.MaxValue, Token));

        Assert.DoesNotContain(await accounts.ListAsync(userId, isAdmin: true, Token), static a => a.Details.Name == "Unaudited");
    }

    [Fact]
    public async Task UnknownAccount_GivesNull()
    {
        var (database, userId) = await SetUpAsync();
        var accounts = new AccountRepository(database);

        Assert.Null(await accounts.UpdateAsync(long.MaxValue, Details("Nobody"), userId, Token));
        Assert.Null(await accounts.SetArchivedAsync(long.MaxValue, archived: true, userId, Token));
    }

    [Fact]
    public async Task PrivateAccount_IsVisibleOnlyToItsOwnerAndAdmins()
    {
        var (database, userId) = await SetUpAsync();
        var accounts = new AccountRepository(database);
        var account = await accounts.CreateAsync(Details("Private"), userId, Token);
        await database.ExecuteAsync(
            Sql.Of($"UPDATE accounts SET visibility = 'private', owner_user_id = {userId} WHERE id = {account.Id}"), Token);

        Assert.Contains(await accounts.ListAsync(userId, isAdmin: false, Token), a => a.Id == account.Id);
        Assert.Contains(await accounts.ListAsync(userId + 1, isAdmin: true, Token), a => a.Id == account.Id);
        Assert.DoesNotContain(await accounts.ListAsync(userId + 1, isAdmin: false, Token), a => a.Id == account.Id);
    }

    private static AccountDetails Details(string name, OpeningBalance? openingBalance = null) =>
        new(name, "Example Bank", AccountType.Savings, "AUD", openingBalance);

    private static async Task<Account> FindAsync(AccountRepository accounts, long userId, long id) =>
        (await accounts.ListAsync(userId, isAdmin: false, Token)).Single(a => a.Id == id);

    private static async Task<long> CountAuditAsync(ISqlExecutor database) =>
        (await database.QueryAsync(Sql.Of($"SELECT COUNT(*) AS entries FROM audit_log"), Token))[0].GetInt64("entries");

    private async Task<(ISqlDatabase Database, long UserId)> SetUpAsync()
    {
        var admin = server.Admin();
        await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token);
        await DatabaseSetup.EnsureAppUserAsync(admin, MySqlServer.DatabaseName, Password, Token);
        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-1", "admin@example.com", Token);
        var user = await admin.QueryAsync(Sql.Of($"SELECT id FROM users WHERE cognito_sub = 'sub-1'"), Token);
        return (server.As("app", Password), user[0].GetInt64("id"));
    }
}
