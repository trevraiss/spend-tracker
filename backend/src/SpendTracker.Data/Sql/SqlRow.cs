// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;

namespace SpendTracker.Data;

/// <summary>
/// One result row. Executors return slightly different CLR types for the same column (the Data API returns
/// DECIMAL and DATE values as strings), so the getters convert explicitly and culture-free.
/// </summary>
public sealed class SqlRow
{
    private static readonly string[] DateTimeFormats =
        ["yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm:ss.FFFFFF", "yyyy-MM-dd'T'HH:mm:ss.FFFFFF"];

    private readonly IReadOnlyDictionary<string, int> _ordinals;
    private readonly object?[] _values;

    internal SqlRow(IReadOnlyDictionary<string, int> ordinals, object?[] values)
    {
        _ordinals = ordinals;
        _values = values;
    }

    public bool IsNull(string column) => Get(column) is null;

    public string GetString(string column) => GetStringOrNull(column) ?? throw NullColumn(column);

    public string? GetStringOrNull(string column) => Get(column) switch
    {
        null => null,
        string s => s,
        var other => Convert.ToString(other, CultureInfo.InvariantCulture),
    };

    public long GetInt64(string column) => Get(column) switch
    {
        null => throw NullColumn(column),
        long l => l,
        int i => i,
        short s => s,
        byte b => b,
        sbyte sb => sb,
        uint ui => ui,
        ulong ul => checked((long)ul),
        string s => long.Parse(s, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture),
        var other => throw WrongType(column, other),
    };

    public decimal GetDecimal(string column) => Get(column) switch
    {
        null => throw NullColumn(column),
        decimal d => d,
        long l => l,
        int i => i,
        string s => decimal.Parse(s, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture),
        var other => throw WrongType(column, other),
    };

    public bool GetBoolean(string column) => Get(column) switch
    {
        null => throw NullColumn(column),
        bool b => b,
        long l => l != 0,
        int i => i != 0,
        sbyte sb => sb != 0,
        byte b => b != 0,
        var other => throw WrongType(column, other),
    };

    public DateOnly GetDate(string column) => Get(column) switch
    {
        null => throw NullColumn(column),
        DateOnly d => d,
        DateTime dt => DateOnly.FromDateTime(dt),
        string s => DateOnly.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture),
        var other => throw WrongType(column, other),
    };

    public DateTime GetDateTimeUtc(string column) => Get(column) switch
    {
        null => throw NullColumn(column),
        DateTime dt => DateTime.SpecifyKind(dt, DateTimeKind.Utc),
        string s => DateTime.ParseExact(s, DateTimeFormats, CultureInfo.InvariantCulture,
            DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal),
        var other => throw WrongType(column, other),
    };

    private object? Get(string column) => _ordinals.TryGetValue(column, out var ordinal)
        ? _values[ordinal]
        : throw new KeyNotFoundException($"Column '{column}' isn't in the result.");

    private static InvalidOperationException NullColumn(string column) => new($"Column '{column}' is NULL.");

    private static InvalidCastException WrongType(string column, object value) =>
        new($"Column '{column}' has unexpected type {value.GetType().Name}.");
}
