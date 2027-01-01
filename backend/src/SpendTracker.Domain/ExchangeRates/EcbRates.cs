// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Xml;

namespace SpendTracker.Domain.ExchangeRates;

/// <param name="Date">The day the rate is for.</param>
/// <param name="Currency">An ISO 4217 code.</param>
/// <param name="PerEuro">How much of the currency one euro buys.</param>
public sealed record ExchangeRate(DateOnly Date, string Currency, decimal PerEuro);

/// <summary>Reads the European Central Bank's reference rates (ADR-0004).</summary>
public static class EcbRates
{
    private const string Namespace = "http://www.ecb.int/vocabulary/2002-08-01/eurofxref";

    // What the database column holds.
    private const decimal MaximumRate = 999_999_999m;

    /// <summary>Every rate in the file, oldest first, and a rate of 1 for the euro on each day.</summary>
    /// <exception cref="FormatException">The file isn't what the ECB publishes. None of it should be used.</exception>
    public static IReadOnlyList<ExchangeRate> Read(Stream file)
    {
        var rates = new List<ExchangeRate>();
        try
        {
            // No DTDs: the file comes from the internet.
            using var reader = XmlReader.Create(file, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
            DateOnly? day = null;
            while (reader.Read())
            {
                if (reader.NodeType != XmlNodeType.Element || reader.LocalName != "Cube" || reader.NamespaceURI != Namespace)
                {
                    continue;
                }

                if (reader.GetAttribute("time") is { } time)
                {
                    day = DateOnly.ParseExact(time, "yyyy-MM-dd", CultureInfo.InvariantCulture);
                    rates.Add(new ExchangeRate(day.Value, "EUR", 1m));
                }
                else if (reader.GetAttribute("currency") is { } currency)
                {
                    rates.Add(new ExchangeRate(
                        day ?? throw new FormatException("A rate has no date."), Code(currency), Rate(reader.GetAttribute("rate"))));
                }
            }
        }
        catch (XmlException error)
        {
            throw new FormatException("The exchange rates aren't valid XML.", error);
        }

        if (rates.Count == 0)
        {
            throw new FormatException("The file has no exchange rates.");
        }

        return [.. rates.OrderBy(static r => r.Date)];
    }

    private static string Code(string value) =>
        value.Length == 3 && value.All(char.IsAsciiLetterUpper) ? value : throw new FormatException("A currency code isn't valid.");

    private static decimal Rate(string? value) =>
        decimal.TryParse(value, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var rate) && rate is > 0 and <= MaximumRate
            ? rate
            : throw new FormatException("A rate isn't a positive number.");
}
