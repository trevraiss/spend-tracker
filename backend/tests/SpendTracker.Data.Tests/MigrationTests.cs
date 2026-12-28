// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;
using SpendTracker.Migrator;

namespace SpendTracker.Data.Tests;

public sealed class MigrationTests
{
    [Fact]
    public void EmbeddedMigrations_LoadInOrder_StartingAtOne()
    {
        var scripts = MigrationScript.LoadEmbedded();

        Assert.NotEmpty(scripts);
        Assert.Equal(Enumerable.Range(1, scripts.Count), scripts.Select(static s => s.Version));
        Assert.All(scripts, static s => Assert.NotEmpty(s.Statements));
        Assert.All(scripts.SelectMany(static s => s.Statements), static st => Assert.DoesNotContain(";\n", st, StringComparison.Ordinal));
    }

    [Fact]
    public void SplitStatements_SplitsAtLineEndSemicolons_AndDropsCommentLines()
    {
        var statements = MigrationScript.SplitStatements("""
            -- a comment
            CREATE TABLE a (
              id INT
            );

              -- indented comment
            INSERT INTO a VALUES (1);
            """.ReplaceLineEndings("\n"));

        Assert.Equal(["CREATE TABLE a (\n  id INT\n)", "INSERT INTO a VALUES (1)"], statements);
    }

    [Fact]
    public void SplitStatements_RejectsUnterminatedStatement()
    {
        Assert.Throws<InvalidOperationException>(() => MigrationScript.SplitStatements("CREATE TABLE a (id INT)"));
    }

    [Theory]
    [InlineData("1_users.sql")]
    [InlineData("0001-users.sql")]
    [InlineData("0001_Users.sql")]
    [InlineData("0001_users.SQL")]
    public void Parse_RejectsBadFileNames(string name)
    {
        Assert.Throws<InvalidOperationException>(() => MigrationScript.Parse(name, "SELECT 1;"));
    }

    [Fact]
    public void Checksum_IgnoresLineEndingStyle()
    {
        Assert.Equal(
            MigrationScript.Parse("0001_a.sql", "SELECT 1;\n").Checksum,
            MigrationScript.Parse("0001_a.sql", "SELECT 1;\r\n").Checksum);
    }

    [Fact]
    public async Task Runner_AppliesOnlyPendingMigrations_AndRecordsThem()
    {
        var one = MigrationScript.Parse("0001_one.sql", "CREATE TABLE one (id INT);");
        var two = MigrationScript.Parse("0002_two.sql", "CREATE TABLE two (id INT);\nCREATE TABLE two_b (id INT);");
        var executor = new RecordingExecutor { Applied = { [1] = one.Checksum } };

        var applied = await new MigrationRunner(executor).ApplyAsync([one, two], TestContext.Current.CancellationToken);

        Assert.Equal([two], applied);
        Assert.Contains("CREATE TABLE two (id INT)", executor.Statements);
        Assert.Contains("CREATE TABLE two_b (id INT)", executor.Statements);
        Assert.DoesNotContain("CREATE TABLE one (id INT)", executor.Statements);
        var insert = Assert.Single(executor.Inserts);
        Assert.Equal([2, "two", two.Checksum], insert);
    }

    [Fact]
    public async Task Runner_RefusesWhenAnAppliedMigrationChanged()
    {
        var one = MigrationScript.Parse("0001_one.sql", "CREATE TABLE one (id INT);");
        var executor = new RecordingExecutor { Applied = { [1] = new string('0', 64) } };

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => new MigrationRunner(executor).ApplyAsync([one], TestContext.Current.CancellationToken));
        Assert.Empty(executor.Inserts);
    }

    [Fact]
    public async Task Runner_RefusesWhenTheDatabaseIsNewerThanTheBuild()
    {
        var one = MigrationScript.Parse("0001_one.sql", "CREATE TABLE one (id INT);");
        var executor = new RecordingExecutor { Applied = { [1] = one.Checksum, [2] = new string('a', 64) } };

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => new MigrationRunner(executor).ApplyAsync([one], TestContext.Current.CancellationToken));
    }

    private sealed class RecordingExecutor : ISqlExecutor
    {
        public Dictionary<long, string> Applied { get; } = [];

        public List<string> Statements { get; } = [];

        public List<IReadOnlyList<object?>> Inserts { get; } = [];

        public Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default)
        {
            var text = sql.ToString();
            if (text.StartsWith("INSERT INTO schema_migrations", StringComparison.Ordinal))
            {
                Inserts.Add(sql.Parameters);
            }
            else
            {
                Statements.Add(text);
            }

            return Task.FromResult(1L);
        }

        public Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default)
        {
            var ordinals = new Dictionary<string, int> { ["version"] = 0, ["checksum"] = 1 };
            IReadOnlyList<SqlRow> rows = [.. Applied.Select(a => new SqlRow(ordinals, [a.Key, a.Value]))];
            return Task.FromResult(rows);
        }
    }
}
