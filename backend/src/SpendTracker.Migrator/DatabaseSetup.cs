// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json;
using System.Text.RegularExpressions;
using Amazon.CognitoIdentityProvider;
using Amazon.CognitoIdentityProvider.Model;
using Amazon.SecretsManager;
using Amazon.SecretsManager.Model;
using SpendTracker.Data;

namespace SpendTracker.Migrator;

public sealed record DatabaseSetupOptions(string DatabaseName, string AppSecretArn, string UserPoolId);

/// <summary>
/// Everything the database needs before the API can use it: the schema, the API's own restricted login, and the
/// first admin's row. Runs on every deploy, so each step is safe to repeat.
/// </summary>
public sealed partial class DatabaseSetup(
    ISqlExecutor executor, IAmazonSecretsManager secrets, IAmazonCognitoIdentityProvider cognito, DatabaseSetupOptions options)
{
    public async Task RunAsync(string adminEmail, CancellationToken cancellationToken)
    {
        var applied = await new MigrationRunner(executor)
            .ApplyAsync(MigrationScript.LoadEmbedded(), cancellationToken).ConfigureAwait(false);
        Console.WriteLine($"Applied {applied.Count} migration(s).");

        var secret = await secrets
            .GetSecretValueAsync(new GetSecretValueRequest { SecretId = options.AppSecretArn }, cancellationToken)
            .ConfigureAwait(false);
        using (var json = JsonDocument.Parse(secret.SecretString))
        {
            await EnsureAppUserAsync(executor, options.DatabaseName, json.RootElement.GetProperty("password").GetString() ?? "", cancellationToken)
                .ConfigureAwait(false);
        }

        var admin = await cognito
            .AdminGetUserAsync(new AdminGetUserRequest { UserPoolId = options.UserPoolId, Username = adminEmail }, cancellationToken)
            .ConfigureAwait(false);
        var subject = admin.UserAttributes.Single(static a => a.Name == "sub").Value;
        await EnsureFirstAdminAsync(executor, subject, adminEmail, cancellationToken).ConfigureAwait(false);
        Console.WriteLine("The app login and the first admin are in place.");
    }

    /// <summary>
    /// Creates the API's database user, or gives it the secret's current password, with DML on the app schema only
    /// (SEC-10). MySQL doesn't take parameters in these statements, so both values must match a strict pattern first.
    /// </summary>
    internal static async Task EnsureAppUserAsync(
        ISqlExecutor executor, string databaseName, string password, CancellationToken cancellationToken)
    {
        if (!DatabaseNamePattern().IsMatch(databaseName) || !PasswordPattern().IsMatch(password))
        {
            throw new InvalidOperationException("The database name or the app password has characters that aren't allowed.");
        }

        try
        {
            await executor.ExecuteAsync(Sql.Trusted($"CREATE USER IF NOT EXISTS 'app'@'%' IDENTIFIED BY '{password}'"), cancellationToken).ConfigureAwait(false);
            await executor.ExecuteAsync(Sql.Trusted($"ALTER USER 'app'@'%' IDENTIFIED BY '{password}'"), cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            // A MySQL error can quote the statement, which holds the password, so the original isn't attached or logged.
            throw new InvalidOperationException($"Couldn't set up the app database user ({error.GetType().Name}).");
        }

        // In GRANT, an unescaped _ in the database name matches any character.
        var pattern = databaseName.Replace("_", @"\_", StringComparison.Ordinal);
        await executor.ExecuteAsync(Sql.Trusted($"GRANT SELECT, INSERT, UPDATE, DELETE ON `{pattern}`.* TO 'app'@'%'"), cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Adds the first admin, because the API refuses anyone who isn't in <c>users</c>. For an existing row it updates
    /// only the Cognito ID (the account may have been recreated), so a deploy never undoes a change of role or status.
    /// </summary>
    internal static Task EnsureFirstAdminAsync(
        ISqlExecutor executor, string subject, string email, CancellationToken cancellationToken) =>
        executor.ExecuteAsync(
            Sql.Of($"""
                INSERT INTO users (cognito_sub, email, role) VALUES ({subject}, {email}, 'admin')
                ON DUPLICATE KEY UPDATE cognito_sub = {subject}
                """),
            cancellationToken);

    [GeneratedRegex(@"\A[a-z][a-z_]{0,62}\z", RegexOptions.CultureInvariant)]
    private static partial Regex DatabaseNamePattern();

    [GeneratedRegex(@"\A[A-Za-z0-9_.,=^-]{20,128}\z", RegexOptions.CultureInvariant)]
    private static partial Regex PasswordPattern();
}
