// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Text;
using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.ExchangeRates;
using SpendTracker.Data.Importing;
using SpendTracker.Domain.Importing;
using SpendTracker.Importer;
using SpendTracker.Migrator;

namespace SpendTracker.IntegrationTests;

/// <summary>The whole import, from an uploaded file to commit and undo, on a real server. Only S3 is a substitute.</summary>
public sealed class ImporterTests(MySqlServer server) : IClassFixture<MySqlServer>
{
    private const string Password = "importer-password_with.allowed=chars";

    private const string January = """
        Date,Description,Amount,Balance
        28/01/2026,"CAFE, NEWTOWN",-4.50,1000.00
        28/01/2026,"CAFE, NEWTOWN",-4.50,995.50
        30/01/2026,Näidis Grocer 🛒,"-1,054.20",-58.70
        31/01/2026,HARBOUR CAFE,-9.00,-67.70
        31/01/2026,SALARY,not a number,0.00

        """;

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Fact]
    public async Task FirstImport_AsksForTheFormat_ThenNeedsACommit_AndRemembersTheFormat()
    {
        var t = await SetUpAsync("First");
        var id = await t.UploadAsync(January);

        var asked = await t.FindAsync(id);
        Assert.Equal(ImportStatus.AwaitingFormat, asked.Import.Status);
        Assert.Null(asked.Import.Counts);
        Assert.Equal(["Date", "Description", "Amount", "Balance"], asked.Detected!.ColumnNames);
        var format = asked.Detected.Suggestion!;

        await t.ChooseAsync(id, format);

        var ready = await t.FindAsync(id);
        Assert.Equal((ImportStatus.ReadyForReview, new ImportCounts(5, 4, 0, 0, 1)), (ready.Import.Status, ready.Import.Counts));
        Assert.Equal([new ImportProblem(6, "The amount isn't a number in the chosen format.")], ready.Problems);
        Assert.Equal(["CAFE, NEWTOWN", "CAFE, NEWTOWN", "Näidis Grocer 🛒", "HARBOUR CAFE"], (await t.TransactionsAsync(id)).Select(static r => r.Description));
        Assert.Null(await t.AccountFormatAsync());

        Assert.Equal(ImportChangeOutcome.Done, await t.Imports.CommitAsync(id, [], t.UserId, Token));

        var rows = await t.Database.QueryAsync(
            Sql.Of($"SELECT posted_date, description_norm, amount, currency, balance, state FROM transactions WHERE import_batch_id = {id} ORDER BY id"), Token);
        Assert.Equal(
            (new DateOnly(2026, 1, 30), "NÄIDIS GROCER 🛒", -1054.2m, "AUD", -58.7m, "committed"),
            (rows[2].GetDate("posted_date"), rows[2].GetString("description_norm"), rows[2].GetDecimal("amount"), rows[2].GetString("currency"),
                rows[2].GetDecimal("balance"), rows[2].GetString("state")));
        Assert.NotNull(await t.AccountFormatAsync());
        Assert.Equal(format.DateFormat, Assert.Single(await t.Imports.ListFormatsAsync(Token), f => f.AccountId == t.AccountId).Format.DateFormat);
        Assert.Null((await t.FindAsync(id)).Detected);
        Assert.Equal(["import.start", "import.format", "import.commit"], await t.AuditAsync(id));

        // The next file is read without asking. Importing it again adds nothing.
        var again = await t.UploadAsync(January);
        Assert.Equal(new ImportCounts(5, 0, 4, 0, 1), (await t.FindAsync(again)).Import.Counts);
    }

    [Fact]
    public async Task PossibleDuplicates_AreLeftOutOnlyIfTheAdminSaysSo_AndUndoRemovesOnlyThatImport()
    {
        var t = await SetUpAsync("Duplicates");
        var first = await t.ImportAsync("Date,Description,Amount\n28/01/2026,HARBOUR CAFE PENDING,-9.00\n28/01/2026,RENT PENDING,-500.00\n");
        var second = await t.UploadAsync("Date,Description,Amount\n29/01/2026,HARBOUR CAFE PENDING.,-9.00\n30/01/2026,RENT PENDING.,-500.00\n31/01/2026,NEW SHOP,-1.00\n");

        var marked = await t.Imports.ListTransactionsAsync(second, possibleDuplicatesOnly: true, 0, Token);
        Assert.Equal(
            [new DuplicateCandidate(new DateOnly(2026, 1, 28), "HARBOUR CAFE PENDING", -9m), new DuplicateCandidate(new DateOnly(2026, 1, 28), "RENT PENDING", -500m)],
            marked.Select(static m => m.PossibleDuplicateOf));
        var all = await t.TransactionsAsync(second);

        // Only a possible duplicate can be left out, and a refused commit changes nothing.
        Assert.Equal(ImportChangeOutcome.UnknownTransaction, await t.Imports.CommitAsync(second, [marked[0].Id, all[2].Id], t.UserId, Token));
        Assert.Equal((3, ImportStatus.ReadyForReview), ((await t.TransactionsAsync(second)).Count, (await t.FindAsync(second)).Import.Status));

        Assert.Equal(ImportChangeOutcome.Done, await t.Imports.CommitAsync(second, [marked[0].Id, marked[0].Id], t.UserId, Token));
        Assert.Equal(new ImportCounts(3, 2, 1, 1, 0), (await t.FindAsync(second)).Import.Counts);

        Assert.Equal(ImportChangeOutcome.Done, await t.Imports.RollBackAsync(first, t.UserId, Token));
        Assert.Empty(await t.TransactionsAsync(first));
        Assert.Equal(["RENT PENDING.", "NEW SHOP"], (await t.TransactionsAsync(second)).Select(static r => r.Description));
        Assert.Equal(ImportStatus.RolledBack, (await t.FindAsync(first)).Import.Status);
        Assert.Equal(ImportChangeOutcome.WrongStatus, await t.Imports.RollBackAsync(first, t.UserId, Token));
        Assert.Equal(["import.start", "import.format", "import.commit", "import.rollback"], await t.AuditAsync(first));
    }

    [Fact]
    public async Task ReadingAgainWithAnotherFormat_ReplacesTheRows()
    {
        var t = await SetUpAsync("Again");
        var id = await t.UploadAsync("Date,Description,Amount\n03/02/2026,CAFE,-4.50\n");
        var format = (await t.FindAsync(id)).Detected!.Suggestion!;
        await t.ChooseAsync(id, format);
        Assert.Equal(new DateOnly(2026, 2, 3), Assert.Single(await t.TransactionsAsync(id)).Date);

        await t.ChooseAsync(id, format with { DateFormat = "M/d/yyyy" });

        Assert.Equal(new DateOnly(2026, 3, 2), Assert.Single(await t.TransactionsAsync(id)).Date);
    }

    [Fact]
    public async Task AFormatThatDoesNotFit_IsAskedForAgain()
    {
        var t = await SetUpAsync("Misfit");
        await t.ImportAsync("Date,Description,Amount\n28/01/2026,CAFE,-4.50\n");

        // The bank changed its layout, so the remembered format reads nothing.
        var changed = await t.UploadAsync("Description;Date;Amount\nCAFE;2026-02-01;-4,50\n");

        var asked = await t.FindAsync(changed);
        Assert.Equal(ImportStatus.AwaitingFormat, asked.Import.Status);
        Assert.StartsWith("No rows could be read with this format.", asked.Error, StringComparison.Ordinal);
        Assert.Equal("yyyy-M-d", asked.Detected!.Suggestion!.DateFormat);
    }

    [Fact]
    public async Task AFileThatIsNotCsv_FailsTheImport_AndTheAccountCanStartAnother()
    {
        var t = await SetUpAsync("Binary");
        var id = await t.UploadAsync("PK\0\0not a statement");

        var failed = await t.FindAsync(id);
        Assert.Equal(ImportStatus.Failed, failed.Import.Status);
        Assert.StartsWith("This isn't a plain CSV file.", failed.Error, StringComparison.Ordinal);
        Assert.NotEqual(ImportStatus.Failed, (await t.FindAsync(await t.UploadAsync(January))).Import.Status);
    }

    /// <summary>SEC-6: only the first file for a waiting import is read. Repeated events change nothing.</summary>
    [Fact]
    public async Task OtherFiles_AreDeleted_AndRepeatedEventsDoNothing()
    {
        var t = await SetUpAsync("Events");
        var id = await t.UploadAsync(January);
        var key = ImportFiles.KeyFor(id);

        await t.ArriveAsync(key, "v1");
        Assert.Empty(t.Files.Deleted);

        await t.ArriveAsync(key, "v2", January.Replace("CAFE", "CHANGED", StringComparison.Ordinal));
        await t.ArriveAsync(ImportFiles.KeyFor(long.MaxValue), "v1");
        await t.ArriveAsync($"imports/{id}/other.csv", "v1");
        await t.ArriveAsync($"imports/0{id}/source.csv", "v1");
        Assert.Equal([$"{key}@v2", "imports/9223372036854775807/source.csv@v1", $"imports/{id}/other.csv@v1", $"imports/0{id}/source.csv@v1"], t.Files.Deleted);

        await t.ChooseAsync(id, (await t.FindAsync(id)).Detected!.Suggestion!);
        await t.Handler.HandleAsync(new ImporterEvent(ImportId: id), Token);
        Assert.Equal("CAFE, NEWTOWN", (await t.TransactionsAsync(id))[0].Description);

        Assert.Equal(ImportChangeOutcome.Done, await t.Imports.CancelAsync(id, t.UserId, Token));
        Assert.Empty(await t.TransactionsAsync(id));
        await t.Handler.HandleAsync(new ImporterEvent(ImportId: id), Token);
        Assert.Equal(ImportStatus.Cancelled, (await t.FindAsync(id)).Import.Status);
    }

    [Fact]
    public async Task WhileRowsAreBeingSaved_ChangesAreRefusedStraightAway()
    {
        var t = await SetUpAsync("Busy");
        var id = await t.UploadAsync(January);

        var outcome = await t.Database.InTransactionAsync(
            async (transaction, token) =>
            {
                await transaction.QueryAsync(Sql.Of($"SELECT id FROM import_batches WHERE id = {id} FOR UPDATE"), token);
                return await t.Imports.CancelAsync(id, t.UserId, token);
            },
            Token);

        Assert.Equal(ImportChangeOutcome.Busy, outcome);
        Assert.Equal(ImportChangeOutcome.UnknownImport, await t.Imports.CancelAsync(long.MaxValue, t.UserId, Token));
    }

    [Fact]
    public async Task Currency_IsLockedWhileThereIsImportedData()
    {
        var t = await SetUpAsync("Currency");
        var accounts = new AccountRepository(t.Database);
        var euros = new AccountDetails("Currency", null, AccountType.Transaction, "EUR", OpeningBalance: null);
        var id = await t.UploadAsync(January);
        await Assert.ThrowsAsync<AccountCurrencyLockedException>(() => accounts.UpdateAsync(t.AccountId, euros, t.UserId, Token));
        await t.ChooseAsync(id, (await t.FindAsync(id)).Detected!.Suggestion!);
        await t.Imports.CommitAsync(id, [], t.UserId, Token);
        await Assert.ThrowsAsync<AccountCurrencyLockedException>(() => accounts.UpdateAsync(t.AccountId, euros, t.UserId, Token));
        Assert.NotNull(await accounts.UpdateAsync(t.AccountId, euros with { Currency = "AUD", Institution = "Example" }, t.UserId, Token));

        await t.Imports.RollBackAsync(id, t.UserId, Token);
        Assert.Equal("EUR", (await accounts.UpdateAsync(t.AccountId, euros, t.UserId, Token))!.Details.Currency);
    }

    /// <summary>FR-3.9: 20,000 rows, then a file that overlaps all of them.</summary>
    [Fact]
    public async Task ALargeHistory_IsSavedAndComparedCompletely()
    {
        var t = await SetUpAsync("Large");
        var start = new DateOnly(2020, 1, 1);
        var csv = new StringBuilder("Date,Description,Amount\n");
        for (var i = 0; i < 20_000; i++)
        {
            csv.Append(CultureInfo.InvariantCulture, $"{start.AddDays(i / 10):dd/MM/yyyy},SHOP {i % 40},-{i % 97}.25\n");
        }

        var id = await t.ImportAsync(csv.ToString());
        Assert.Equal(new ImportCounts(20_000, 20_000, 0, 0, 0), (await t.FindAsync(id)).Import.Counts);
        var page = await t.TransactionsAsync(id);
        Assert.Equal(ImportRepository.PageSize, page.Count);
        Assert.Equal("SHOP 1", page[1].Description);

        var again = await t.UploadAsync(csv.ToString());
        Assert.Equal(new ImportCounts(20_000, 0, 20_000, 0, 0), (await t.FindAsync(again)).Import.Counts);
    }

    private async Task<Tester> SetUpAsync(string accountName)
    {
        var admin = server.Admin();
        await new MigrationRunner(admin).ApplyAsync(MigrationScript.LoadEmbedded(), Token);
        await DatabaseSetup.EnsureAppUserAsync(admin, MySqlServer.DatabaseName, Password, Token);
        await DatabaseSetup.EnsureFirstAdminAsync(admin, "sub-1", "admin@example.com", Token);
        var user = await admin.QueryAsync(Sql.Of($"SELECT id FROM users WHERE cognito_sub = 'sub-1'"), Token);
        var userId = user[0].GetInt64("id");
        var database = server.As("app", Password);
        var account = await new AccountRepository(database).CreateAsync(
            new AccountDetails(accountName, null, AccountType.Transaction, "AUD", OpeningBalance: null), userId, Token);
        return new Tester(database, userId, account.Id);
    }

    private sealed class Tester(ISqlDatabase database, long userId, long accountId)
    {
        private readonly List<string> _log = [];

        public ISqlDatabase Database => database;

        public long UserId => userId;

        public long AccountId => accountId;

        public ImportRepository Imports { get; } = new(database, new BaseCurrency("AUD"));

        public InMemoryFiles Files { get; } = new();

        public ImportHandler Handler => new(new ImportReadRepository(database), Files, _log.Add);

        public async Task<long> UploadAsync(string csv)
        {
            var started = await Imports.StartAsync(accountId, "statement.csv", userId, Token);
            Assert.Equal(StartImportOutcome.Started, started.Outcome);
            await ArriveAsync(ImportFiles.KeyFor(started.ImportId), "v1", csv);
            return started.ImportId;
        }

        /// <summary>Uploads and commits, choosing the suggested format if asked.</summary>
        public async Task<long> ImportAsync(string csv)
        {
            var id = await UploadAsync(csv);
            if (await FindAsync(id) is { Import.Status: ImportStatus.AwaitingFormat } asked)
            {
                await ChooseAsync(id, asked.Detected!.Suggestion!);
            }

            Assert.Equal(ImportChangeOutcome.Done, await Imports.CommitAsync(id, [], userId, Token));
            return id;
        }

        public Task ArriveAsync(string key, string version, string? csv = null)
        {
            if (csv is not null)
            {
                Files.Stored[$"{key}@{version}"] = Encoding.UTF8.GetBytes(csv);
            }

            return Handler.HandleAsync(new ImporterEvent(Detail: new ObjectCreated(new StoredFile(key, version))), Token);
        }

        public async Task ChooseAsync(long id, ImportFormatDocument format)
        {
            Assert.Equal(ImportChangeOutcome.Done, await Imports.ChooseFormatAsync(id, format, userId, Token));
            await Handler.HandleAsync(new ImporterEvent(ImportId: id), Token);
        }

        public async Task<ImportDetails> FindAsync(long id) => (await Imports.FindAsync(id, Token))!;

        public Task<IReadOnlyList<ImportedTransaction>> TransactionsAsync(long id) =>
            Imports.ListTransactionsAsync(id, possibleDuplicatesOnly: false, 0, Token);

        public async Task<string?> AccountFormatAsync() =>
            (await database.QueryAsync(Sql.Of($"SELECT import_format FROM accounts WHERE id = {accountId}"), Token))[0].GetStringOrNull("import_format");

        public async Task<IEnumerable<string>> AuditAsync(long id) =>
            (await database.QueryAsync(Sql.Of($"SELECT action FROM audit_log WHERE entity_type = 'import' AND entity_id = {id} ORDER BY id"), Token))
            .Select(static r => r.GetString("action"));
    }

    private sealed class InMemoryFiles : IUploadedFiles
    {
        public Dictionary<string, byte[]> Stored { get; } = [];

        public List<string> Deleted { get; } = [];

        public Task<byte[]?> ReadAsync(string key, string version, CancellationToken cancellationToken) =>
            Task.FromResult(Stored.GetValueOrDefault($"{key}@{version}"));

        public Task DeleteAsync(string key, string version, CancellationToken cancellationToken)
        {
            Deleted.Add($"{key}@{version}");
            return Task.CompletedTask;
        }
    }
}
