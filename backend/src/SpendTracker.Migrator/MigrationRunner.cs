// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;

namespace SpendTracker.Migrator;

/// <summary>
/// Applies pending migrations in order and records each in <c>schema_migrations</c>.
/// Refuses to run if an applied migration's file has changed since it was applied, or if the database
/// has a newer version than this build knows about (an older build must never touch a newer schema).
/// </summary>
public sealed class MigrationRunner(ISqlExecutor executor)
{
    public async Task<IReadOnlyList<MigrationScript>> ApplyAsync(
        IReadOnlyList<MigrationScript> scripts, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(scripts);
        await executor.ExecuteAsync(Sql.Trusted("""
            CREATE TABLE IF NOT EXISTS schema_migrations (
              version     INT NOT NULL PRIMARY KEY,
              name        VARCHAR(100) NOT NULL,
              checksum    CHAR(64) NOT NULL,
              applied_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
            """), cancellationToken).ConfigureAwait(false);

        var applied = new Dictionary<long, string>();
        foreach (var row in await executor.QueryAsync(
            Sql.Of($"SELECT version, checksum FROM schema_migrations"), cancellationToken).ConfigureAwait(false))
        {
            applied[row.GetInt64("version")] = row.GetString("checksum");
        }

        var known = scripts.ToDictionary(static s => (long)s.Version);
        foreach (var (version, checksum) in applied)
        {
            if (!known.TryGetValue(version, out var script))
            {
                throw new InvalidOperationException(
                    $"The database has migration {version}, which this build doesn't contain. Deploy a newer build.");
            }

            if (!string.Equals(script.Checksum, checksum, StringComparison.Ordinal))
            {
                throw new InvalidOperationException(
                    $"Migration {version} ({script.Name}) changed after it was applied. Add a new migration instead.");
            }
        }

        var newlyApplied = new List<MigrationScript>();
        foreach (var script in scripts.Where(s => !applied.ContainsKey(s.Version)).OrderBy(static s => s.Version))
        {
            foreach (var statement in script.Statements)
            {
                await executor.ExecuteAsync(Sql.Trusted(statement), cancellationToken).ConfigureAwait(false);
            }

            await executor.ExecuteAsync(
                Sql.Of($"INSERT INTO schema_migrations (version, name, checksum) VALUES ({script.Version}, {script.Name}, {script.Checksum})"),
                cancellationToken).ConfigureAwait(false);
            newlyApplied.Add(script);
        }

        return newlyApplied;
    }
}
