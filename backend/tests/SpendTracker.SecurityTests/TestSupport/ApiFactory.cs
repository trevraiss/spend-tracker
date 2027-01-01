// SPDX-License-Identifier: AGPL-3.0-only

using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using SpendTracker.Api.Importing;
using SpendTracker.Api.Security;
using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.Importing;
using SpendTracker.Data.Transactions;
using SpendTracker.Data.Users;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>
/// Hosts the real API pipeline in memory. The only test substitutions are the user directory, stores and upload forms
/// (in-memory) and a startup filter that plays API Gateway's part: it puts a JWT authorizer context into
/// <c>HttpContext.Items</c>, exactly where the Lambda hosting layer puts it in production.
/// </summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{
    public const string OriginSecret = "test-only-origin-secret-not-used-anywhere-else";

    public const string TestSubjectHeader = FakeApiGatewayAuthorizer.SubjectHeader;
    public const string TestTokenUseHeader = FakeApiGatewayAuthorizer.TokenUseHeader;

    private readonly string? _originSecret;

    public ApiFactory()
        : this(OriginSecret)
    {
    }

    internal ApiFactory(string? originSecret) => _originSecret = originSecret;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("OriginVerify:Secret", _originSecret ?? string.Empty);
        builder.ConfigureTestServices(static services =>
        {
            services.RemoveAll<ISqlDatabase>();
            services.RemoveAll<ISqlExecutor>();
            services.RemoveAll<IAccountStore>();
            services.AddSingleton<IAccountStore, InMemoryAccountStore>();
            services.Replace(ServiceDescriptor.Singleton<IImportStore, InMemoryImportStore>());
            services.Replace(ServiceDescriptor.Singleton<ITransactionStore, InMemoryTransactionStore>());
            services.Replace(ServiceDescriptor.Singleton<IImportUploads, FakeImportUploads>());
            services.Replace(ServiceDescriptor.Singleton<IImporterStarter, FakeImporterStarter>());
            services.RemoveAll<IUserDirectory>();
            services.AddSingleton<IUserDirectory>(TestUsers.Directory);
            services.AddSingleton<IStartupFilter, FakeApiGatewayAuthorizer>();
        });
    }

    /// <summary>A client that comes "through CloudFront" (correct origin header), optionally as a user.</summary>
    public HttpClient CreateApiClient(string? subject = null, string? originSecret = OriginSecret)
    {
        var client = CreateClient();
        if (originSecret is not null)
        {
            client.DefaultRequestHeaders.Add(OriginVerifyOptions.HeaderName, originSecret);
        }

        if (subject is not null)
        {
            client.DefaultRequestHeaders.Add(TestSubjectHeader, subject);
        }

        return client;
    }
}
