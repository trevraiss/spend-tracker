// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;

namespace SpendTracker.Data.Tests;

/// <summary>Both executors' value shapes (native MySQL types and Data API strings) map to the same results.</summary>
public sealed class SqlRowTests
{
    private static SqlRow Row(params (string Column, object? Value)[] cells) => new(
        cells.Select(static (c, i) => (c.Column, i)).ToDictionary(static x => x.Column, static x => x.i, StringComparer.OrdinalIgnoreCase),
        [.. cells.Select(static c => c.Value)]);

    [Fact]
    public void Decimal_FromDataApiString_IsCultureFree()
    {
        Assert.Equal(-1234.5678m, Row(("amount", "-1234.5678")).GetDecimal("amount"));
    }

    [Theory]
    [InlineData("1,234.50")]
    [InlineData("1.234,50")]
    [InlineData("1e3")]
    public void Decimal_RejectsGroupedOrExponentStrings(string value)
    {
        Assert.Throws<FormatException>(() => Row(("amount", value)).GetDecimal("amount"));
    }

    [Fact]
    public void Date_FromDataApiString_AndFromMySqlDateTime_Agree()
    {
        var expected = new DateOnly(2026, 2, 28);
        Assert.Equal(expected, Row(("d", "2026-02-28")).GetDate("d"));
        Assert.Equal(expected, Row(("d", new DateTime(2026, 2, 28))).GetDate("d"));
    }

    [Theory]
    [InlineData("2026-12-29 10:11:12")]
    [InlineData("2026-12-29 10:11:12.000")]
    public void DateTime_FromDataApiString_IsUtc(string value)
    {
        var parsed = Row(("at", value)).GetDateTimeUtc("at");
        Assert.Equal(new DateTime(2026, 12, 29, 10, 11, 12, DateTimeKind.Utc), parsed);
        Assert.Equal(DateTimeKind.Utc, parsed.Kind);
    }

    [Fact]
    public void Int64_FromUnsignedMySqlValue()
    {
        Assert.Equal(42L, Row(("id", 42UL)).GetInt64("id"));
    }

    [Fact]
    public void Columns_AreCaseInsensitive_AndMissingColumnsThrow()
    {
        var row = Row(("Email", "a@example.test"));
        Assert.Equal("a@example.test", row.GetString("email"));
        Assert.Throws<KeyNotFoundException>(() => row.GetString("missing"));
    }

    [Fact]
    public void NullValues_ThrowFromNonNullableGetters()
    {
        var row = Row(("display_name", null));
        Assert.True(row.IsNull("display_name"));
        Assert.Null(row.GetStringOrNull("display_name"));
        Assert.Throws<InvalidOperationException>(() => row.GetString("display_name"));
    }
}
