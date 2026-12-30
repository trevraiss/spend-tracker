// SPDX-License-Identifier: AGPL-3.0-only

namespace SpendTracker.Data;

/// <summary>
/// Runs <see cref="Sql"/> statements. <see cref="DataApiSqlExecutor"/> is used in AWS;
/// <see cref="MySqlConnectorSqlExecutor"/> is used locally, in integration tests and for the VPC fallback.
/// </summary>
public interface ISqlExecutor
{
    /// <summary>Runs a statement that returns no rows and returns the number of rows affected.</summary>
    Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default);

    /// <summary>Runs a query and returns every row. Keep result sets small (the Data API caps responses at 1 MB).</summary>
    Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default);
}

/// <summary>An executor that can also run several statements as one unit.</summary>
public interface ISqlDatabase : ISqlExecutor
{
    /// <summary>
    /// Runs <paramref name="work"/> in a transaction: commits when it returns, rolls back when it throws.
    /// Every statement that belongs to the transaction must use the executor passed to <paramref name="work"/>.
    /// </summary>
    Task<T> InTransactionAsync<T>(Func<ISqlExecutor, CancellationToken, Task<T>> work, CancellationToken cancellationToken = default);
}

/// <summary>
/// A statement broke a unique key. MySQL's own message quotes the value, which must not reach the logs (NFR-S19),
/// so the original error isn't kept.
/// </summary>
public sealed class SqlDuplicateKeyException() : Exception("A unique key already has this value.");
