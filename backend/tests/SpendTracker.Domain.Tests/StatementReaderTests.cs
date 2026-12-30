// SPDX-License-Identifier: AGPL-3.0-only

using System.Text;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Domain.Tests;

public sealed class StatementReaderTests
{
    private static readonly ImportFormat Simple = new(
        "utf-8", ',', '"', SkipLines: 0, HasHeader: false, "yyyy-M-d", '.', ',', new ColumnMap(0, [1], new SignedAmount(2)));

    [Fact]
    public void SkipsTheHeaderTitlesAndEmptyRows()
    {
        var format = Simple with { SkipLines = 2, HasHeader = true };
        var lines = Read("My \"account\n\nDate,What,Amount\n\n,,\n2026-01-31,Shop,-5.00\n", format);
        Assert.Equal([new StatementTransaction(6, new DateOnly(2026, 1, 31), "Shop", -5m, null, null, null)], lines);
    }

    [Fact]
    public void ListsBadRowsAndKeepsTheRest()
    {
        var lines = Read("2026-01-31,One,1.00\n31/01/2026,Bad date,1.00\n2026-01-31,Bad amount,abc\n2026-01-31,Short\n2026-01-31,\"Quote\"x,1.00\n2026-01-31,Two,2.00\n");
        Assert.Collection(
            lines,
            l => Assert.IsType<StatementTransaction>(l),
            l => AssertProblem(l, 2, "The date isn't in the chosen format."),
            l => AssertProblem(l, 3, "The amount isn't a number in the chosen format."),
            l => AssertProblem(l, 4, "This row has fewer columns than expected."),
            l => AssertProblem(l, 5, "The quotes in this row don't match up."),
            l => Assert.Equal(6, Assert.IsType<StatementTransaction>(l).Line));
    }

    [Fact]
    public void SaysWhenAnUnclosedQuoteHidesTheRestOfTheFile()
    {
        var lines = Read("2026-01-31,One,1.00\n2026-01-31,\"Two,1.00\n2026-01-31,Three,1.00\n");
        Assert.Equal(2, lines.Count);
        AssertProblem(lines[1], 2, "A quote opens in this row and never closes, so this row and everything after it couldn't be read.");
    }

    [Fact]
    public void KeepsAQuoteInsideOrdinaryText() =>
        Assert.Equal("5\" PIPE", Transaction("2026-01-31,5\" PIPE,1.00\n").Description);

    [Fact]
    public void TidiesDescriptions()
    {
        Assert.Equal("Two lines \"quoted\"", Transaction("2026-01-31,\"  Two\r\n lines\t\t\"\"quoted\"\" \",1.00").Description);
        Assert.Equal("(no description)", Transaction("2026-01-31, ,1.00").Description);
        var joined = Simple with { Columns = new ColumnMap(0, [3, 1], new SignedAmount(2)) };
        Assert.Equal("Payee Details", Transaction("2026-01-31,Details,1.00,Payee", joined).Description);
    }

    [Theory]
    [InlineData("5.00,", "-5.00")]
    [InlineData("-5.00,", "-5.00")]
    [InlineData(",7.00", "7.00")]
    [InlineData("5.00,0.00", "-5.00")]
    [InlineData("0.00,7.00", "7.00")]
    [InlineData("5.00,7.00", null)]
    [InlineData(",", null)]
    [InlineData("x,", null)]
    public void ReadsDebitAndCreditColumns(string cells, string? expected) =>
        AssertAmount($"2026-01-31,Shop,{cells}", new DebitAndCredit(2, 3), expected);

    [Theory]
    [InlineData("5.00,D", "-5.00")]
    [InlineData("5.00, d ", "-5.00")]
    [InlineData("5.00,K", "5.00")]
    [InlineData("5.00,X", null)]
    [InlineData("5.00,", null)]
    public void ReadsAnIndicatorColumn(string cells, string? expected) =>
        AssertAmount($"2026-01-31,Shop,{cells}", new AmountWithIndicator(2, 3, "D", "K"), expected);

    [Fact]
    public void InvertsAmounts() => AssertAmount("2026-01-31,Shop,5.00,", new SignedAmount(2, Invert: true), "-5.00");

    [Fact]
    public void ReadsTheOptionalColumns()
    {
        var format = Simple with { Columns = new ColumnMap(0, [1], new SignedAmount(2), Currency: 3, Balance: 4, Reference: 5) };
        var full = Transaction("2026-01-31,Shop,1.00,eur,\"1,000.00\", R1 ", format);
        Assert.Equal(("EUR", 1000m, "R1"), (full.Currency, full.Balance, full.Reference));
        var blank = Transaction("2026-01-31,Shop,1.00,EUR,,", format);
        Assert.Equal((null, null), (blank.Balance, blank.Reference));
        AssertProblem(Assert.Single(Read("2026-01-31,Shop,1.00,euro,,", format)), 1, "The currency isn't a three-letter code.");
        AssertProblem(Assert.Single(Read("2026-01-31,Shop,1.00,EUR,x,", format)), 1, "The balance isn't a number in the chosen format.");
    }

    [Theory]
    [InlineData("windows-1252", "Café €5")]
    [InlineData("iso-8859-15", "Café €5")]
    [InlineData("iso-8859-1", "Käsefüße")]
    [InlineData("windows-1257", "Šiauliai Õun")]
    [InlineData("iso-8859-13", "Šiauliai Õun")]
    [InlineData("iso-8859-4", "Šiauliai Õun")]
    [InlineData("utf-8", "Šiauliai €5 🛒")]
    public void ReadsEachEncoding(string encoding, string description)
    {
        var bytes = ImportFormat.GetEncoding(encoding).GetBytes($"2026-01-31,{description},1.00\n");
        var line = Assert.Single(Read(bytes, Simple with { Encoding = encoding }));
        Assert.Equal(description, Assert.IsType<StatementTransaction>(line).Description);
    }

    [Fact]
    public void EveryListedEncodingCanBeUsed() =>
        Assert.All(ImportFormat.Encodings, e => Assert.NotNull(ImportFormat.GetEncoding(e)));

    [Fact]
    public void ReportsTheWrongEncodingInsteadOfImportingBrokenText()
    {
        var line = Assert.Single(Read(Encoding.Latin1.GetBytes("2026-01-31,Café,1.00\n"), Simple));
        AssertProblem(line, 1, "This row has characters that don't fit the chosen text encoding.");
    }

    [Fact]
    public void IgnoresAByteOrderMark() =>
        Assert.IsType<StatementTransaction>(Assert.Single(Read([0xEF, 0xBB, 0xBF, .. Samples.Utf8("2026-01-31,Shop,1.00")], Simple)));

    [Fact]
    public void RefusesAFileOver10MB()
    {
        var row = "2026-01-31," + new string('x', 1000) + ",1.00\n";
        var bytes = Samples.Utf8(string.Concat(Enumerable.Repeat(row, (StatementReader.MaximumBytes / row.Length) + 1)));
        var over = bytes[..(StatementReader.MaximumBytes + 1)];
        AssertRefused("larger than 10 MB", over);
        Assert.NotEmpty(Read(over[..^1], Simple));
    }

    [Fact]
    public void RefusesMoreThan100000Rows()
    {
        var text = string.Concat(Enumerable.Repeat("2026-01-31,Shop,1.00\n", StatementReader.MaximumRows));
        Assert.Equal(StatementReader.MaximumRows, Read(text).Count);
        AssertRefused("more than 100,000 rows", Samples.Utf8(text + "2026-01-31,Shop,1.00\n"));
    }

    [Fact]
    public void RefusesMoreThan50Columns()
    {
        const string row = "2026-01-31,Shop,1.00";
        Assert.IsType<StatementTransaction>(Assert.Single(Read(row + new string(',', 47))));
        AssertRefused("Line 1 has more than 50 columns", Samples.Utf8(row + new string(',', 48)));
    }

    [Fact]
    public void RefusesAValueOver4KB()
    {
        Assert.IsType<StatementTransaction>(Assert.Single(Read($"2026-01-31,{new string('x', 4096)},1.00")));
        AssertRefused("Line 1 has a value longer than 4 KB", Samples.Utf8($"2026-01-31,{new string('x', 4097)},1.00"));
    }

    [Fact]
    public void RefusesAHugeUnclosedQuote() =>
        AssertRefused("far too long", Samples.Utf8("2026-01-31,\"" + new string('x', 5_000_000)));

    [Fact]
    public void RefusesAFormatWithMistakes()
    {
        Assert.Empty(Simple.Problems());
        ImportFormat[] wrong =
        [
            Simple with { Encoding = "utf-7" },
            Simple with { Delimiter = 'x' },
            Simple with { Quote = 'x' },
            Simple with { SkipLines = -1 },
            Simple with { DateFormat = "f" },
            Simple with { DecimalSeparator = ';' },
            Simple with { ThousandsSeparator = '.' },
            Simple with { Columns = Simple.Columns with { Date = 50 } },
            Simple with { Columns = Simple.Columns with { Date = 2 } },
            Simple with { Columns = Simple.Columns with { Description = [] } },
            Simple with { Columns = Simple.Columns with { Description = [1, 1] } },
            Simple with { Columns = Simple.Columns with { Amount = new AmountWithIndicator(2, 3, "D", " ") } },
            Simple with { Columns = Simple.Columns with { Amount = new AmountWithIndicator(2, 3, "D", "d") } },
        ];
        Assert.All(wrong, f =>
        {
            Assert.Single(f.Problems());
            Assert.Throws<ArgumentException>(() => StatementReader.Read(Stream.Null, f));
        });
    }

    private static List<StatementLine> Read(string text, ImportFormat? format = null) => Read(Samples.Utf8(text), format ?? Simple);

    private static List<StatementLine> Read(byte[] file, ImportFormat format)
    {
        using var stream = new MemoryStream(file);
        return [.. StatementReader.Read(stream, format)];
    }

    private static StatementTransaction Transaction(string text, ImportFormat? format = null) =>
        Assert.IsType<StatementTransaction>(Assert.Single(Read(text, format)));

    private static void AssertAmount(string text, AmountColumns columns, string? expected)
    {
        var line = Assert.Single(Read(text, Simple with { Columns = Simple.Columns with { Amount = columns } }));
        var amount = (line as StatementTransaction)?.Amount.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
        Assert.Equal(expected, amount);
    }

    private static void AssertProblem(StatementLine line, long number, string reason) =>
        Assert.Equal(new StatementProblem(number, reason), line);

    private static void AssertRefused(string message, byte[] file) =>
        Assert.Contains(message, Assert.Throws<StatementFileException>(() => Read(file, Simple)).Message, StringComparison.Ordinal);
}
