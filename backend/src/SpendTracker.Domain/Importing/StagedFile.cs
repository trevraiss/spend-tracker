// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace SpendTracker.Domain.Importing;

/// <summary>A transaction from a file, ready to save.</summary>
/// <param name="Source">The transaction as it was read.</param>
/// <param name="NormalizedDescription">See <see cref="Descriptions.Normalize"/>.</param>
/// <param name="DedupeHash">The same for the same transaction in any file for this account.</param>
/// <param name="PossibleDuplicateOf">A saved transaction that looks like the same one, for the admin to decide.</param>
public sealed record StagedTransaction(
    StatementTransaction Source, string NormalizedDescription, string DedupeHash, long? PossibleDuplicateOf = null);

/// <summary>A transaction that the account already has.</summary>
public sealed record SavedTransaction(long Id, DateOnly Date, decimal Amount, string NormalizedDescription, string DedupeHash);

/// <summary>One file's contents, checked against its account (FR-3.5, FR-3.6, FR-3.8).</summary>
/// <param name="Transactions">In file order.</param>
/// <param name="Problems">The rows that can't be imported, in file order.</param>
/// <param name="Duplicates">How many transactions were left out because the account already has them.</param>
public sealed record StagedFile(IReadOnlyList<StagedTransaction> Transactions, IReadOnlyList<StatementProblem> Problems, int Duplicates)
{
    /// <summary>How far apart the dates of two copies of a transaction can be, such as pending and then settled.</summary>
    public const int DaysApart = 3;

    private const double SimilarEnough = 0.8;

    /// <summary>A limit on the work for one row. More look-alikes than this on nearby days means a very unusual account.</summary>
    private const int MaximumComparisons = 100;

    public static StagedFile Create(IEnumerable<StatementLine> lines, long accountId, string currency)
    {
        ArgumentNullException.ThrowIfNull(lines);
        var transactions = new List<StagedTransaction>();
        var problems = new List<StatementProblem>();
        var seen = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var line in lines)
        {
            switch (line)
            {
                case StatementProblem problem:
                    problems.Add(problem);
                    break;
                case StatementTransaction transaction when transaction.Currency is { } other && other != currency:
                    problems.Add(new StatementProblem(transaction.Line, "The currency isn't this account's currency."));
                    break;
                case StatementTransaction transaction:
                    var description = Descriptions.Normalize(transaction.Description);
                    var identity = string.Create(
                        CultureInfo.InvariantCulture, $"{accountId}|{transaction.Date:yyyy-MM-dd}|{transaction.Amount:0.0000}|{description}");
                    // Two identical coffees on one day are both real, so each copy within a file gets its own number.
                    var copy = seen.GetValueOrDefault(identity);
                    seen[identity] = copy + 1;
                    var hash = SHA256.HashData(Encoding.UTF8.GetBytes(string.Create(CultureInfo.InvariantCulture, $"{identity}|{copy}")));
                    transactions.Add(new StagedTransaction(transaction, description, Convert.ToHexStringLower(hash)));
                    break;
                default:
                    throw new InvalidOperationException("Unknown kind of line.");
            }
        }

        return new StagedFile(transactions, problems, Duplicates: 0);
    }

    /// <summary>The saved transactions to compare with: those between these dates. Null if the file has no transactions.</summary>
    public (DateOnly From, DateOnly To)? DatesToCompare => Transactions.Count == 0
        ? null
        : (Transactions.Min(static t => t.Source.Date).AddDays(-DaysApart), Transactions.Max(static t => t.Source.Date).AddDays(DaysApart));

    /// <summary>Leaves out transactions the account already has, and marks those that look like one it has.</summary>
    /// <param name="saved">The account's transactions within <see cref="DatesToCompare"/>, without any from this file.</param>
    public StagedFile CompareWith(IReadOnlyCollection<SavedTransaction> saved)
    {
        ArgumentNullException.ThrowIfNull(saved);
        var savedHashes = saved.Select(static s => s.DedupeHash).ToHashSet(StringComparer.Ordinal);
        var fileHashes = Transactions.Select(static t => t.DedupeHash).ToHashSet(StringComparer.Ordinal);

        // A saved transaction that is itself in the file can't also be another row's look-alike. Without this, a weekly
        // coffee would be marked as a duplicate of last week's whenever two files overlap.
        var candidates = saved.Where(s => !fileHashes.Contains(s.DedupeHash)).ToLookup(static s => (s.Amount, s.Date));
        var taken = new HashSet<long>();
        var kept = Transactions.Where(t => !savedHashes.Contains(t.DedupeHash)).Select(t => t with { PossibleDuplicateOf = LookAlike(t) }).ToList();
        return this with { Transactions = kept, Duplicates = Duplicates + Transactions.Count - kept.Count };

        long? LookAlike(StagedTransaction transaction)
        {
            var best = Enumerable.Range(-DaysApart, (2 * DaysApart) + 1)
                .SelectMany(days => candidates[(transaction.Source.Amount, transaction.Source.Date.AddDays(days))]
                    .Select(s => (s.Id, Apart: Math.Abs(days), s.NormalizedDescription)))
                .Where(c => !taken.Contains(c.Id))
                .OrderBy(static c => c.Apart)
                .Take(MaximumComparisons)
                .Select(c => (c.Id, c.Apart, Similarity: Descriptions.Similarity(c.NormalizedDescription, transaction.NormalizedDescription)))
                .Where(static c => c.Similarity >= SimilarEnough)
                .OrderByDescending(static c => c.Similarity).ThenBy(static c => c.Apart)
                .Select(static c => (long?)c.Id)
                .FirstOrDefault();
            if (best is { } id)
            {
                taken.Add(id);
            }

            return best;
        }
    }
}
