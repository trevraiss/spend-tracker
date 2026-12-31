// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Amazon;
using Amazon.Runtime;
using Amazon.S3;
using SpendTracker.Api.Importing;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.SecurityTests;

/// <summary>SEC-6: upload abuse (solution design §10.1). Also covers what the import routes accept and return.</summary>
public sealed class Sec6UploadTests : IDisposable
{
    private const string KeyArn = "arn:aws:kms:ap-southeast-2:000000000000:key/test";

    private readonly ApiFactory _factory = new();

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    public void Dispose() => _factory.Dispose();

    /// <summary>SEC-6(a): S3 enforces exactly these conditions, so nothing may be missing or loosened.</summary>
    [Theory]
    [InlineData("ap-southeast-2")]
    [InlineData("us-east-1")]
    public async Task SignedPolicy_AllowsOneSmallEncryptedFileAtOneKeyForFiveMinutes(string region)
    {
        var before = DateTimeOffset.UtcNow;
        using var client = new AmazonS3Client(new SessionAWSCredentials("AKIDEXAMPLE", "secret", "session"), RegionEndpoint.GetBySystemName(region));
        var form = await new S3ImportUploads(client, new ImportUploadOptions("test-imports", KeyArn), TimeProvider.System).CreateFormAsync(42);
        var after = DateTimeOffset.UtcNow;

        // The apps' Content Security Policy allows only this form of the bucket's address.
        Assert.Equal($"https://test-imports.s3.{region}.amazonaws.com", form.Url.TrimEnd('/'));
        Assert.Equal("imports/42/source.csv", form.Fields["key"]);

        var policy = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(form.Fields.Single(f => f.Key.Equals("policy", StringComparison.OrdinalIgnoreCase)).Value)))!;
        var expires = policy["expiration"]!.GetValue<DateTimeOffset>();
        Assert.InRange(expires, before.AddMinutes(5).AddSeconds(-1), after.AddMinutes(5).AddSeconds(1));

        var conditions = policy["conditions"]!.AsArray();
        Assert.Equal(["""["content-length-range",1,10485760]"""], conditions.Where(static c => c is JsonArray a && (string?)a[0] == "content-length-range").Select(static c => c!.ToJsonString()));
        Assert.DoesNotContain(conditions, static c => c is JsonArray a && (string?)a[0] == "starts-with");

        var exact = conditions.Select(Exact).OfType<(string Name, string Value)>().ToDictionary(static c => c.Name, static c => c.Value, StringComparer.OrdinalIgnoreCase);
        Assert.Equal("test-imports", exact["bucket"]);
        Assert.Equal("imports/42/source.csv", exact["key"]);
        Assert.Equal("text/csv", exact["Content-Type"]);
        Assert.Equal("aws:kms", exact["x-amz-server-side-encryption"]);
        Assert.Equal(KeyArn, exact["x-amz-server-side-encryption-aws-kms-key-id"]);

        // Anything the browser is told to send must be covered, or S3 refuses the whole form.
        Assert.All(
            form.Fields.Keys.Where(static k => !k.Equals("policy", StringComparison.OrdinalIgnoreCase) && !k.Equals("x-amz-signature", StringComparison.OrdinalIgnoreCase)),
            k => Assert.Contains(k, exact.Keys, StringComparer.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task Start_ReturnsTheUploadForm()
    {
        var (status, body) = await StartAsync("""{"accountId":1,"fileName":" statement.csv "}""");

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(
            """{"id":1,"uploadUrl":"https://imports.example.test/","uploadFields":{"key":"imports/1/source.csv"}}""", body!.ToJsonString());
    }

    [Theory]
    [InlineData("""{"accountId":99,"fileName":"a.csv"}""", "accountId")]
    [InlineData("""{"accountId":1,"fileName":"  "}""", "fileName")]
    [InlineData("""{"accountId":1,"fileName":"two\nlines.csv"}""", "fileName")]
    public async Task Start_ReportsTheInvalidField(string request, string field)
    {
        var (status, problem) = await StartAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Equal([field], problem!["errors"]!.AsObject().Select(static e => e.Key));
    }

    [Fact]
    public async Task Start_RefusesALongFileNameAndAnArchivedAccount()
    {
        Assert.Equal(HttpStatusCode.OK, (await StartAsync($$"""{"accountId":1,"fileName":"{{new string('x', 255)}}"}""")).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await StartAsync($$"""{"accountId":1,"fileName":"{{new string('x', 256)}}"}""")).Status);

        using var client = _factory.CreateApiClient(TestUsers.AdminSubject);
        using var archived = await client.PostAsync(new Uri("/api/admin/accounts/1/archive", UriKind.Relative), content: null, Token);
        Assert.Equal(HttpStatusCode.OK, archived.StatusCode);
        var (status, problem) = await StartAsync("""{"accountId":1,"fileName":"a.csv"}""");
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.NotNull(problem!["errors"]!["accountId"]);
    }

    /// <summary>S3 accepts an exact match written as {"name":"value"} or ["eq","$name","value"].</summary>
    private static (string Name, string Value)? Exact(JsonNode? condition) => condition switch
    {
        JsonObject o => (o.Single().Key, (string)o.Single().Value!),
        JsonArray a when (string?)a[0] == "eq" => (((string)a[1]!).TrimStart('$'), (string)a[2]!),
        _ => null,
    };

    private async Task<(HttpStatusCode Status, JsonNode? Body)> StartAsync(string body)
    {
        using var client = _factory.CreateApiClient(TestUsers.AdminSubject);
        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        using var response = await client.PostAsync(new Uri("/api/admin/imports", UriKind.Relative), content, Token);
        return (response.StatusCode, JsonNode.Parse(await response.Content.ReadAsStringAsync(Token)));
    }
}
