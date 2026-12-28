// SPDX-License-Identifier: AGPL-3.0-only

// This file and MySqlConnectorSqlExecutor.cs are the only places allowed to hand SQL text to a driver.
// SecurityTests fails if RS0030 is suppressed anywhere else (SEC-3).
#pragma warning disable RS0030

using System.Globalization;
using Amazon.RDSDataService;
using Amazon.RDSDataService.Model;

namespace SpendTracker.Data;

/// <summary>Where the Data API should send statements.</summary>
public sealed record DataApiOptions(string ResourceArn, string SecretArn, string Database);

/// <summary>Runs statements through the RDS Data API (production). Every value is sent as a typed parameter.</summary>
public sealed class DataApiSqlExecutor(IAmazonRDSDataService client, DataApiOptions options) : ISqlExecutor
{
    public async Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default)
    {
        var response = await SendAsync(sql, includeMetadata: false, cancellationToken).ConfigureAwait(false);
        return response.NumberOfRecordsUpdated ?? 0;
    }

    public async Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default)
    {
        var response = await SendAsync(sql, includeMetadata: true, cancellationToken).ConfigureAwait(false);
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

    private Task<ExecuteStatementResponse> SendAsync(Sql sql, bool includeMetadata, CancellationToken cancellationToken)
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
            Sql = sql.Render(static i => ":" + ParameterName(i)),
            Parameters = parameters,
            IncludeResultMetadata = includeMetadata,
        };

        // TODO(spike S1): retry DatabaseResumingException while an auto-paused cluster resumes.
        return client.ExecuteStatementAsync(request, cancellationToken);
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
