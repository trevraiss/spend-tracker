// SPDX-License-Identifier: AGPL-3.0-only

using MySqlConnector;
using SpendTracker.Data;
using SpendTracker.Data.Users;
using SpendTracker.Migrator;

namespace SpendTracker.IntegrationTests;

/// <summary>The deploy-time database setup on a real server, including what the API's login can and can't do (SEC-10).</summary>
public sealed class DatabaseSetupTests(MySqlServer server) : IClassFixture<MySqlServer>
{
    private const string Password = "first-password_with.allowed=chars";

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Migrations_ApplyOnce_AndASecondRunChangesNothing()
    {
        var admin = server.Admin();
        await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token);

        Assert.Empty(await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token));
    }

    [Fact]
    public async Task AppUser_HasExactlyDmlOnTheAppSchema()
    {
        await SetUpAsync(Password);
        var app = server.As("app", Password);

        var grants = (await app.QueryAsync(Sql.Of($"SHOW GRANTS"), Token)).Select(static r => r.GetString("Grants for app@%")).ToArray();

        Assert.Equal(
            ["GRANT USAGE ON *.* TO `app`@`%`", @"GRANT SELECT, INSERT, UPDATE, DELETE ON `spend\_tracker`.* TO `app`@`%`"],
            grants);
    }

    [Fact]
    public async Task AppUser_CannotChangeTheSchemaOrReadOtherDatabases()
    {
        await SetUpAsync(Password);
        var app = server.As("app", Password);

        await Assert.ThrowsAsync<MySqlException>(() => app.ExecuteAsync(Sql.Of($"CREATE TABLE sneaky (id INT)"), Token));
        await Assert.ThrowsAsync<MySqlException>(() => app.ExecuteAsync(Sql.Of($"DROP TABLE users"), Token));
        await Assert.ThrowsAsync<MySqlException>(() => app.QueryAsync(Sql.Of($"SELECT user FROM mysql.user"), Token));
    }

    [Fact]
    public async Task AppUser_GetsTheNewPasswordOnTheNextRun()
    {
        const string replaced = "second-password_with.allowed=chars";
        await SetUpAsync(Password);

        await SetUpAsync(replaced);

        Assert.Single(await server.As("app", replaced).QueryAsync(Sql.Of($"SELECT 1 AS one"), Token));
        await Assert.ThrowsAsync<MySqlException>(() => server.As("app", Password).QueryAsync(Sql.Of($"SELECT 1 AS one"), Token));
    }

    [Fact]
    public async Task FirstAdmin_CanBeFoundByTheApi_AndKeepsItsRowWhenTheCognitoAccountIsRecreated()
    {
        await SetUpAsync(Password);
        var admin = server.Admin();
        var users = new UserRepository(admin);

        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-1", "admin@example.com", Token);
        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-1", "admin@example.com", Token);
        var first = await users.FindBySubjectAsync("sub-1", Token);
        Assert.NotNull(first);
        Assert.Equal((UserRole.Admin, UserStatus.Active, "admin@example.com"), (first.Role, first.Status, first.Email));

        await admin.ExecuteAsync(Sql.Of($"UPDATE users SET status = 'disabled' WHERE id = {first.Id}"), Token);
        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-2", "admin@example.com", Token);

        Assert.Null(await users.FindBySubjectAsync("sub-1", Token));
        // A deploy must not re-enable an admin that someone disabled.
        Assert.Equal(first with { Subject = "sub-2", Status = UserStatus.Disabled }, await users.FindBySubjectAsync("sub-2", Token));
    }

    private async Task SetUpAsync(string password)
    {
        var admin = server.Admin();
        await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token);
        await DatabaseSetup.EnsureAppUserAsync(admin, MySqlServer.DatabaseName, password, Token);
    }
}
