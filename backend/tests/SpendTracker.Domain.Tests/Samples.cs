// SPDX-License-Identifier: AGPL-3.0-only

using System.Text;

namespace SpendTracker.Domain.Tests;

/// <summary>Made-up statements in common Australian and European layouts.</summary>
internal static class Samples
{
    /// <summary>No header, signed amounts with a plus sign, and a balance.</summary>
    public const string AustralianNoHeader = """
        28/01/2026,"-54.20","CORNER GROCER SYDNEY","+1,945.80"
        27/01/2026,"-1,200.00","RENT","+2,000.00"
        26/01/2026,"+3,200.00","SALARY EXAMPLE PTY LTD","+3,200.00"

        """;

    public const string AustralianDebitCredit = """
        Date,Description,Debit,Credit,Balance
        28 Jan 2026,"CAFE, NEWTOWN",12.50,,987.50
        26 Jan 2026,SALARY,,"1,000.00","1,000.00"

        """;

    /// <summary>Titles above the header, semicolons and decimal commas.</summary>
    public const string German = """
        "Kontoauszug";"Girokonto"
        "Zeitraum:";"01.01.2026 - 31.01.2026"

        "Buchungstag";"Wertstellung";"Empfänger";"Verwendungszweck";"Betrag";"Währung"
        "31.01.2026";"01.02.2026";"Bäckerei Muster";"Brot; Brötchen";"-1.234,56";"EUR"
        "13.01.2026";"14.01.2026";"Muster GmbH";"Gehalt";"2.500,00";"EUR"

        """;

    /// <summary>Unsigned amounts with a D or K column.</summary>
    public const string Baltic = """
        Date;Beneficiary;Details;Amount;Currency;Debit/Credit;Balance
        31.01.2026;Näidis OÜ;Lõuna;9,90;EUR;D;90,10
        13.01.2026;Tööandja AS;Palk;100,00;EUR;K;100,00

        """;

    public static IEnumerable<string> All => [AustralianNoHeader, AustralianDebitCredit, German, Baltic];

    public static byte[] Utf8(string text) => Encoding.UTF8.GetBytes(text);
}
