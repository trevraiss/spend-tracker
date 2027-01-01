// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json.Serialization;

namespace SpendTracker.Data.Importing;

[JsonConverter(typeof(ImportStatusConverter))]
public enum ImportStatus
{
    [JsonStringEnumMemberName("awaiting_upload")]
    AwaitingUpload,

    /// <summary>The admin has to check the suggested format.</summary>
    [JsonStringEnumMemberName("awaiting_format")]
    AwaitingFormat,

    [JsonStringEnumMemberName("reading")]
    Reading,

    [JsonStringEnumMemberName("ready_for_review")]
    ReadyForReview,

    [JsonStringEnumMemberName("committed")]
    Committed,

    [JsonStringEnumMemberName("rolled_back")]
    RolledBack,

    [JsonStringEnumMemberName("failed")]
    Failed,

    [JsonStringEnumMemberName("cancelled")]
    Cancelled,
}

/// <summary>Names only: a number isn't a valid status.</summary>
public sealed class ImportStatusConverter() : JsonStringEnumConverter<ImportStatus>(namingPolicy: null, allowIntegerValues: false);

/// <summary>What was found in a file.</summary>
/// <param name="Rows">Rows with anything in them, apart from the header.</param>
/// <param name="Transactions">How many will be, or were, imported.</param>
/// <param name="Duplicates">How many were left out because the account already has them.</param>
/// <param name="PossibleDuplicates">How many of <paramref name="Transactions"/> look like one the account already has.</param>
/// <param name="Unreadable">How many rows can't be imported.</param>
public sealed record ImportCounts(long Rows, long Transactions, long Duplicates, long PossibleDuplicates, long Unreadable);

/// <param name="Id">The import's ID.</param>
/// <param name="AccountId">The account it's for.</param>
/// <param name="FileName">As chosen in the browser. Untrusted text.</param>
/// <param name="Status">How far it has got.</param>
/// <param name="CreatedAt">When it was started, in UTC.</param>
/// <param name="Counts">Null until the file has been read.</param>
public sealed record Import(long Id, long AccountId, string FileName, ImportStatus Status, DateTime CreatedAt, ImportCounts? Counts);

/// <param name="Import">The import itself.</param>
/// <param name="Error">What's wrong with the whole file, if anything.</param>
/// <param name="Problems">The first rows that can't be imported. <see cref="ImportCounts.Unreadable"/> counts them all.</param>
/// <param name="Format">How the file was read, or null if that isn't decided.</param>
/// <param name="Detected">Null before the file arrives and after the import finishes.</param>
public sealed record ImportDetails(
    Import Import, string? Error, IReadOnlyList<ImportProblem> Problems, ImportFormatDocument? Format, DetectedFormatDocument? Detected);

/// <summary>The format that last worked for an account.</summary>
public sealed record AccountImportFormat(long AccountId, ImportFormatDocument Format);

/// <summary>A transaction that the account already has.</summary>
public sealed record DuplicateCandidate(DateOnly Date, string Description, decimal Amount);

/// <param name="Id">The transaction's ID.</param>
/// <param name="Date">The date in the file.</param>
/// <param name="Description">Untrusted text from the file.</param>
/// <param name="Amount">Negative for money out.</param>
/// <param name="PossibleDuplicateOf">A transaction the account already has that looks like the same one.</param>
public sealed record ImportedTransaction(long Id, DateOnly Date, string Description, decimal Amount, DuplicateCandidate? PossibleDuplicateOf);

internal static class ImportStatusColumn
{
    public static string ToColumn(this ImportStatus status) => status switch
    {
        ImportStatus.AwaitingUpload => "awaiting_upload",
        ImportStatus.AwaitingFormat => "awaiting_format",
        ImportStatus.Reading => "reading",
        ImportStatus.ReadyForReview => "ready_for_review",
        ImportStatus.Committed => "committed",
        ImportStatus.RolledBack => "rolled_back",
        ImportStatus.Failed => "failed",
        ImportStatus.Cancelled => "cancelled",
        _ => throw new ArgumentOutOfRangeException(nameof(status)),
    };

    // An unknown value fails loudly rather than defaulting to a status.
    public static ImportStatus FromColumn(string status) => Array.Find(Enum.GetValues<ImportStatus>(), s => s.ToColumn() == status) switch
    {
        var found when found.ToColumn() == status => found,
        _ => throw new InvalidDataException($"Unknown import status '{status}'."),
    };
}
