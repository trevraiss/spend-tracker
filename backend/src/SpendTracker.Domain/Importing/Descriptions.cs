// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.RegularExpressions;

namespace SpendTracker.Domain.Importing;

/// <summary>Compares transaction descriptions without the parts that differ between copies of the same transaction.</summary>
public static partial class Descriptions
{
    /// <summary>transactions.description_norm.</summary>
    public const int MaximumNormalizedLength = 500;

    /// <summary>
    /// Upper case, without card masks, dates, times, reference tokens and long numbers. The dedupe hash is made from this,
    /// so changing it means working out every stored hash again, or files imported earlier would import twice.
    /// </summary>
    public static string Normalize(string description)
    {
        ArgumentNullException.ThrowIfNull(description);
        var upper = Spaces().Replace(description.ToUpperInvariant(), " ").Trim();
        var text = upper;
        foreach (var noise in (Regex[])[CardMask(), Reference(), Date(), Time(), LongNumber()])
        {
            text = noise.Replace(text, " ");
        }

        text = Spaces().Replace(text, " ").Trim();
        // A description that is only a number is all there is to compare.
        return Shorten(text.Any(char.IsLetterOrDigit) ? text : upper, MaximumNormalizedLength);
    }

    /// <summary>From 0 (nothing in common) to 1 (the same): the Dice coefficient of the two texts' three-letter pieces.</summary>
    public static double Similarity(string left, string right)
    {
        if (string.Equals(left, right, StringComparison.Ordinal))
        {
            return 1;
        }

        var (first, second) = (Pieces(left), Pieces(right));
        return 2.0 * first.Count(second.Contains) / (first.Count + second.Count);
    }

    /// <summary>Cuts text to a number of characters without splitting one that takes two UTF-16 units.</summary>
    public static string Shorten(string text, int length) =>
        text.Length <= length ? text : text[..(char.IsHighSurrogate(text[length - 1]) ? length - 1 : length)];

    private static HashSet<string> Pieces(string text)
    {
        // Padding gives short texts some pieces, and gives the start of a text more weight.
        var padded = $"  {text} ";
        return [.. Enumerable.Range(0, padded.Length - 2).Select(i => padded.Substring(i, 3))];
    }

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant)]
    private static partial Regex Spaces();

    /// <summary>1234XXXXXX5678, ****1234 and XX1234.</summary>
    [GeneratedRegex(@"(?<![A-Z0-9])(?:[0-9]{0,6}[X*]{4,}[0-9]{0,4}|[X*]{2,3}[0-9]{4})(?![A-Z0-9])", RegexOptions.CultureInvariant)]
    private static partial Regex CardMask();

    /// <summary>REF: AB123 and RRN 123456. The token must contain a digit, so "REF OFFICE" stays.</summary>
    [GeneratedRegex(@"(?<![A-Z0-9])(?:REF|RRN)[:.]? ?[A-Z]{0,10}[0-9][A-Z0-9]{0,40}(?![A-Z0-9])", RegexOptions.CultureInvariant)]
    private static partial Regex Reference();

    [GeneratedRegex(@"(?<![0-9])(?:[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}([/.-])[0-9]{1,2}\1(?:[0-9]{4}|[0-9]{2}))(?![0-9])", RegexOptions.CultureInvariant)]
    private static partial Regex Date();

    [GeneratedRegex(@"(?<![0-9])[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?(?![0-9])", RegexOptions.CultureInvariant)]
    private static partial Regex Time();

    [GeneratedRegex("[0-9]{5,}", RegexOptions.CultureInvariant)]
    private static partial Regex LongNumber();
}
