// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using SpendTracker.Api.Importing;
using SpendTracker.Data.Importing;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.SecurityTests;

/// <summary>What the import review routes accept and return. Sec6UploadTests covers starting an import.</summary>
public sealed class ImportEndpointTests : IDisposable
{
    internal const string ValidFormat = """
        {"encoding":"utf-8","delimiter":",","quote":"\"","skipLines":0,"hasHeader":true,"dateFormat":"d/M/yyyy","decimalSeparator":".",
         "thousandsSeparator":null,"columns":{"date":0,"description":[1],"amount":{"mode":"signed","amount":2,"invert":false,"debit":null,
         "credit":null,"indicator":null,"debitValue":null,"creditValue":null},"currency":null,"balance":3,"reference":null}}
        """;

    private readonly ApiFactory _factory = new();

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    private FakeImporterStarter Importer => (FakeImporterStarter)_factory.Services.GetRequiredService<IImporterStarter>();

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Find_ReturnsWhatTheReviewNeeds()
    {
        var (status, body) = await SendAsync(HttpMethod.Get, "/3");

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("ready_for_review", (string?)body!["status"]);
        Assert.Equal("""{"rows":4,"transactions":2,"duplicates":1,"possibleDuplicates":1,"unreadable":1}""", body["counts"]!.ToJsonString());
        Assert.Equal(7, (int?)body["problems"]![0]!["line"]);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(ValidFormat), body["format"]));
        Assert.Equal("CAFE", (string?)body["detected"]!["sampleRows"]![0]![1]);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(HttpMethod.Get, $"/{InMemoryImportStore.MissingId}")).Status);
    }

    [Theory]
    [InlineData("", "10,11")]
    [InlineData("?after=10", "11")]
    [InlineData("?possibleDuplicates=true", "11")]
    [InlineData("?possibleDuplicates=true&after=11", "")]
    public async Task Transactions_CanBePagedAndFiltered(string query, string expected)
    {
        var (status, body) = await SendAsync(HttpMethod.Get, "/3/transactions" + query);

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(expected, string.Join(',', body!.AsArray().Select(static t => (long)t!["id"]!)));
    }

    [Fact]
    public async Task Formats_AreListedByAccount()
    {
        using var client = _factory.CreateApiClient(TestUsers.AdminSubject);
        var formats = JsonNode.Parse(await client.GetStringAsync(new Uri("/api/admin/import-formats", UriKind.Relative), Token))!;

        Assert.Equal(1, (long?)formats[0]!["accountId"]);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(ValidFormat), formats[0]!["format"]));
    }

    [Fact]
    public async Task ChoosingAFormat_StartsTheImporter()
    {
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(HttpMethod.Put, "/3/format", ValidFormat)).Status);
        Assert.Equal([3], Importer.Started);
    }

    [Theory]
    [InlineData("\"delimiter\":\",\"", "\"delimiter\":\"ab\"")]
    [InlineData("\"delimiter\":\",\"", "\"delimiter\":\"\"")]
    [InlineData("\"encoding\":\"utf-8\"", "\"encoding\":\"utf-7\"")]
    [InlineData("\"amount\":2", "\"amount\":null")]
    [InlineData("\"amount\":2", "\"amount\":0")]
    [InlineData("\"mode\":\"signed\"", "\"mode\":\"debit_credit\"")]
    [InlineData("\"description\":[1]", "\"description\":[]")]
    [InlineData("\"description\":[1]", "\"description\":[-1]")]
    public async Task ABadFormat_IsRefusedBeforeAnythingChanges(string from, string to)
    {
        var (status, problem) = await SendAsync(HttpMethod.Put, "/3/format", ValidFormat.Replace(from, to, StringComparison.Ordinal));

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.NotNull(problem!["errors"]!["format"]);
        Assert.Empty(Importer.Started);
    }

    [Fact]
    public async Task WhenTheImporterCannotStart_TheAdminCanChooseAgain()
    {
        // The test host passes on the exception that Lambda hosting turns into a 500.
        await Assert.ThrowsAsync<InvalidOperationException>(() => SendAsync(HttpMethod.Put, $"/{FakeImporterStarter.FailingId}/format", ValidFormat));

        var store = (InMemoryImportStore)_factory.Services.GetRequiredService<IImportStore>();
        Assert.Equal(FakeImporterStarter.FailingId, store.ReturnedToFormat);
    }

    [Theory]
    [InlineData("commit", """{"skip":[11]}""")]
    [InlineData("cancel", null)]
    [InlineData("rollback", null)]
    public async Task Changes_SayWhyTheyWereRefused(string action, string? body)
    {
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(HttpMethod.Post, $"/3/{action}", body)).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(HttpMethod.Post, $"/{InMemoryImportStore.MissingId}/{action}", body)).Status);
        var (status, problem) = await SendAsync(HttpMethod.Post, $"/{InMemoryImportStore.WrongStatusId}/{action}", body);
        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.NotNull(problem!["detail"]);
    }

    [Fact]
    public async Task Commit_FetchesRatesOnlyIfTheyAreMissing_AndSucceedsEvenIfThatFails()
    {
        await SendAsync(HttpMethod.Post, "/3/commit", """{"skip":[]}""");
        Assert.Equal(0, Importer.RefreshesAsked);

        for (var asked = 1; asked <= 2; asked++)
        {
            Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(HttpMethod.Post, $"/{InMemoryImportStore.NoRateId}/commit", """{"skip":[]}""")).Status);
            Assert.Equal(asked, Importer.RefreshesAsked);
        }
    }

    [Fact]
    public async Task Commit_RefusesOtherTransactions()
    {
        var (status, problem) = await SendAsync(HttpMethod.Post, "/3/commit", """{"skip":[10]}""");

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.NotNull(problem!["errors"]!["skip"]);
    }

    private async Task<(HttpStatusCode Status, JsonNode? Body)> SendAsync(HttpMethod method, string path, string? body = null)
    {
        using var client = _factory.CreateApiClient(TestUsers.AdminSubject);
        using var request = new HttpRequestMessage(method, new Uri("/api/admin/imports" + path, UriKind.Relative));
        request.Content = body is null ? null : new StringContent(body, Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request, Token);
        var text = await response.Content.ReadAsStringAsync(Token);
        return (response.StatusCode, text.Length == 0 ? null : JsonNode.Parse(text));
    }
}
