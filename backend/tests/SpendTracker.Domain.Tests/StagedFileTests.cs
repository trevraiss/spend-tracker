// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Domain.Importing;

namespace SpendTracker.Domain.Tests;

/// <summary>Normalising descriptions, and finding duplicates (FR-3.6).</summary>
public sealed class StagedFileTests
{
    [Theory]
    [InlineData("Corner  Grocer\tSydney", "CORNER GROCER SYDNEY")]
    [InlineData("GROCER SYDNEY Card xx1234 Value Date: 28/01/2026", "GROCER SYDNEY CARD VALUE DATE:")]
    [InlineData("CAFE 1234XXXXXX5678", "CAFE")]
    [InlineData("CAFE ****1234", "CAFE")]
    [InlineData("CAFE 2026-01-28 10:15:30", "CAFE")]
    [InlineData("TRANSFER REF: AB12345 RENT", "TRANSFER RENT")]
    [InlineData("TRANSFER 0012345678 RENT", "TRANSFER RENT")]
    // Kept: these tell shops apart.
    [InlineData("REF OFFICE 1052", "REF OFFICE 1052")]
    [InlineData("MAXX STORE 24/7", "MAXX STORE 24/7")]
    [InlineData("Näidis OÜ", "NÄIDIS OÜ")]
    // Nothing else to compare.
    [InlineData("0012345678", "0012345678")]
    public void Normalize_RemovesWhatDiffersBetweenCopies(string description, string expected) =>
        Assert.Equal(expected, Descriptions.Normalize(description));

    [Fact]
    public void Normalize_FitsItsColumn_WithoutSplittingACharacter()
    {
        var normalized = Descriptions.Normalize(new string('A', 499) + "🛒 SHOP");

        Assert.Equal(new string('A', 499), normalized);
    }

    /// <summary>Long hostile text must not make the patterns slow.</summary>
    [Theory]
    [InlineData("X")]
    [InlineData("1")]
    [InlineData("REF ")]
    [InlineData("1/")]
    [InlineData("*1")]
    public void Normalize_IsQuickForRepetitiveText(string piece)
    {
        var text = string.Concat(Enumerable.Repeat(piece, 20_000 / piece.Length));
        var started = System.Diagnostics.Stopwatch.GetTimestamp();

        Descriptions.Normalize(text);

        Assert.True(System.Diagnostics.Stopwatch.GetElapsedTime(started) < TimeSpan.FromSeconds(1));
    }

    [Fact]
    public void Similarity_IsHighForSmallDifferences_AndLowForOtherShops()
    {
        Assert.Equal(1, Descriptions.Similarity("CORNER GROCER", "CORNER GROCER"));
        Assert.True(Descriptions.Similarity("CORNER GROCER SYDNEY", "CORNER GROCER SYDNEY AU") >= 0.8);
        Assert.True(Descriptions.Similarity("CORNER GROCER SYDNEY", "HARBOUR CAFE SYDNEY") < 0.6);
        Assert.InRange(Descriptions.Similarity("", "A"), 0, 0.5);
    }

    /// <summary>Stored hashes depend on this exact value. If it changes, files imported before would import twice.</summary>
    [Fact]
    public void Hash_StaysTheSameBetweenVersions() =>
        Assert.Equal(
            Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData("7|2026-01-28|-54.2000|CORNER GROCER|0"u8)),
            Staged(Row(28, -54.2m, "Corner Grocer")).Transactions[0].DedupeHash);

    [Fact]
    public void Create_ReportsRowsInAnotherCurrency_AndKeepsTheReadersProblems()
    {
        var file = StagedFile.Create(
            [new StatementProblem(2, "Bad row."), Row(28, -1, "A", "AUD"), Row(28, -1, "A", "EUR"), Row(28, -1, "A")], 7, "AUD");

        Assert.Equal(2, file.Transactions.Count);
        Assert.Equal(["Bad row.", "The currency isn't this account's currency."], file.Problems.Select(static p => p.Reason));
    }

    [Fact]
    public void ImportingAgain_SkipsWhatIsSaved_AndKeepsGenuineRepeats()
    {
        var coffee = Row(28, -4.5m, "CAFE");
        var saved = Save(Staged(coffee, coffee));

        // The later export has a third coffee from the same day.
        var again = Staged(coffee, coffee, coffee, Row(29, -20, "GROCER")).CompareWith(saved);

        Assert.Equal(2, again.Duplicates);
        Assert.Equal([-4.5m, -20m], again.Transactions.Select(static t => t.Source.Amount));
        Assert.All(again.Transactions, static t => Assert.Null(t.PossibleDuplicateOf));
    }

    [Theory]
    [InlineData(25, -54.2, "CORNER GROCER SYDNEY AU", true)]
    [InlineData(31, -54.2, "CORNER GROCER SYDNEY", true)]
    [InlineData(24, -54.2, "CORNER GROCER SYDNEY", false)]
    [InlineData(28, -54.3, "CORNER GROCER SYDNEY", false)]
    [InlineData(28, 54.2, "CORNER GROCER SYDNEY", false)]
    [InlineData(28, -54.2, "HARBOUR CAFE", false)]
    public void LookAlikes_AreMarkedForReview(int day, decimal amount, string description, bool marked)
    {
        var saved = Save(Staged(Row(28, -54.2m, "CORNER GROCER SYDNEY")));

        var file = Staged(Row(day, amount, description));
        Assert.True(file.DatesToCompare is var (from, to) && from == new DateOnly(2026, 1, day).AddDays(-3) && to == new DateOnly(2026, 1, day).AddDays(3));
        var row = Assert.Single(file.CompareWith(saved).Transactions, t => t.DedupeHash != saved[0].DedupeHash || !marked);

        Assert.Equal(marked ? saved[0].Id : null, row.PossibleDuplicateOf);
    }

    [Fact]
    public void ARegularPurchase_IsNotMarked_WhenTheFilesOverlap()
    {
        var saved = Save(Staged(Row(5, -4.5m, "CAFE"), Row(7, -4.5m, "CAFE")));

        var next = Staged(Row(5, -4.5m, "CAFE"), Row(7, -4.5m, "CAFE"), Row(9, -4.5m, "CAFE")).CompareWith(saved);

        Assert.Null(Assert.Single(next.Transactions).PossibleDuplicateOf);
    }

    [Fact]
    public void OneSavedTransaction_IsTheLookAlikeOfOnlyOneRow()
    {
        var saved = Save(Staged(Row(5, -4.5m, "CAFE PENDING")));

        var next = Staged(Row(6, -4.5m, "CAFE PENDING"), Row(7, -4.5m, "CAFE PENDING")).CompareWith(saved);

        Assert.Equal([saved[0].Id, null], next.Transactions.Select(static t => t.PossibleDuplicateOf));
    }

    [Fact]
    public void AnEmptyFile_HasNothingToCompare() => Assert.Null(Staged().DatesToCompare);

    private static StatementTransaction Row(int day, decimal amount, string description, string? currency = null) =>
        new(1, new DateOnly(2026, 1, day), description, amount, currency, Balance: null, Reference: null);

    private static StagedFile Staged(params StatementTransaction[] rows) => StagedFile.Create(rows, 7, "AUD");

    private static List<SavedTransaction> Save(StagedFile file) =>
        [.. file.Transactions.Select(static (t, i) => new SavedTransaction(i + 100, t.Source.Date, t.Source.Amount, t.NormalizedDescription, t.DedupeHash))];
}
