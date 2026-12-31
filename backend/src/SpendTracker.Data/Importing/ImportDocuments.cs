// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json;
using System.Text.Json.Serialization;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Data.Importing;

[JsonConverter(typeof(ImportAmountModeConverter))]
public enum ImportAmountMode
{
    [JsonStringEnumMemberName("signed")]
    SignedAmount,

    [JsonStringEnumMemberName("debit_credit")]
    DebitCredit,

    [JsonStringEnumMemberName("amount_indicator")]
    AmountIndicator,
}

/// <summary>Names only: a number isn't a valid mode.</summary>
public sealed class ImportAmountModeConverter() : JsonStringEnumConverter<ImportAmountMode>(namingPolicy: null, allowIntegerValues: false);

/// <summary>Which columns hold the amount. Each mode uses some of the fields, and the others are ignored.</summary>
/// <remarks>signed: Amount and Invert. debit_credit: Debit and Credit. amount_indicator: Amount, Indicator, DebitValue and CreditValue.</remarks>
public sealed record ImportAmountDocument(
    ImportAmountMode Mode, int? Amount, bool Invert, int? Debit, int? Credit, int? Indicator, string? DebitValue, string? CreditValue);

/// <summary>What each column holds, counting from 0.</summary>
public sealed record ImportColumnsDocument(
    int Date, IReadOnlyList<int> Description, ImportAmountDocument Amount, int? Currency, int? Balance, int? Reference);

/// <summary>An <see cref="ImportFormat"/> as it's stored and as the API sends and receives it.</summary>
public sealed record ImportFormatDocument(
    string Encoding,
    string Delimiter,
    string Quote,
    int SkipLines,
    bool HasHeader,
    string DateFormat,
    string DecimalSeparator,
    string? ThousandsSeparator,
    ImportColumnsDocument Columns)
{
    private const int MaximumIndicatorLength = 50;

    public static ImportFormatDocument From(ImportFormat format)
    {
        ArgumentNullException.ThrowIfNull(format);
        var columns = format.Columns;
        ImportAmountDocument amount = columns.Amount switch
        {
            SignedAmount a => new(ImportAmountMode.SignedAmount, a.Column, a.Invert, null, null, null, null, null),
            DebitAndCredit a => new(ImportAmountMode.DebitCredit, null, false, a.Debit, a.Credit, null, null, null),
            AmountWithIndicator a => new(ImportAmountMode.AmountIndicator, a.Amount, false, null, null, a.Indicator, a.DebitValue, a.CreditValue),
            _ => throw new InvalidOperationException("Unknown kind of amount columns."),
        };
        return new ImportFormatDocument(
            format.Encoding, format.Delimiter.ToString(), format.Quote.ToString(), format.SkipLines, format.HasHeader, format.DateFormat,
            format.DecimalSeparator.ToString(), format.ThousandsSeparator?.ToString(),
            new ImportColumnsDocument(columns.Date, columns.Description, amount, columns.Currency, columns.Balance, columns.Reference));
    }

    /// <summary>Checks everything, as this comes from the browser.</summary>
    /// <returns>The format, or null with the reasons in <paramref name="problems"/>.</returns>
    public ImportFormat? ToFormat(out IReadOnlyList<string> problems)
    {
        if (new[] { Delimiter, Quote, DecimalSeparator, ThousandsSeparator ?? " " }.Any(static s => s.Length != 1))
        {
            problems = ["Separators and the quote character must be one character each."];
            return null;
        }

        AmountColumns? amount = Columns.Amount switch
        {
            { Mode: ImportAmountMode.SignedAmount, Amount: { } column } a => new SignedAmount(column, a.Invert),
            { Mode: ImportAmountMode.DebitCredit, Debit: { } debit, Credit: { } credit } => new DebitAndCredit(debit, credit),
            {
                Mode: ImportAmountMode.AmountIndicator, Amount: { } column, Indicator: { } indicator,
                DebitValue: { Length: <= MaximumIndicatorLength } debit, CreditValue: { Length: <= MaximumIndicatorLength } credit,
            } => new AmountWithIndicator(column, indicator, debit, credit),
            _ => null,
        };
        if (amount is null)
        {
            problems = ["Choose the columns that hold the amount."];
            return null;
        }

        var format = new ImportFormat(
            Encoding, Delimiter[0], Quote[0], SkipLines, HasHeader, DateFormat, DecimalSeparator[0], ThousandsSeparator?[0],
            new ColumnMap(Columns.Date, Columns.Description, amount, Columns.Currency, Columns.Balance, Columns.Reference));
        problems = format.Problems();
        return problems.Count == 0 ? format : null;
    }
}

/// <summary>What a file looks like, for the admin to check. The names and rows are untrusted text from the file.</summary>
/// <param name="Encoding">The suggested encoding.</param>
/// <param name="Delimiter">The suggested column separator.</param>
/// <param name="SkipLines">Lines before the header, or before the data if there's no header.</param>
/// <param name="ColumnNames">From the header. Empty if there isn't one.</param>
/// <param name="SampleRows">The first few rows, with long values cut short.</param>
/// <param name="Suggestion">Null if the date, description or amount wasn't found.</param>
/// <param name="DayAndMonthUnclear">Every date seen would also be valid with the day and month swapped.</param>
public sealed record DetectedFormatDocument(
    string Encoding,
    string Delimiter,
    int SkipLines,
    IReadOnlyList<string> ColumnNames,
    IReadOnlyList<IReadOnlyList<string>> SampleRows,
    ImportFormatDocument? Suggestion,
    bool DayAndMonthUnclear)
{
    public static DetectedFormatDocument From(DetectedFormat detected)
    {
        ArgumentNullException.ThrowIfNull(detected);
        return new DetectedFormatDocument(
            detected.Encoding, detected.Delimiter.ToString(), detected.SkipLines, detected.ColumnNames, detected.SampleRows,
            detected.Format is null ? null : ImportFormatDocument.From(detected.Format), detected.DayAndMonthUnclear);
    }
}

/// <summary>A row that can't be imported. The reason never contains text from the file.</summary>
public sealed record ImportProblem(long Line, string Reason);

/// <summary>import_batches.error_report.</summary>
/// <param name="Error">What's wrong with the whole file, if anything.</param>
/// <param name="Problems">The first rows that can't be imported. rows_invalid counts them all.</param>
internal sealed record ImportReport(string? Error, IReadOnlyList<ImportProblem> Problems)
{
    public const int MaximumProblems = 100;
}

/// <summary>One row to insert. Amounts are text, so they reach the database's DECIMAL columns exactly.</summary>
internal sealed record TransactionRow(
    string Date, string Raw, string Norm, string Amount, string? Balance, string? Reference, string Hash, long? DuplicateOf);

[JsonSourceGenerationOptions(JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(ImportFormatDocument))]
[JsonSerializable(typeof(DetectedFormatDocument))]
[JsonSerializable(typeof(ImportReport))]
[JsonSerializable(typeof(TransactionRow))]
[JsonSerializable(typeof(IReadOnlyCollection<long>))]
internal sealed partial class ImportJsonContext : JsonSerializerContext;
