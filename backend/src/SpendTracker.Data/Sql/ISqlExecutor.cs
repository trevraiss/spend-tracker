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
