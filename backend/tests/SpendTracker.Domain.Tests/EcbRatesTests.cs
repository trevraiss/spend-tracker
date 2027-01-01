// SPDX-License-Identifier: AGPL-3.0-only

using System.Text;
using SpendTracker.Domain.ExchangeRates;

namespace SpendTracker.Domain.Tests;

public sealed class EcbRatesTests
{
    private const string TwoDays = """
        <Cube time='2026-12-31'><Cube currency='USD' rate='1.0585'/><Cube currency='IDR' rate='19605.54'/></Cube>
        <Cube time='2026-12-30'><Cube currency='USD' rate='1.0601'/></Cube>
        """;

    [Fact]
    public void Read_ReturnsEveryRate_OldestFirst_WithTheEuro() =>
        Assert.Equal(
            [
                new(new DateOnly(2026, 12, 30), "EUR", 1m),
                new(new DateOnly(2026, 12, 30), "USD", 1.0601m),
                new(new DateOnly(2026, 12, 31), "EUR", 1m),
                new(new DateOnly(2026, 12, 31), "USD", 1.0585m),
                new(new DateOnly(2026, 12, 31), "IDR", 19605.54m),
            ],
            Read(TwoDays));

    [Theory]
    [InlineData("")]
    [InlineData("<Cube time='31/12/2026'><Cube currency='USD' rate='1.0585'/></Cube>")]
    [InlineData("<Cube currency='USD' rate='1.0585'/>")]
    [InlineData("<Cube time='2026-12-31'><Cube currency='usd' rate='1.0585'/></Cube>")]
    [InlineData("<Cube time='2026-12-31'><Cube currency='USD' rate='0'/></Cube>")]
    [InlineData("<Cube time='2026-12-31'><Cube currency='USD' rate='-1'/></Cube>")]
    [InlineData("<Cube time='2026-12-31'><Cube currency='USD' rate='N/A'/></Cube>")]
    [InlineData("<Cube time='2026-12-31'><Cube currency='USD' rate='1,0585'/></Cube>")]
    [InlineData("<Cube time='2026-12-31'><Cube currency='USD' rate='1000000000'/></Cube>")]
    [InlineData("<Cube time='2026-12-31'><Cube currency='USD'/></Cube>")]
    [InlineData("<Cube time='2026-12-31'>")]
    public void Read_RefusesTheWholeFile_IfAnyOfItIsWrong(string days) => Assert.Throws<FormatException>(() => Read(days));

    [Fact]
    public void Read_RefusesADocumentTypeDefinition()
    {
        const string bomb = "<!DOCTYPE x [<!ENTITY a \"aaaaaaaaaa\"><!ENTITY b \"&a;&a;&a;\">]><x>&b;</x>";
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(bomb));
        Assert.Throws<FormatException>(() => EcbRates.Read(stream));
    }

    private static IReadOnlyList<ExchangeRate> Read(string days)
    {
        var file = $"""
            <?xml version="1.0" encoding="UTF-8"?>
            <gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
            <gesmes:subject>Reference rates</gesmes:subject><Cube>{days}</Cube></gesmes:Envelope>
            """;
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(file));
        return EcbRates.Read(stream);
    }
}
