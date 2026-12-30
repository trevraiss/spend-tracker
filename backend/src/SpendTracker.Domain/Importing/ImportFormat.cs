// SPDX-License-Identifier: AGPL-3.0-only

using System.Collections.Frozen;
using System.Text;

namespace SpendTracker.Domain.Importing;

/// <summary>Which columns hold the amount, and how its sign is shown. Money out is negative after reading.</summary>
public abstract record AmountColumns;

/// <summary>One column with signed amounts. <paramref name="Invert"/> is for files where money out is positive.</summary>
public sealed record SignedAmount(int Column, bool Invert = false) : AmountColumns;

/// <summary>Money out and money in are in separate columns. Money out may be written with or without a minus sign.</summary>
public sealed record DebitAndCredit(int Debit, int Credit) : AmountColumns;

/// <summary>
/// Unsigned amounts, with a second column that says which way each one went, such as D or C. Both values are needed,
/// so that anything else in that column is refused rather than taken as money in.
/// </summary>
public sealed record AmountWithIndicator(int Amount, int Indicator, string DebitValue, string CreditValue) : AmountColumns;

/// <summary>
/// What each column holds, counting from 0. Several description columns are joined with a space, for banks that
/// keep the payee and the details apart.
/// </summary>
public sealed record ColumnMap(
    int Date,
    IReadOnlyList<int> Description,
    AmountColumns Amount,
    int? Currency = null,
    int? Balance = null,
    int? Reference = null);

/// <summary>How to read one bank's CSV files (FR-3.2).</summary>
/// <param name="Encoding">One of <see cref="Encodings"/>.</param>
/// <param name="Delimiter">One of <see cref="Delimiters"/>.</param>
/// <param name="Quote">A double or single quote.</param>
/// <param name="SkipLines">Lines to ignore before the header, or before the data if there's no header.</param>
/// <param name="HasHeader">Whether the first line that isn't skipped holds column names.</param>
/// <param name="DateFormat">One of <see cref="DateFormats"/>.</param>
/// <param name="DecimalSeparator">A dot or a comma.</param>
/// <param name="ThousandsSeparator">Null if the file has none. A space also matches a non-breaking space.</param>
/// <param name="Columns">What each column holds.</param>
public sealed record ImportFormat(
    string Encoding,
    char Delimiter,
    char Quote,
    int SkipLines,
    bool HasHeader,
    string DateFormat,
    char DecimalSeparator,
    char? ThousandsSeparator,
    ColumnMap Columns)
{
    private const int MaximumSkipLines = 100;
    private const int MaximumDescriptionColumns = 5;

    private static readonly FrozenDictionary<string, int> CodePages = new Dictionary<string, int>
    {
        ["utf-8"] = 65001,
        ["windows-1252"] = 1252,
        ["windows-1257"] = 1257, // Baltic
        ["iso-8859-1"] = 28591,
        ["iso-8859-4"] = 28594,
        ["iso-8859-13"] = 28603,
        ["iso-8859-15"] = 28605,
    }.ToFrozenDictionary(StringComparer.Ordinal);

    public static IReadOnlyCollection<string> Encodings => CodePages.Keys;

    /// <summary>Day-first comes before month-first, so an ambiguous file is read day-first. d and M also match two digits.</summary>
    public static IReadOnlyList<string> DateFormats { get; } =
        ["yyyy-M-d", "d/M/yyyy", "d.M.yyyy", "d-M-yyyy", "yyyy/M/d", "yyyyMMdd", "d MMM yyyy", "d-MMM-yyyy", "d/M/yy", "d.M.yy", "d-MMM-yy", "M/d/yyyy", "M/d/yy"];

    public static IReadOnlyList<char> Delimiters { get; } = [',', ';', '\t', '|'];

    /// <summary>What's wrong with this format, in words for the admin. Empty if it can be used.</summary>
    public IReadOnlyList<string> Problems()
    {
        var problems = new List<string>();
        Require(CodePages.ContainsKey(Encoding), "Choose one of the listed text encodings.");
        Require(Delimiters.Contains(Delimiter), "Choose one of the listed column separators.");
        Require(Quote is '"' or '\'', "The quote character must be \" or '.");
        Require(SkipLines is >= 0 and <= MaximumSkipLines, $"Skip between 0 and {MaximumSkipLines} lines.");
        Require(DateFormats.Contains(DateFormat), "Choose one of the listed date formats.");
        Require(DecimalSeparator is '.' or ',', "The decimal separator must be . or ,");
        Require(ThousandsSeparator is null or '.' or ',' or ' ' or '\'', "The thousands separator must be . , ' or a space.");
        Require(ThousandsSeparator != DecimalSeparator, "The decimal and thousands separators must be different.");
        Require(Columns.Description.Count is >= 1 and <= MaximumDescriptionColumns, $"Choose between 1 and {MaximumDescriptionColumns} description columns.");
        Require(Columns.Description.Distinct().Count() == Columns.Description.Count, "Choose each description column once.");
        if (Columns.Amount is AmountWithIndicator marked)
        {
            Require(!string.IsNullOrWhiteSpace(marked.DebitValue) && !string.IsNullOrWhiteSpace(marked.CreditValue), "Enter the values that mark money out and money in.");
            Require(!StatementReader.SameIndicator(marked.DebitValue, marked.CreditValue), "The values for money out and money in must be different.");
        }

        Require(UsedColumns().All(static c => c is >= 0 and < StatementReader.MaximumColumns), $"Columns must be among the first {StatementReader.MaximumColumns}.");

        // Reading, say, the date column as the amount is always a mistake.
        int[] single = [Columns.Date, .. AmountColumnIndexes(), .. Optional(Columns.Currency), .. Optional(Columns.Balance)];
        Require(single.Distinct().Count() == single.Length, "The date, amount, currency and balance must be different columns.");
        return problems;

        void Require(bool condition, string problem)
        {
            if (!condition)
            {
                problems.Add(problem);
            }
        }
    }

    /// <summary>Every column a row must have.</summary>
    internal IEnumerable<int> UsedColumns() =>
        [Columns.Date, .. Columns.Description, .. AmountColumnIndexes(), .. Optional(Columns.Currency), .. Optional(Columns.Balance), .. Optional(Columns.Reference)];

    internal static Encoding GetEncoding(string name)
    {
        System.Text.Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        return System.Text.Encoding.GetEncoding(CodePages[name]);
    }

    private int[] AmountColumnIndexes() => Columns.Amount switch
    {
        SignedAmount signed => [signed.Column],
        DebitAndCredit split => [split.Debit, split.Credit],
        AmountWithIndicator marked => [marked.Amount, marked.Indicator],
        _ => throw new InvalidOperationException("Unknown kind of amount columns."),
    };

    private static int[] Optional(int? column) => column is { } c ? [c] : [];
}
