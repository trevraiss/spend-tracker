// SPDX-License-Identifier: AGPL-3.0-only

using System.Text;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Domain.Tests;

public sealed class FormatDetectorTests
{
    [Fact]
    public void AustralianFileWithoutAHeader()
    {
        var (detected, lines) = DetectAndRead(Samples.AustralianNoHeader);
        Assert.Empty(detected.ColumnNames);
        Assert.False(detected.DayAndMonthUnclear);
        Assert.Equal(
            [
                new StatementTransaction(1, new DateOnly(2026, 1, 28), "CORNER GROCER SYDNEY", -54.20m, null, 1945.80m, null),
                new StatementTransaction(2, new DateOnly(2026, 1, 27), "RENT", -1200m, null, 2000m, null),
                new StatementTransaction(3, new DateOnly(2026, 1, 26), "SALARY EXAMPLE PTY LTD", 3200m, null, 3200m, null),
            ],
            lines);
    }

    [Fact]
    public void AustralianFileWithDebitAndCreditColumns()
    {
        var (detected, lines) = DetectAndRead(Samples.AustralianDebitCredit);
        Assert.Equal(["Date", "Description", "Debit", "Credit", "Balance"], detected.ColumnNames);
        Assert.Equal(new DebitAndCredit(2, 3), detected.Format!.Columns.Amount);
        Assert.Equal(
            [
                new StatementTransaction(2, new DateOnly(2026, 1, 28), "CAFE, NEWTOWN", -12.50m, null, 987.50m, null),
                new StatementTransaction(3, new DateOnly(2026, 1, 26), "SALARY", 1000m, null, 1000m, null),
            ],
            lines);
    }

    [Theory]
    [InlineData("utf-8")]
    [InlineData("windows-1252")]
    public void GermanFileWithTitlesAboveTheHeader(string encoding)
    {
        var (detected, lines) = DetectAndRead(Samples.German, encoding);
        Assert.Equal((encoding, ';', 3), (detected.Encoding, detected.Delimiter, detected.SkipLines));
        Assert.Equal(
            [
                new StatementTransaction(5, new DateOnly(2026, 1, 31), "Bäckerei Muster Brot; Brötchen", -1234.56m, "EUR", null, null),
                new StatementTransaction(6, new DateOnly(2026, 1, 13), "Muster GmbH Gehalt", 2500m, "EUR", null, null),
            ],
            lines);
    }

    [Fact]
    public void BalticFileWithAnIndicatorColumn()
    {
        var (detected, lines) = DetectAndRead(Samples.Baltic);
        Assert.Equal(new AmountWithIndicator(3, 5, "D", "K"), detected.Format!.Columns.Amount);
        Assert.Equal(
            [
                new StatementTransaction(2, new DateOnly(2026, 1, 31), "Näidis OÜ Lõuna", -9.90m, "EUR", 90.10m, null),
                new StatementTransaction(3, new DateOnly(2026, 1, 13), "Tööandja AS Palk", 100m, "EUR", 100m, null),
            ],
            lines);
    }

    [Fact]
    public void SeparateMoneyOutAndMoneyInWithoutAHeader()
    {
        var (detected, _) = DetectAndRead("31/01/2026,Shop,5.00,,95.00\n30/01/2026,Pay,,100.00,100.00\n");
        Assert.Equal(new DebitAndCredit(2, 3), detected.Format!.Columns.Amount);
    }

    [Fact]
    public void DoesNotTakeAnAccountNumberForTheAmount()
    {
        var (detected, _) = DetectAndRead("Account,Date,Narrative,Amount\n123456789,31/01/2026,Shop,-5\n123456789,30/01/2026,Pay,100\n");
        Assert.Equal(new SignedAmount(3), detected.Format!.Columns.Amount);
    }

    [Theory]
    [InlineData("01/02/2026", "d/M/yyyy", true)]
    [InlineData("31/01/2026", "d/M/yyyy", false)]
    [InlineData("01/31/2026", "M/d/yyyy", false)]
    [InlineData("01.02.2026", "d.M.yyyy", false)]
    public void SaysWhenDayAndMonthAreUnclear(string date, string format, bool unclear)
    {
        var detected = FormatDetector.Detect(Samples.Utf8($"Date,Description,Amount\n{date},Shop,-5.00\n"));
        Assert.Equal((format, unclear), (detected.Format!.DateFormat, detected.DayAndMonthUnclear));
    }

    [Fact]
    public void ShowsTheColumnsWhenItCannotSuggestAFormat()
    {
        var detected = FormatDetector.Detect(Samples.Utf8($"Colour,Size\nred,{new string('x', 300)}\n"));
        Assert.Null(detected.Format);
        Assert.Equal(["Colour", "Size"], detected.ColumnNames);
        Assert.Equal(["red", new string('x', 200) + "…"], Assert.Single(detected.SampleRows));
    }

    [Theory]
    [InlineData("")]
    [InlineData("hello")]
    [InlineData("PK\u0003\u0004\0\0")]
    public void RefusesFilesThatAreNotCsv(string text) =>
        Assert.Throws<StatementFileException>(() => FormatDetector.Detect(Samples.Utf8(text)));

    [Fact]
    public void RefusesUtf16() =>
        Assert.Throws<StatementFileException>(() => FormatDetector.Detect(Encoding.Unicode.GetBytes(Samples.German)));

    [Fact]
    public void RefusesAFileOver10MB() =>
        Assert.Throws<StatementFileException>(() => FormatDetector.Detect(new byte[StatementReader.MaximumBytes + 1]));

    private static (DetectedFormat Detected, List<StatementLine> Lines) DetectAndRead(string text, string encoding = "utf-8")
    {
        var file = ImportFormat.GetEncoding(encoding).GetBytes(text);
        var detected = FormatDetector.Detect(file);
        Assert.NotNull(detected.Format);
        using var stream = new MemoryStream(file);
        return (detected, [.. StatementReader.Read(stream, detected.Format)]);
    }
}
