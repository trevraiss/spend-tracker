// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using SpendTracker.Api;
using SpendTracker.Api.Security;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.SecurityTests;

/// <summary>SEC-2: forged identity or bypassing API Gateway (solution design §10.1).</summary>
public sealed class Sec2ForgedIdentityTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    /// <summary>SEC-2(a): identity-looking headers without an authorizer context are ignored.</summary>
    [Theory]
    [InlineData("/api/me")]
    [InlineData("/api/admin/users")]
    public async Task IdentityHeadersWithoutAuthorizerContext_AreRejected(string path)
    {
        using var client = factory.CreateApiClient(subject: null);
        client.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.");
        client.DefaultRequestHeaders.Add("x-amzn-oidc-identity", TestUsers.AdminSubject);
        client.DefaultRequestHeaders.Add("x-amzn-oidc-data", "forged");
        client.DefaultRequestHeaders.Add("x-user-id", "2");
        client.DefaultRequestHeaders.Add("x-user-sub", TestUsers.AdminSubject);
        client.DefaultRequestHeaders.Add("x-user-role", "admin");

        using var response = await client.GetAsync(path, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    /// <summary>SEC-2(a): only access tokens are accepted, even if API Gateway were misconfigured to pass ID tokens.</summary>
    [Fact]
    public async Task IdTokenClaims_AreRejected()
    {
        using var client = factory.CreateApiClient(TestUsers.AdminSubject);
        client.DefaultRequestHeaders.Add(ApiFactory.TestTokenUseHeader, "id");

        using var response = await client.GetAsync("/api/me", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    /// <summary>SEC-2(b): without the CloudFront origin header, every path is 403, before authentication runs.</summary>
    [Theory]
    [InlineData("/api/health")]
    [InlineData("/api/me")]
    [InlineData("/api/admin/users")]
    [InlineData("/api/does-not-exist")]
    public async Task MissingOriginHeader_Is403(string path)
    {
        using var client = factory.CreateApiClient(TestUsers.AdminSubject, originSecret: null);

        using var response = await client.GetAsync(path, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Theory]
    [InlineData("")]
    [InlineData("wrong")]
    [InlineData(ApiFactory.OriginSecret + " ")]
    [InlineData("TEST-ONLY-ORIGIN-SECRET-NOT-USED-ANYWHERE-ELSE")]
    public async Task WrongOriginHeader_Is403(string value)
    {
        using var client = factory.CreateApiClient(TestUsers.AdminSubject, originSecret: value);

        using var response = await client.GetAsync("/api/me", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task RepeatedOriginHeader_Is403()
    {
        using var client = factory.CreateApiClient(TestUsers.AdminSubject);
        client.DefaultRequestHeaders.Add(OriginVerifyOptions.HeaderName, "second-value");

        using var response = await client.GetAsync("/api/me", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task CorrectOriginHeader_ReachesTheApi()
    {
        using var client = factory.CreateApiClient(TestUsers.MemberSubject);

        using var response = await client.GetAsync("/api/me", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    /// <summary>SEC-2(b): a missing or weak origin secret stops the app at startup rather than letting requests through.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("too-short-secret")]
    public void MissingOrWeakOriginSecret_FailsAtStartup(string? secret)
    {
        // The host runs IStartupValidator before it serves anything. Calling it directly tests the same thing
        // without the in-memory host, whose startup failure can surface as ObjectDisposedException (a race in
        // WebApplicationFactory's minimal-hosting entry point). The validator covers only ValidateOnStart options,
        // so this also proves the check happens at startup rather than on the first request.
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["OriginVerify:Secret"] = secret })
            .Build();
        using var services = new ServiceCollection()
            .AddLogging()
            .AddSpendTrackerApi(configuration)
            .BuildServiceProvider();

        var error = Assert.Throws<OptionsValidationException>(() => services.GetRequiredService<IStartupValidator>().Validate());
        Assert.Equal(typeof(OriginVerifyOptions), error.OptionsType);
    }

    // SEC-2(c) (no test auth types in the published AOT binary) runs in CI after the linux-arm64 AOT publish.
    // SEC-2(d) (Lambda permission SourceArn is this API) is a CDK assertion in infra/test/security.
}
