// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;

namespace SpendTracker.Domain.Importing;

/// <summary>Reads dates and amounts exactly as a format describes them. Anything doubtful is refused, never guessed.</summary>
internal static class FieldParser
{
    private const int MaximumWholeDigits = 15; // DECIMAL(19,4)
    private const int MaximumDecimals = 4;
    private const string CurrencySymbols = "$€£¥";

    private static readonly DateOnly Earliest = new(1900, 1, 1);

    /// <summary>Reads a date, ignoring a time after it ("31/01/2026 10:15" or "2026-01-31T10:15:00Z").</summary>
    public static bool TryParseDate(string text, string format, out DateOnly date)
    {
        text = text.Trim();
        var colon = text.IndexOf(':', StringComparison.Ordinal);
        if (colon > 0 && text.LastIndexOfAny([' ', 'T'], colon) is > 0 and var end)
        {
            text = text[..end].TrimEnd();
        }

        return DateOnly.TryParseExact(text, format, CultureInfo.InvariantCulture, DateTimeStyles.None, out date) && date >= Earliest;
    }

    /// <summary>
    /// Reads an amount with an optional currency symbol. The sign can come first or last, or be shown with brackets.
    /// Thousands separators must be in the right places, so "1,5" isn't read as 15.
    /// </summary>
    public static bool TryParseAmount(string text, char decimalSeparator, char? thousandsSeparator, out decimal amount)
    {
        amount = 0;
        var rest = text.AsSpan().Trim();
        var negative = false;
        if (rest.Length > 2 && rest[0] == '(' && rest[^1] == ')')
        {
            negative = true;
            rest = rest[1..^1].Trim();
        }

        var signs = negative ? 1 : 0;
        var symbols = 0;
        while (rest.Length > 0 && (TakeSign(rest[0]) || TakeSymbol(rest[0])))
        {
            rest = rest[1..].TrimStart();
        }

        while (rest.Length > 0 && (TakeSign(rest[^1]) || TakeSymbol(rest[^1])))
        {
            rest = rest[..^1].TrimEnd();
        }

        if (signs > 1 || symbols > 1 || rest.IsEmpty)
        {
            return false;
        }

        var point = rest.LastIndexOf(decimalSeparator);
        var whole = point < 0 ? rest : rest[..point];
        var decimals = point < 0 ? [] : rest[(point + 1)..];
        if (decimals.Length > MaximumDecimals || (point >= 0 && decimals.IsEmpty) || !AllDigits(decimals))
        {
            return false;
        }

        Span<char> digits = stackalloc char[MaximumWholeDigits + 1 + MaximumDecimals];
        var length = 0;
        var sinceSeparator = 0;
        var separated = false;
        foreach (var c in whole)
        {
            if (char.IsAsciiDigit(c))
            {
                if (length == MaximumWholeDigits)
                {
                    return false;
                }

                digits[length++] = c;
                sinceSeparator++;
            }
            else if (IsThousandsSeparator(c) && (separated ? sinceSeparator == 3 : sinceSeparator is >= 1 and <= 3))
            {
                separated = true;
                sinceSeparator = 0;
            }
            else
            {
                return false;
            }
        }

        if (length == 0 || (separated && sinceSeparator != 3))
        {
            return false;
        }

        digits[length++] = '.';
        decimals.CopyTo(digits[length..]);
        amount = decimal.Parse(digits[..(length + decimals.Length)], NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture);
        amount = negative ? -amount : amount;
        return true;

        bool TakeSign(char c)
        {
            if (c is not ('-' or '\u2212' or '+'))
            {
                return false;
            }

            negative |= c != '+';
            signs++;
            return true;
        }

        bool TakeSymbol(char c)
        {
            if (!CurrencySymbols.Contains(c, StringComparison.Ordinal))
            {
                return false;
            }

            symbols++;
            return true;
        }

        bool IsThousandsSeparator(char c) =>
            thousandsSeparator == ' ' ? c is ' ' or '\u00A0' or '\u202F' : c == thousandsSeparator;
    }

    private static bool AllDigits(ReadOnlySpan<char> text)
    {
        foreach (var c in text)
        {
            if (!char.IsAsciiDigit(c))
            {
                return false;
            }
        }

        return true;
    }
}
