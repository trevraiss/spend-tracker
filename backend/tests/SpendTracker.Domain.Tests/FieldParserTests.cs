// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Domain.Tests;

public sealed class FieldParserTests
{
    [Theory]
    [InlineData("12.50", '.', ',', "12.50")]
    [InlineData("-1,234.56", '.', ',', "-1234.56")]
    [InlineData("+$1,234,567.89", '.', ',', "1234567.89")]
    [InlineData("-$5", '.', null, "-5")]
    [InlineData("$-5", '.', null, "-5")]
    [InlineData("(12.50)", '.', ',', "-12.50")]
    [InlineData("12.50-", '.', ',', "-12.50")]
    [InlineData("1.234,56", ',', '.', "1234.56")]
    [InlineData("−1 234,56 €", ',', ' ', "-1234.56")]
    [InlineData("1\u00A0234,56", ',', ' ', "1234.56")]
    [InlineData("1\u202F234,56", ',', ' ', "1234.56")]
    [InlineData("1'234.56", '.', '\'', "1234.56")]
    [InlineData("1234.56", '.', ',', "1234.56")]
    [InlineData("0.1234", '.', ',', "0.1234")]
    [InlineData("999999999999999.9999", '.', ',', "999999999999999.9999")]
    public void ReadsAmounts(string text, char decimalSeparator, char? thousandsSeparator, string expected)
    {
        Assert.True(FieldParser.TryParseAmount(text, decimalSeparator, thousandsSeparator, out var amount));
        Assert.Equal(decimal.Parse(expected, CultureInfo.InvariantCulture), amount);
    }

    [Theory]
    [InlineData("")]
    [InlineData("-")]
    [InlineData("()")]
    [InlineData("12,50")] // A decimal comma must not be read as 1250.
    [InlineData("1,23,456.00")]
    [InlineData("1234,567.00")]
    [InlineData(",123.00")]
    [InlineData("1,234,")]
    [InlineData("12.")]
    [InlineData(".50")]
    [InlineData("1.2.3")]
    [InlineData("--5")]
    [InlineData("-5-")]
    [InlineData("(-5)")]
    [InlineData("$5$")]
    [InlineData("1e5")]
    [InlineData("0x1F")]
    [InlineData("NaN")]
    [InlineData("١٢")]
    [InlineData("0.12345")]
    [InlineData("1000000000000000")]
    public void RefusesDoubtfulAmounts(string text) =>
        Assert.False(FieldParser.TryParseAmount(text, '.', ',', out _));

    [Theory]
    [InlineData("31/01/2026", "d/M/yyyy")]
    [InlineData("31/1/2026", "d/M/yyyy")]
    [InlineData("31/01/2026 10:15", "d/M/yyyy")]
    [InlineData("31/01/2026 10:15:30 PM", "d/M/yyyy")]
    [InlineData("31.01.2026", "d.M.yyyy")]
    [InlineData("2026-01-31", "yyyy-M-d")]
    [InlineData("2026-01-31T10:15:00Z", "yyyy-M-d")]
    [InlineData("20260131", "yyyyMMdd")]
    [InlineData("31 Jan 2026", "d MMM yyyy")]
    [InlineData("31 Jan 2026 10:15", "d MMM yyyy")]
    [InlineData("31/01/26", "d/M/yy")]
    [InlineData("01/31/2026", "M/d/yyyy")]
    public void ReadsDates(string text, string format)
    {
        Assert.True(FieldParser.TryParseDate(text, format, out var date));
        Assert.Equal(new DateOnly(2026, 1, 31), date);
    }

    [Theory]
    [InlineData("", "d/M/yyyy")]
    [InlineData("31/02/2026", "d/M/yyyy")]
    [InlineData("01/31/2026", "d/M/yyyy")]
    [InlineData("31/01/0026", "d/M/yyyy")]
    [InlineData("31/01/26", "d/M/yyyy")]
    [InlineData("31/01/2026", "d/M/yy")]
    [InlineData("31/01/2026 extra", "d/M/yyyy")]
    public void RefusesOtherDates(string text, string format) =>
        Assert.False(FieldParser.TryParseDate(text, format, out _));
}
