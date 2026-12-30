// SPDX-License-Identifier: AGPL-3.0-only

// This file and DataApiSqlExecutor.cs are the only places allowed to hand SQL text to a driver.
// SecurityTests fails if RS0030 is suppressed anywhere else (SEC-3).
#pragma warning disable RS0030

using System.Globalization;
using MySqlConnector;

namespace SpendTracker.Data;

/// <summary>Runs statements over a direct MySQL connection (local development, integration tests, VPC fallback).</summary>
public sealed class MySqlConnectorSqlExecutor(MySqlDataSource dataSource) : ISqlDatabase
{
    public async Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default)
    {
        var connection = await dataSource.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using (connection.ConfigureAwait(false))
        {
            return await ExecuteAsync(connection, transaction: null, sql, cancellationToken).ConfigureAwait(false);
        }
    }

    public async Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default)
    {
        var connection = await dataSource.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using (connection.ConfigureAwait(false))
        {
            return await QueryAsync(connection, transaction: null, sql, cancellationToken).ConfigureAwait(false);
        }
    }

    public async Task<T> InTransactionAsync<T>(
        Func<ISqlExecutor, CancellationToken, Task<T>> work, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(work);
        var connection = await dataSource.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using (connection.ConfigureAwait(false))
        {
            // Disposing a transaction that wasn't committed rolls it back.
            var transaction = await connection.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            await using (transaction.ConfigureAwait(false))
            {
                var result = await work(new InTransaction(connection, transaction), cancellationToken).ConfigureAwait(false);
                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
                return result;
            }
        }
    }

    private sealed class InTransaction(MySqlConnection connection, MySqlTransaction transaction) : ISqlExecutor
    {
        public Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default) =>
            MySqlConnectorSqlExecutor.ExecuteAsync(connection, transaction, sql, cancellationToken);

        public Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default) =>
            MySqlConnectorSqlExecutor.QueryAsync(connection, transaction, sql, cancellationToken);
    }

    private static async Task<long> ExecuteAsync(
        MySqlConnection connection, MySqlTransaction? transaction, Sql sql, CancellationToken cancellationToken)
    {
        using var command = CreateCommand(connection, transaction, sql);
        try
        {
            return await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (MySqlException error) when (error.ErrorCode == MySqlErrorCode.DuplicateKeyEntry)
        {
            throw new SqlDuplicateKeyException();
        }
    }

    private static async Task<IReadOnlyList<SqlRow>> QueryAsync(
        MySqlConnection connection, MySqlTransaction? transaction, Sql sql, CancellationToken cancellationToken)
    {
        using var command = CreateCommand(connection, transaction, sql);
        var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        await using (reader.ConfigureAwait(false))
        {
            var ordinals = new Dictionary<string, int>(reader.FieldCount, StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < reader.FieldCount; i++)
            {
                ordinals.TryAdd(reader.GetName(i), i);
            }

            var rows = new List<SqlRow>();
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                var values = new object?[reader.FieldCount];
                for (var i = 0; i < reader.FieldCount; i++)
                {
                    values[i] = reader.IsDBNull(i) ? null : reader.GetValue(i);
                }

                rows.Add(new SqlRow(ordinals, values));
            }

            return rows;
        }
    }

    private static MySqlCommand CreateCommand(MySqlConnection connection, MySqlTransaction? transaction, Sql sql)
    {
        ArgumentNullException.ThrowIfNull(sql);
        var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql.Render(static i => "@p" + i.ToString(CultureInfo.InvariantCulture));
        for (var i = 0; i < sql.Parameters.Count; i++)
        {
            command.Parameters.AddWithValue("@p" + i.ToString(CultureInfo.InvariantCulture), sql.Parameters[i] ?? DBNull.Value);
        }

        return command;
    }
}
