// SPDX-License-Identifier: AGPL-3.0-only

using System.Text;
using CsvHelper;

namespace SpendTracker.Domain.Importing;

/// <summary>One record of a bank file: either a transaction or a problem.</summary>
/// <param name="Line">Where the record starts in the file, counting from 1.</param>
public abstract record StatementLine(long Line);

/// <param name="Line">Where the record starts in the file, counting from 1.</param>
/// <param name="Date">The date in the file.</param>
/// <param name="Description">Tidied to one line. Untrusted text: always escape it, and never log it (NFR-S19).</param>
/// <param name="Amount">Negative for money out.</param>
/// <param name="Currency">Three capital letters, if the format has a currency column.</param>
/// <param name="Balance">The account's balance afterwards, if the format has one and this row does.</param>
/// <param name="Reference">The bank's reference, if the format has one and this row does.</param>
public sealed record StatementTransaction(
    long Line, DateOnly Date, string Description, decimal Amount, string? Currency, decimal? Balance, string? Reference) : StatementLine(Line);

/// <summary>A record that can't be imported. The rest of the file still can (FR-3.8).</summary>
/// <param name="Line">Where the record starts in the file, counting from 1.</param>
/// <param name="Reason">For the admin. Never contains text from the file.</param>
public sealed record StatementProblem(long Line, string Reason) : StatementLine(Line);

/// <summary>The whole file has to be refused. The message is for the admin and never contains text from the file.</summary>
public sealed class StatementFileException : Exception
{
    public StatementFileException()
    {
    }

    public StatementFileException(string message)
        : base(message)
    {
    }

    public StatementFileException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}

/// <summary>Reads a bank's CSV file with fixed limits on size, rows, columns and field length (SEC-7).</summary>
public static class StatementReader
{
    public const int MaximumBytes = 10 * 1024 * 1024;
    public const int MaximumRows = 100_000;
    public const int MaximumColumns = 50;
    public const int MaximumFieldBytes = 4 * 1024;

    /// <summary>Room for every column at its limit, so an unclosed quote can't pull the rest of the file into memory.</summary>
    private const int MaximumRecordBytes = 256 * 1024;

    /// <summary>What decoders put in place of bytes that aren't valid in the chosen encoding.</summary>
    private const char Undecodable = '\uFFFD';

    /// <summary>Reads the file as it's enumerated. Records with nothing in them are left out.</summary>
    /// <exception cref="ArgumentException">The format has <see cref="ImportFormat.Problems"/>.</exception>
    /// <exception cref="StatementFileException">Thrown while enumerating, when the file goes over a limit.</exception>
    public static IEnumerable<StatementLine> Read(Stream file, ImportFormat format)
    {
        ArgumentNullException.ThrowIfNull(file);
        ArgumentNullException.ThrowIfNull(format);
        if (format.Problems() is [var problem, ..])
        {
            throw new ArgumentException(problem, nameof(format));
        }

        return ReadLines(file, format);
    }

    private static IEnumerable<StatementLine> ReadLines(Stream file, ImportFormat format)
    {
        var lastColumn = format.UsedColumns().Max();
        foreach (var record in ReadRecords(file, format.Encoding, format.Delimiter, format.Quote, format.SkipLines).Skip(format.HasHeader ? 1 : 0))
        {
            yield return ToLine(record, lastColumn, format);
        }
    }

    internal sealed record CsvLine(long Line, string[] Fields, CsvMalformedReason? Fault);

    /// <summary>The file's records as text, within the limits. Also used to detect a file's format.</summary>
    internal static IEnumerable<CsvLine> ReadRecords(Stream file, string encoding, char delimiter, char quote, int skipLines)
    {
        CsvMalformedReason? fault = null;
        var options = new CsvReaderOptions
        {
            Separator = delimiter,
            Quote = quote,
            SkipLines = skipLines,
            HasHeader = false,
            // Null means UTF-8, and also skips a byte order mark.
            Encoding = encoding == "utf-8" ? null : ImportFormat.GetEncoding(encoding),
            MaxRecordSize = MaximumRecordBytes,
            TrackLineNumbers = true,
            IncludeValuesInExceptions = false,
            // A quote in the middle of ordinary text, such as a size in inches, is harmless.
            OnMalformedRecord = record => fault = record.Reason == CsvMalformedReason.StrayQuote ? fault : record.Reason,
        };
        using var limited = new LimitedStream(file);
        using var reader = CsvReader.Create(limited, options, leaveOpen: true);
        var rows = 0;
        while (true)
        {
            fault = null;
            if (!ReadNext(reader))
            {
                yield break;
            }

            if (++rows > MaximumRows)
            {
                throw new StatementFileException("The file has more than 100,000 rows. Split it into smaller files.");
            }

            var line = reader.LineNumber;
            if (reader.FieldCount > MaximumColumns)
            {
                throw new StatementFileException($"Line {line} has more than {MaximumColumns} columns. Check the column separator.");
            }

            var fields = new string[reader.FieldCount];
            for (var i = 0; i < fields.Length; i++)
            {
                if (reader.GetSpan(i).Length > MaximumFieldBytes)
                {
                    throw new StatementFileException($"Line {line} has a value longer than 4 KB. Check the quote character and column separator.");
                }

                fields[i] = reader.GetString(i);
            }

            if (!Array.TrueForAll(fields, string.IsNullOrWhiteSpace))
            {
                yield return new CsvLine(line, fields, fault);
            }
        }
    }

    private static bool ReadNext(CsvReader reader)
    {
        try
        {
            return reader.Read();
        }
        catch (CsvFormatException)
        {
            throw new StatementFileException("The file has a row that is far too long. Check the quote character, and that this is a CSV file.");
        }
    }

    private static StatementLine ToLine(CsvLine record, int lastColumn, ImportFormat format)
    {
        var (line, fields, fault) = record;
        var columns = format.Columns;
        if (fault is not null)
        {
            return Problem(fault == CsvMalformedReason.UnterminatedQuote
                ? "A quote opens in this row and never closes, so this row and everything after it couldn't be read."
                : "The quotes in this row don't match up.");
        }

        if (fields.Length <= lastColumn)
        {
            return Problem("This row has fewer columns than expected.");
        }

        if (Array.Exists(fields, static f => f.Contains(Undecodable, StringComparison.Ordinal)))
        {
            return Problem("This row has characters that don't fit the chosen text encoding.");
        }

        if (!FieldParser.TryParseDate(fields[columns.Date], format.DateFormat, out var date))
        {
            return Problem("The date isn't in the chosen format.");
        }

        if (ReadAmount(fields, format, out var amount) is { } amountProblem)
        {
            return Problem(amountProblem);
        }

        string? currency = null;
        if (columns.Currency is { } currencyColumn)
        {
            currency = fields[currencyColumn].Trim().ToUpperInvariant();
            if (currency.Length != 3 || !currency.All(char.IsAsciiLetterUpper))
            {
                return Problem("The currency isn't a three-letter code.");
            }
        }

        decimal? balance = null;
        if (columns.Balance is { } balanceColumn && !string.IsNullOrWhiteSpace(fields[balanceColumn]))
        {
            if (!Parse(fields[balanceColumn], format, out var value))
            {
                return Problem("The balance isn't a number in the chosen format.");
            }

            balance = value;
        }

        var description = Tidy(string.Join(' ', columns.Description.Select(c => fields[c])));
        var reference = columns.Reference is { } referenceColumn ? Tidy(fields[referenceColumn]) : "";
        return new StatementTransaction(
            line, date, description.Length == 0 ? "(no description)" : description, amount, currency, balance, reference.Length == 0 ? null : reference);

        StatementProblem Problem(string reason) => new(line, reason);
    }

    /// <summary>Returns what's wrong, or null with the signed amount.</summary>
    private static string? ReadAmount(string[] fields, ImportFormat format, out decimal amount)
    {
        const string notANumber = "The amount isn't a number in the chosen format.";
        amount = 0;
        switch (format.Columns.Amount)
        {
            case SignedAmount signed:
                if (!Parse(fields[signed.Column], format, out amount))
                {
                    return notANumber;
                }

                amount = signed.Invert ? -amount : amount;
                return null;

            case DebitAndCredit split:
                var hasDebit = !string.IsNullOrWhiteSpace(fields[split.Debit]);
                var hasCredit = !string.IsNullOrWhiteSpace(fields[split.Credit]);
                var debit = 0m;
                var credit = 0m;
                if ((hasDebit && !Parse(fields[split.Debit], format, out debit)) || (hasCredit && !Parse(fields[split.Credit], format, out credit)))
                {
                    return notANumber;
                }

                if (!hasDebit && !hasCredit)
                {
                    return "This row has no amount.";
                }

                // Some banks fill the unused column with 0.00.
                if (debit != 0 && credit != 0)
                {
                    return "This row has both money in and money out.";
                }

                amount = credit - Math.Abs(debit);
                return null;

            case AmountWithIndicator marked:
                if (!Parse(fields[marked.Amount], format, out amount))
                {
                    return notANumber;
                }

                var indicator = fields[marked.Indicator].Trim();
                if (indicator.Length == 0)
                {
                    return "This row doesn't say whether it is money in or out.";
                }

                var isDebit = SameIndicator(indicator, marked.DebitValue);
                if (!isDebit && !SameIndicator(indicator, marked.CreditValue))
                {
                    return "This row has an unknown value for money in or out.";
                }

                amount = isDebit ? -Math.Abs(amount) : Math.Abs(amount);
                return null;

            default:
                throw new InvalidOperationException("Unknown kind of amount columns.");
        }
    }

    internal static bool SameIndicator(string left, string right) =>
        string.Equals(left.Trim(), right.Trim(), StringComparison.OrdinalIgnoreCase);

    private static bool Parse(string text, ImportFormat format, out decimal amount) =>
        FieldParser.TryParseAmount(text, format.DecimalSeparator, format.ThousandsSeparator, out amount);

    /// <summary>Turns line breaks, control characters and runs of spaces into single spaces.</summary>
    private static string Tidy(string text)
    {
        var tidy = new StringBuilder(text.Length);
        foreach (var c in text)
        {
            if (!char.IsWhiteSpace(c) && !char.IsControl(c))
            {
                tidy.Append(c);
            }
            else if (tidy.Length > 0 && tidy[^1] != ' ')
            {
                tidy.Append(' ');
            }
        }

        return tidy.ToString().TrimEnd();
    }

    /// <summary>Counts what is really read, so a wrong or missing length can't get a larger file through.</summary>
    private sealed class LimitedStream(Stream inner) : Stream
    {
        private long _read;

        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => throw new NotSupportedException();

        public override long Position
        {
            get => _read;
            set => throw new NotSupportedException();
        }

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        public override int Read(Span<byte> buffer)
        {
            var count = inner.Read(buffer);
            _read += count;
            return _read <= MaximumBytes ? count : throw new StatementFileException("The file is larger than 10 MB. Split it into smaller files.");
        }

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
