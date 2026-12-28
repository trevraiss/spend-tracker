// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;

namespace SpendTracker.SecurityTests;

/// <summary>SEC-3(b): the Sql type always produces parameters and never inlines values.</summary>
public sealed class Sec3SqlInjectionTests
{
    /// <summary>The SEC-3(c) payload corpus; reused by API-level injection tests as endpoints arrive.</summary>
    public static TheoryData<string> InjectionCorpus { get; } =
    [
        "' OR 1=1 --",
        "' OR '1'='1",
        "'; DROP TABLE users; --",
        "\"; DROP TABLE users; --",
        "\\'; DROP TABLE users; --",
        "\\\\' OR 1=1 #",
        "’ OR 1=1 --",
        "ʼ OR 1=1 --",
        "＇ OR 1=1 --",
        "%",
        "_",
        "%' AND SLEEP(5) AND '%'='",
        "1; SELECT * FROM users",
        "` OR 1=1 --",
        "{0}",
        "@p0",
        ":p0",
        "\0' OR 1=1 --",
        new string('\'', 10_000),
        new string('A', 100_000),
    ];

    [Theory]
    [MemberData(nameof(InjectionCorpus))]
    public void InterpolatedValue_BecomesAParameter_AndNeverAppearsInText(string payload)
    {
        var sql = Sql.Of($"SELECT id FROM transactions WHERE description_norm = {payload}");

        var text = sql.Render(static i => "@p" + i);
        Assert.Equal("SELECT id FROM transactions WHERE description_norm = @p0", text);
        Assert.Equal(payload, Assert.Single(sql.Parameters));
    }

    [Theory]
    [MemberData(nameof(InjectionCorpus))]
    public void LikePattern_EscapesWildcards_AndStaysAParameter(string payload)
    {
        var pattern = "%" + Sql.EscapeLike(payload) + "%";
        var sql = Sql.Of($"SELECT id FROM transactions WHERE description_norm LIKE {pattern} ESCAPE '\\\\'");

        Assert.Equal(pattern, Assert.Single(sql.Parameters));
        Assert.Equal("SELECT id FROM transactions WHERE description_norm LIKE @p0 ESCAPE '\\\\'", sql.ToString());
    }

    [Fact]
    public void EscapeLike_EscapesBackslashFirst()
    {
        Assert.Equal(@"50\% off\_\\", Sql.EscapeLike(@"50% off_\"));
    }

    [Fact]
    public void Placeholders_AreNumberedInOrder_AcrossComposedFragments()
    {
        var accountId = 7L;
        var filter = Sql.Of($"account_id = {accountId} AND amount < {-10.5m}");
        var sql = Sql.Of($"SELECT id FROM transactions WHERE {filter} AND description_norm = {"coffee"}");

        Assert.Equal(
            "SELECT id FROM transactions WHERE account_id = @p0 AND amount < @p1 AND description_norm = @p2",
            sql.ToString());
        Assert.Equal([7L, -10.5m, "coffee"], sql.Parameters);
    }

    [Fact]
    public void LiteralBraces_AreKept()
    {
        var sql = Sql.Of($"SELECT JSON_EXTRACT(detail, '$.a') FROM audit_log WHERE detail = {"{}"} AND note = '{{x}}'");

        Assert.Equal("SELECT JSON_EXTRACT(detail, '$.a') FROM audit_log WHERE detail = @p0 AND note = '{x}'", sql.ToString());
    }

    [Theory]
    [InlineData('\'')]
    [InlineData('"')]
    [InlineData('`')]
    public void QuotedPlaceholder_IsRejected(char quote)
    {
        Assert.Throws<ArgumentException>(() => Sql.Of(
            System.Runtime.CompilerServices.FormattableStringFactory.Create($"SELECT 1 WHERE a = {quote}{{0}}{quote}", "x")));
    }

    [Fact]
    public void FormatSpecifiers_AreRejected()
    {
        var amount = 1.5m;
        Assert.Throws<ArgumentException>(() => Sql.Of($"SELECT 1 WHERE a = {amount:N2}"));
        Assert.Throws<ArgumentException>(() => Sql.Of($"SELECT 1 WHERE a = {amount,10}"));
    }

    [Fact]
    public void UnsupportedParameterTypes_AreRejected()
    {
        Assert.Throws<ArgumentException>(() => Sql.Of($"SELECT 1 WHERE a = {new object()}"));
        Assert.Throws<ArgumentException>(() => Sql.Of($"SELECT 1 WHERE a = {DayOfWeek.Monday}"));
        Assert.Throws<ArgumentException>(() => Sql.Of($"SELECT 1 WHERE a = {new Uri("https://example.test")}"));
    }

    [Fact]
    public void LocalDateTime_IsRejected()
    {
        Assert.Throws<ArgumentException>(() => Sql.Of($"SELECT 1 WHERE a = {DateTime.Now}"));
    }

    [Fact]
    public void Identifier_ComesOnlyFromTheAllowlist()
    {
        var sortable = new SqlIdentifierAllowlist(("date", "posted_date"), ("amount", "amount"));

        Assert.True(sortable.TryGet("date", out var column));
        Assert.Equal("SELECT id FROM transactions ORDER BY `posted_date`", Sql.Of($"SELECT id FROM transactions ORDER BY {column}").ToString());
    }

    [Theory]
    [MemberData(nameof(InjectionCorpus))]
    [InlineData("posted_date")]
    [InlineData("DATE")]
    [InlineData("date ")]
    [InlineData(null)]
    public void Identifier_LookupRejectsAnythingNotListed(string? requested)
    {
        var sortable = new SqlIdentifierAllowlist(("date", "posted_date"));

        Assert.False(sortable.TryGet(requested, out _));
    }

    [Theory]
    [InlineData("posted_date; DROP TABLE users")]
    [InlineData("posted`date")]
    [InlineData("1abc")]
    [InlineData("")]
    public void Allowlist_RejectsColumnsThatArentPlainIdentifiers(string column)
    {
        Assert.Throws<ArgumentException>(() => new SqlIdentifierAllowlist(("key", column)));
    }
}
