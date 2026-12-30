// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.SecurityTests;

/// <summary>What the accounts routes accept, refuse and return. SEC-1's role matrix covers who may call them.</summary>
public sealed class AccountEndpointTests : IDisposable
{
    internal const string ValidBody =
        """{"name":"Everyday","institution":"Example Bank","type":"transaction","currency":"AUD","openingBalance":-1234.5,"openingBalanceDate":"2026-01-31"}""";

    private readonly ApiFactory _factory = new();

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Create_ReturnsTheAccount_AndMembersSeeItInTheList()
    {
        var (status, created) = await SendAsync(HttpMethod.Post, "/api/admin/accounts", ValidBody);

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(
            """{"id":2,"name":"Everyday","institution":"Example Bank","type":"transaction","currency":"AUD","openingBalance":-1234.5,"openingBalanceDate":"2026-01-31","archived":false}""",
            created!.ToJsonString());

        var (_, list) = await SendAsync(HttpMethod.Get, "/api/accounts", body: null, TestUsers.MemberSubject);
        Assert.Equal([1, 2], list!.AsArray().Select(static a => (int)a!["id"]!));
    }

    [Fact]
    public async Task Create_TidiesText_AndAllowsNoInstitutionOrBalance()
    {
        var (status, created) = await SendAsync(HttpMethod.Post, "/api/admin/accounts",
            With(("name", "  Everyday "), ("institution", "  "), ("openingBalance", null), ("openingBalanceDate", null)));

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Everyday", (string?)created!["name"]);
        Assert.Null(created["institution"]);
        Assert.Null(created["openingBalance"]);
    }

    [Fact]
    public async Task ArchiveAndRestore_ChangeOnlyTheArchivedFlag()
    {
        var (_, archived) = await SendAsync(HttpMethod.Post, "/api/admin/accounts/1/archive", body: null);
        Assert.True((bool)archived!["archived"]!);
        Assert.Equal("Holiday savings", (string?)archived["name"]);

        var (_, restored) = await SendAsync(HttpMethod.Post, "/api/admin/accounts/1/restore", body: null);
        Assert.False((bool)restored!["archived"]!);
    }

    /// <summary>The field to change, its new JSON value, and the field the error belongs to.</summary>
    public static TheoryData<string, string, string> InvalidFields => new()
    {
        { "name", "\"   \"", "name" },
        { "name", $"\"{new string('x', 101)}\"", "name" },
        { "name", "\"two\\nlines\"", "name" },
        { "name", "\"HOLIDAY savings\"", "name" },
        { "institution", $"\"{new string('x', 101)}\"", "institution" },
        { "currency", "\"aud\"", "currency" },
        { "currency", "\"XXX\"", "currency" },
        { "openingBalance", "100000000000", "openingBalance" },
        { "openingBalance", "0.00001", "openingBalance" },
        { "openingBalance", "null", "openingBalance" },
        { "openingBalanceDate", "null", "openingBalanceDate" },
        { "openingBalanceDate", "\"1899-12-31\"", "openingBalanceDate" },
    };

    [Theory]
    [MemberData(nameof(InvalidFields))]
    public async Task InvalidField_IsReportedByName(string field, string json, string reported)
    {
        var body = JsonNode.Parse(ValidBody)!;
        body[field] = JsonNode.Parse(json);

        var (status, problem) = await SendAsync(HttpMethod.Post, "/api/admin/accounts", body.ToJsonString());

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Equal([reported], problem!["errors"]!.AsObject().Select(static e => e.Key));
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"name":null,"institution":null,"type":"savings","currency":"AUD","openingBalance":null,"openingBalanceDate":null}""")]
    [InlineData("""{"name":"A","institution":null,"type":"loan","currency":"AUD","openingBalance":null,"openingBalanceDate":null}""")]
    [InlineData("""{"name":"A","institution":null,"type":1,"currency":"AUD","openingBalance":null,"openingBalanceDate":null}""")]
    [InlineData("""{"name":"A","institution":null,"type":"savings","currency":"AUD","openingBalance":"5","openingBalanceDate":"2026-01-31"}""")]
    [InlineData("""{"name":"A","institution":null,"type":"savings","currency":"AUD","openingBalance":5,"openingBalanceDate":"31/01/2026"}""")]
    public async Task BodyThatBreaksTheContract_IsRefused(string body)
    {
        var (status, _) = await SendAsync(HttpMethod.Post, "/api/admin/accounts", body);

        Assert.Equal(HttpStatusCode.BadRequest, status);
    }

    [Fact]
    public async Task Update_ReplacesTheDetails_AndChecksThemLikeCreate()
    {
        var (status, updated) = await SendAsync(HttpMethod.Put, "/api/admin/accounts/1", ValidBody);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal((1, "Everyday"), ((int)updated!["id"]!, (string?)updated["name"]));

        Assert.Equal(HttpStatusCode.BadRequest, (await SendAsync(HttpMethod.Put, "/api/admin/accounts/1", With(("currency", "XXX")))).Status);
    }

    [Fact]
    public async Task Update_RefusesAnotherAccountsName()
    {
        await SendAsync(HttpMethod.Post, "/api/admin/accounts", ValidBody);

        var (status, problem) = await SendAsync(HttpMethod.Put, "/api/admin/accounts/1", ValidBody);

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.NotNull(problem!["errors"]!["name"]);
    }

    [Theory]
    [InlineData("PUT", "/api/admin/accounts/99")]
    [InlineData("POST", "/api/admin/accounts/99/archive")]
    [InlineData("POST", "/api/admin/accounts/99/restore")]
    public async Task UnknownAccount_IsNotFound(string method, string path)
    {
        var (status, _) = await SendAsync(new HttpMethod(method), path, method == "PUT" ? ValidBody : null);

        Assert.Equal(HttpStatusCode.NotFound, status);
    }

    private static string With(params (string Field, string? Value)[] changes)
    {
        var body = JsonNode.Parse(ValidBody)!;
        foreach (var (field, value) in changes)
        {
            body[field] = value;
        }

        return body.ToJsonString();
    }

    private async Task<(HttpStatusCode Status, JsonNode? Body)> SendAsync(
        HttpMethod method, string path, string? body, string subject = TestUsers.AdminSubject)
    {
        using var client = _factory.CreateApiClient(subject);
        using var request = new HttpRequestMessage(method, path);
        if (body is not null)
        {
            request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        }

        using var response = await client.SendAsync(request, Token);
        var text = await response.Content.ReadAsStringAsync(Token);
        return (response.StatusCode, text.Length == 0 ? null : JsonNode.Parse(text));
    }
}
