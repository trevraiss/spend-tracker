// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Unicode;

namespace SpendTracker.Domain.Importing;

/// <summary>What a file looks like, for the admin to check before importing.</summary>
/// <param name="Encoding">One of <see cref="ImportFormat.Encodings"/>.</param>
/// <param name="Delimiter">One of <see cref="ImportFormat.Delimiters"/>.</param>
/// <param name="SkipLines">Lines before the header, or before the data if there's no header.</param>
/// <param name="ColumnNames">From the header. Empty if there isn't one. Untrusted text.</param>
/// <param name="SampleRows">The first few rows after the header, with long values cut short. Untrusted text.</param>
/// <param name="Format">A suggested format, or null if the date, description or amount wasn't found.</param>
/// <param name="DayAndMonthUnclear">Every date seen would also be valid with the day and month swapped.</param>
public sealed record DetectedFormat(
    string Encoding,
    char Delimiter,
    int SkipLines,
    IReadOnlyList<string> ColumnNames,
    IReadOnlyList<IReadOnlyList<string>> SampleRows,
    ImportFormat? Format,
    bool DayAndMonthUnclear);

/// <summary>Suggests how to read a file from a bank that hasn't been imported before.</summary>
public static class FormatDetector
{
    private const char Quote = '"';
    private const int RowsToExamine = 200;
    private const int RowsToShow = 10;
    private const int CharactersToShow = 200;

    /// <summary>Ties go to the earlier one.</summary>
    private static readonly (char Decimal, char Thousands)[] PointFirst = [('.', ','), ('.', ' '), ('.', '\''), (',', '.'), (',', ' ')];
    private static readonly (char Decimal, char Thousands)[] CommaFirst = [(',', '.'), (',', ' '), ('.', ','), ('.', ' '), ('.', '\'')];

    private static readonly (string Debit, string Credit)[] Indicators =
        [("D", "C"), ("D", "K"), ("DR", "CR"), ("DEBIT", "CREDIT"), ("DBIT", "CRDT"), ("AF", "BIJ"), ("S", "H")];

    // Parts of column names, in English and some common European languages.
    private static readonly string[] AmountWords = ["amount", "betrag", "umsatz", "montant", "bedrag", "importe", "importo", "summa", "belopp", "beløp", "beløb", "kwota"];
    private static readonly string[] DebitWords = ["debit", "withdraw", "money out", "paid out", "soll", "débit"];
    private static readonly string[] CreditWords = ["credit", "deposit", "money in", "paid in", "haben", "crédit"];
    private static readonly string[] BalanceWords = ["balance", "saldo", "solde", "jääk"];
    private static readonly string[] CurrencyWords = ["currency", "währung", "devise", "valuta", "valuuta", "divisa", "moneda", "waluta"];
    private static readonly string[] ReferenceWords = ["reference", "referenz", "référence", "transaction id", "archiv", "arhiveerimis"];
    private static readonly string[] PayeeWords = ["payee", "merchant", "beneficiary", "counterparty", "empfänger", "begünstigter", "saaja", "naam"];
    private static readonly string[] DescriptionWords = ["description", "narrative", "details", "particulars", "memo", "verwendungszweck", "buchungstext", "libellé", "omschrijving", "concepto", "descrizione", "selgitus", "text"];
    private static readonly string[] ValueDateWords = ["value", "valuta", "wert", "valeur", "väärtus"];
    private static readonly string[] CommonCurrencies = ["AUD", "NZD", "EUR", "GBP", "USD", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK"];

    /// <exception cref="StatementFileException">It isn't a CSV file, or it's over a limit in the part examined.</exception>
    public static DetectedFormat Detect(byte[] file)
    {
        ArgumentNullException.ThrowIfNull(file);
        if (file.Length > StatementReader.MaximumBytes)
        {
            throw new StatementFileException("The file is larger than 10 MB. Split it into smaller files.");
        }

        // Also catches UTF-16 and spreadsheets saved with the wrong extension.
        if (file.AsSpan().Contains((byte)0))
        {
            throw new StatementFileException("This isn't a plain CSV file. If it came from a spreadsheet, save it as \"CSV UTF-8\".");
        }

        // Text in an older encoding is almost never valid UTF-8 by chance. The older ones can't be told apart, so this
        // suggests the most common, and the admin can change it.
        var encoding = Utf8.IsValid(file) ? "utf-8" : "windows-1252";
        Candidate? best = null;
        StatementFileException? failure = null;
        foreach (var delimiter in ImportFormat.Delimiters)
        {
            try
            {
                var candidate = Examine(file, encoding, delimiter);
                if (candidate is not null && (best is null || candidate.Rank.CompareTo(best.Rank) > 0))
                {
                    best = candidate;
                }
            }
            catch (StatementFileException e)
            {
                // The wrong separator can make values too long, so only report this if no separator works.
                failure ??= e;
            }
        }

        return best?.Result ?? throw failure ?? new StatementFileException("No columns were found. Check that this is a CSV file.");
    }

    private sealed record Candidate(DetectedFormat Result, (bool Complete, int Rows, int Columns) Rank);

    private static Candidate? Examine(byte[] file, string encoding, char delimiter)
    {
        using var stream = new MemoryStream(file, writable: false);
        var records = StatementReader.ReadRecords(stream, encoding, delimiter, Quote, skipLines: 0).Take(RowsToExamine).ToList();

        // Titles above the table and totals below it usually have fewer columns than the table itself.
        var width = records.GroupBy(static r => r.Fields.Length)
            .Where(static g => g.Key > 1)
            .OrderByDescending(static g => g.Count()).ThenByDescending(static g => g.Key)
            .FirstOrDefault()?.Key;
        if (width is null)
        {
            return null;
        }

        var table = records.Where(r => r.Fields.Length == width).ToList();
        var first = table[0].Fields;
        var skipLines = (int)table[0].Line - 1;

        // A header has no digits-only, date or amount cells. Data always has at least a date and an amount.
        var hasHeader = !Array.Exists(first, static c => IsDate(c) || IsNumber(c));
        var rows = table.Skip(hasHeader ? 1 : 0).Select(static r => r.Fields).ToList();
        var names = hasHeader ? first : [];
        var (format, unclear) = rows.Count == 0
            ? (null, false)
            : new Columns(names, rows, width.Value).Suggest(encoding, delimiter, skipLines, hasHeader);
        if (format is not null && format.Problems().Count > 0)
        {
            format = null;
        }

        var sample = rows.Take(RowsToShow).Select(static r => (IReadOnlyList<string>)[.. r.Select(Shorten)]).ToList();
        return new Candidate(
            new DetectedFormat(encoding, delimiter, skipLines, [.. names.Select(Shorten)], sample, format, unclear),
            (format is not null, table.Count, width.Value));
    }

    private static string Shorten(string text) => text.Length <= CharactersToShow ? text : text[..CharactersToShow] + "…";

    private static bool IsDate(string cell) => ImportFormat.DateFormats.Any(f => FieldParser.TryParseDate(cell, f, out _));

    private static bool IsNumber(string cell) => Array.Exists(PointFirst, n => FieldParser.TryParseAmount(cell, n.Decimal, n.Thousands, out _));

    /// <summary>Works out what each column holds, from its name if there is one and otherwise from its values.</summary>
    private sealed class Columns(string[] names, List<string[]> rows, int width)
    {
        private readonly HashSet<int> _used = [];

        public (ImportFormat? Format, bool DayAndMonthUnclear) Suggest(string encoding, char delimiter, int skipLines, bool hasHeader)
        {
            var dates = Enumerable.Range(0, width)
                .Select(c => (Column: c, Format: BestDateFormat(c)))
                .Where(static d => d.Format is not null)
                .ToList();
            if (dates.Count == 0)
            {
                return (null, false);
            }

            // Prefer the date of the purchase to the date the bank settled it.
            var date = dates.Find(d => !NameHas(d.Column, ValueDateWords));
            date = date.Format is null ? dates[0] : date;
            _used.UnionWith(dates.Select(static d => d.Column));

            var numbers = (delimiter == ';' ? CommaFirst : PointFirst).MaxBy(CountNumbers);
            var numeric = Enumerable.Range(0, width).Where(c => !_used.Contains(c) && MostlyMatches(c, cell => IsAmount(cell, numbers))).ToList();
            int? balance = Named(BalanceWords, numeric.Contains);
            Use(balance);
            var amount = FindAmount(numeric, numbers, hasHeader);
            if (amount is null)
            {
                return (null, false);
            }

            // Without names, a second column of decimals after the amount is nearly always the balance.
            if (!hasHeader && balance is null && amount is SignedAmount signed)
            {
                balance = numeric.Where(c => !_used.Contains(c) && c > signed.Column && HasDecimals(c, numbers.Decimal)).Cast<int?>().FirstOrDefault();
                Use(balance);
            }

            var currency = Named(CurrencyWords, IsCurrency) ?? (hasHeader ? null : First(IsCommonCurrency));
            Use(currency);
            var reference = Named(ReferenceWords, HasValues);
            Use(reference);
            var description = FindDescription(numeric);
            if (description.Length == 0)
            {
                return (null, false);
            }

            var columns = new ColumnMap(date.Column, description, amount, currency, balance, reference);
            var format = new ImportFormat(encoding, delimiter, Quote, skipLines, hasHeader, date.Format!, numbers.Decimal, numbers.Thousands, columns);
            return (format, IsDayAndMonthUnclear(date.Column, date.Format!));
        }

        private AmountColumns? FindAmount(List<int> numeric, (char Decimal, char Thousands) numbers, bool hasHeader)
        {
            // One of the pair may be empty in the whole sample, such as when no money came in.
            bool CanHoldAmounts(int c) => numeric.Contains(c) || !HasValues(c);
            var debit = Named(DebitWords, CanHoldAmounts);
            var credit = Named(CreditWords, c => c != debit && CanHoldAmounts(c));
            if (debit is { } d && credit is { } k && (numeric.Contains(d) || numeric.Contains(k)))
            {
                Use(d);
                Use(k);
                return new DebitAndCredit(d, k);
            }

            var free = numeric.Where(c => !_used.Contains(c)).ToList();
            var withDecimals = free.Where(c => HasDecimals(c, numbers.Decimal)).ToList();
            if (!hasHeader && withDecimals.Count >= 2 && NeverBothFilled(withDecimals[0], withDecimals[1]))
            {
                Use(withDecimals[0]);
                Use(withDecimals[1]);
                return new DebitAndCredit(withDecimals[0], withDecimals[1]);
            }

            // Whole numbers could be account or card numbers, so they're only a last resort when nothing else fits.
            var column = Named(AmountWords, free.Contains)
                ?? withDecimals.Cast<int?>().FirstOrDefault()
                ?? (free.Count == 1 ? free[0] : null);
            if (column is not { } a)
            {
                return null;
            }

            Use(a);
            var anyNegative = rows.Exists(r => FieldParser.TryParseAmount(r[a], numbers.Decimal, numbers.Thousands, out var value) && value < 0);
            if (!anyNegative)
            {
                foreach (var (debitValue, creditValue) in Indicators)
                {
                    if (First(c => IsIndicator(c, debitValue, creditValue)) is { } indicator)
                    {
                        Use(indicator);
                        return new AmountWithIndicator(a, indicator, debitValue, creditValue);
                    }
                }
            }

            return new SignedAmount(a);
        }

        private int[] FindDescription(List<int> numeric)
        {
            int?[] named = [Named(PayeeWords, HasValues), Named(DescriptionWords, HasValues)];
            int[] found = [.. named.OfType<int>().Distinct()];
            if (found.Length > 0)
            {
                return found;
            }

            // Otherwise the column with the most text.
            return [.. Enumerable.Range(0, width)
                .Where(c => !_used.Contains(c) && !numeric.Contains(c) && HasValues(c))
                .OrderByDescending(c => rows.Sum(r => r[c].Length))
                .Take(1)];
        }

        private string? BestDateFormat(int column)
        {
            // MaxBy keeps the first of equals, and day-first formats are listed first.
            var best = ImportFormat.DateFormats.MaxBy(f => rows.Count(r => FieldParser.TryParseDate(r[column], f, out _)))!;
            return MostlyMatches(column, cell => FieldParser.TryParseDate(cell, best, out _)) ? best : null;
        }

        private bool IsDayAndMonthUnclear(int column, string format)
        {
            var swapped = format switch
            {
                "d/M/yyyy" => "M/d/yyyy",
                "M/d/yyyy" => "d/M/yyyy",
                "d/M/yy" => "M/d/yy",
                "M/d/yy" => "d/M/yy",
                _ => null,
            };
            return swapped is not null && rows.TrueForAll(r =>
                !FieldParser.TryParseDate(r[column], format, out _) || FieldParser.TryParseDate(r[column], swapped, out _));
        }

        private int CountNumbers((char Decimal, char Thousands) numbers) =>
            rows.Sum(r => Enumerable.Range(0, width).Count(c => !_used.Contains(c) && IsAmount(r[c], numbers)));

        private static bool IsAmount(string cell, (char Decimal, char Thousands) numbers) =>
            FieldParser.TryParseAmount(cell, numbers.Decimal, numbers.Thousands, out _);

        private bool HasDecimals(int column, char separator) =>
            rows.Exists(r => r[column].Trim() is var cell && cell.LastIndexOf(separator) is >= 0 and var at && cell.Skip(at + 1).Count(char.IsAsciiDigit) is 1 or 2);

        private bool NeverBothFilled(int left, int right) =>
            rows.TrueForAll(r => string.IsNullOrWhiteSpace(r[left]) || string.IsNullOrWhiteSpace(r[right]));

        private bool IsIndicator(int column, string debit, string credit) =>
            HasValues(column) && rows.TrueForAll(r => StatementReader.SameIndicator(r[column], debit) || StatementReader.SameIndicator(r[column], credit));

        private bool IsCurrency(int column) =>
            rows.TrueForAll(r => r[column].Trim() is { Length: 3 } code && code.All(char.IsAsciiLetterUpper));

        private bool IsCommonCurrency(int column) => rows.TrueForAll(r => CommonCurrencies.Contains(r[column].Trim()));

        private bool HasValues(int column) => rows.Exists(r => !string.IsNullOrWhiteSpace(r[column]));

        /// <summary>At least four in five of the filled cells match, so an odd row doesn't hide what a column holds.</summary>
        private bool MostlyMatches(int column, Func<string, bool> matches)
        {
            var filled = rows.Where(r => !string.IsNullOrWhiteSpace(r[column])).ToList();
            return filled.Count > 0 && filled.Count(r => matches(r[column])) * 5 >= filled.Count * 4;
        }

        private bool NameHas(int column, string[] words) =>
            column < names.Length && Array.Exists(words, w => names[column].Contains(w, StringComparison.OrdinalIgnoreCase));

        /// <summary>The first unused column that fits and is named like one of the words. An exact name wins.</summary>
        private int? Named(string[] words, Func<int, bool> fits) =>
            First(c => c < names.Length && words.Contains(names[c].Trim(), StringComparer.OrdinalIgnoreCase) && fits(c))
            ?? First(c => NameHas(c, words) && fits(c));

        private int? First(Func<int, bool> fits) =>
            Enumerable.Range(0, width).Where(c => !_used.Contains(c) && fits(c)).Cast<int?>().FirstOrDefault();

        private void Use(int? column)
        {
            if (column is { } c)
            {
                _used.Add(c);
            }
        }
    }
}
