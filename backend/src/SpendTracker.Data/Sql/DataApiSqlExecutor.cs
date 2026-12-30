// SPDX-License-Identifier: AGPL-3.0-only

// This file and MySqlConnectorSqlExecutor.cs are the only places allowed to hand SQL text to a driver.
// SecurityTests fails if RS0030 is suppressed anywhere else (SEC-3).
#pragma warning disable RS0030

using System.Diagnostics;
using System.Globalization;
using Amazon.RDSDataService;
using Amazon.RDSDataService.Model;
using Amazon.Runtime;

namespace SpendTracker.Data;

/// <summary>Where the Data API should send statements.</summary>
public sealed record DataApiOptions(string ResourceArn, string SecretArn, string Database)
{
    /// <summary>How long to keep retrying while an auto-paused cluster wakes. The API's Lambda must outlive this.</summary>
    public TimeSpan ResumeTimeout { get; init; } = TimeSpan.FromSeconds(24);
}

/// <summary>Runs statements through the RDS Data API (production). Every value is sent as a typed parameter.</summary>
public sealed class DataApiSqlExecutor(IAmazonRDSDataService client, DataApiOptions options) : ISqlDatabase
{
    public Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default) =>
        ExecuteAsync(sql, transactionId: null, cancellationToken);

    public Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default) =>
        QueryAsync(sql, transactionId: null, cancellationToken);

    public async Task<T> InTransactionAsync<T>(
        Func<ISqlExecutor, CancellationToken, Task<T>> work, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(work);
        var begin = new BeginTransactionRequest
        {
            ResourceArn = options.ResourceArn,
            SecretArn = options.SecretArn,
            Database = options.Database,
        };
        var transaction = await WhenAwakeAsync(() => client.BeginTransactionAsync(begin, cancellationToken), cancellationToken).ConfigureAwait(false);
        T result;
        try
        {
            result = await work(new InTransaction(this, transaction.TransactionId), cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            await TryRollBackAsync(transaction.TransactionId).ConfigureAwait(false);
            throw;
        }

        await client.CommitTransactionAsync(
            new CommitTransactionRequest { ResourceArn = options.ResourceArn, SecretArn = options.SecretArn, TransactionId = transaction.TransactionId },
            cancellationToken).ConfigureAwait(false);
        return result;
    }

    private async Task TryRollBackAsync(string transactionId)
    {
        try
        {
            // Not the caller's token: a cancelled request must still release its locks.
            await client.RollbackTransactionAsync(
                new RollbackTransactionRequest { ResourceArn = options.ResourceArn, SecretArn = options.SecretArn, TransactionId = transactionId },
                CancellationToken.None).ConfigureAwait(false);
        }
        catch (Exception error) when (error is AmazonServiceException or AmazonClientException or HttpRequestException)
        {
            // The error that caused the rollback matters more, and the Data API rolls back abandoned transactions itself.
        }
    }

    private sealed class InTransaction(DataApiSqlExecutor executor, string transactionId) : ISqlExecutor
    {
        public Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default) =>
            executor.ExecuteAsync(sql, transactionId, cancellationToken);

        public Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default) =>
            executor.QueryAsync(sql, transactionId, cancellationToken);
    }

    private async Task<long> ExecuteAsync(Sql sql, string? transactionId, CancellationToken cancellationToken)
    {
        var response = await SendAsync(sql, transactionId, includeMetadata: false, cancellationToken).ConfigureAwait(false);
        return response.NumberOfRecordsUpdated ?? 0;
    }

    private async Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, string? transactionId, CancellationToken cancellationToken)
    {
        var response = await SendAsync(sql, transactionId, includeMetadata: true, cancellationToken).ConfigureAwait(false);
        var columns = response.ColumnMetadata ?? [];
        var ordinals = new Dictionary<string, int>(columns.Count, StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < columns.Count; i++)
        {
            ordinals.TryAdd(columns[i].Label ?? columns[i].Name, i);
        }

        var records = response.Records ?? [];
        var rows = new List<SqlRow>(records.Count);
        foreach (var record in records)
        {
            var values = new object?[record.Count];
            for (var i = 0; i < record.Count; i++)
            {
                values[i] = FromField(record[i]);
            }

            rows.Add(new SqlRow(ordinals, values));
        }

        return rows;
    }

    private static readonly TimeSpan ResumePollInterval = TimeSpan.FromSeconds(1);

    private async Task<ExecuteStatementResponse> SendAsync(
        Sql sql, string? transactionId, bool includeMetadata, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(sql);
        var parameters = new List<SqlParameter>(sql.Parameters.Count);
        for (var i = 0; i < sql.Parameters.Count; i++)
        {
            parameters.Add(ToParameter(ParameterName(i), sql.Parameters[i]));
        }

        var request = new ExecuteStatementRequest
        {
            ResourceArn = options.ResourceArn,
            SecretArn = options.SecretArn,
            Database = options.Database,
            TransactionId = transactionId,
            Sql = sql.Render(static i => ":" + ParameterName(i)),
            Parameters = parameters,
            IncludeResultMetadata = includeMetadata,
        };

        try
        {
            return await WhenAwakeAsync(() => client.ExecuteStatementAsync(request, cancellationToken), cancellationToken).ConfigureAwait(false);
        }
        catch (AmazonRDSDataServiceException error) when (error.Message.Contains("Duplicate entry", StringComparison.Ordinal))
        {
            throw new SqlDuplicateKeyException();
        }
    }

    private async Task<TResponse> WhenAwakeAsync<TResponse>(Func<Task<TResponse>> send, CancellationToken cancellationToken)
    {
        var started = Stopwatch.GetTimestamp();
        while (true)
        {
            try
            {
                return await send().ConfigureAwait(false);
            }
            catch (DatabaseResumingException) when (Stopwatch.GetElapsedTime(started) < options.ResumeTimeout)
            {
                // Nothing ran, so sending it again is safe.
                await Task.Delay(ResumePollInterval, cancellationToken).ConfigureAwait(false);
            }
        }
    }

    private static string ParameterName(int index) => "p" + index.ToString(CultureInfo.InvariantCulture);

    private static SqlParameter ToParameter(string name, object? value)
    {
        var parameter = new SqlParameter { Name = name };
        switch (value)
        {
            case null:
                parameter.Value = new Field { IsNull = true };
                break;
            case string s:
                parameter.Value = new Field { StringValue = s };
                break;
            case bool b:
                parameter.Value = new Field { BooleanValue = b };
                break;
            case byte or short or int or long:
                parameter.Value = new Field { LongValue = Convert.ToInt64(value, CultureInfo.InvariantCulture) };
                break;
            case decimal d:
                parameter.Value = new Field { StringValue = d.ToString(CultureInfo.InvariantCulture) };
                parameter.TypeHint = TypeHint.DECIMAL;
                break;
            case double d:
                parameter.Value = new Field { DoubleValue = d };
                break;
            case DateOnly d:
                parameter.Value = new Field { StringValue = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) };
                parameter.TypeHint = TypeHint.DATE;
                break;
            case DateTime dt:
                parameter.Value = new Field { StringValue = dt.ToString("yyyy-MM-dd HH:mm:ss.FFF", CultureInfo.InvariantCulture) };
                parameter.TypeHint = TypeHint.TIMESTAMP;
                break;
            case Guid g:
                parameter.Value = new Field { StringValue = g.ToString("D") };
                break;
            case byte[] bytes:
                parameter.Value = new Field { BlobValue = new MemoryStream(bytes, writable: false) };
                break;
            default:
                throw new ArgumentException($"Unsupported SQL parameter type {value.GetType().Name}.", nameof(value));
        }

        return parameter;
    }

    private static object? FromField(Field field) => field switch
    {
        { IsNull: true } => null,
        { LongValue: { } l } => l,
        { StringValue: { } s } => s,
        { BooleanValue: { } b } => b,
        { DoubleValue: { } d } => d,
        { BlobValue: { } blob } => blob.ToArray(),
        _ => null,
    };
}
