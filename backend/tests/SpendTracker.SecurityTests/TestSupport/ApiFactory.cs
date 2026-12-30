// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.Lambda.APIGatewayEvents;
using Amazon.Lambda.AspNetCoreServer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using SpendTracker.Api.Security;
using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.Users;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>
/// Hosts the real API pipeline in memory. The only test substitutions are the user directory and account store
/// (in-memory) and a startup filter that plays API Gateway's part: it puts a JWT authorizer context into
/// <c>HttpContext.Items</c>, exactly where the Lambda hosting layer puts it in production.
/// </summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{
    public const string OriginSecret = "test-only-origin-secret-not-used-anywhere-else";

    /// <summary>Test-host-only header naming the subject API Gateway would have validated. Production never reads it.</summary>
    public const string TestSubjectHeader = "x-test-authorizer-sub";

    /// <summary>Test-host-only header overriding the token_use claim (defaults to "access").</summary>
    public const string TestTokenUseHeader = "x-test-authorizer-token-use";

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

    private sealed class FakeApiGatewayAuthorizer : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(static (context, nextMiddleware) =>
            {
                if (context.Request.Headers[TestSubjectHeader] is [{ } subject])
                {
                    var tokenUse = context.Request.Headers[TestTokenUseHeader] is [{ } t] ? t : "access";
                    context.Items[AbstractAspNetCoreFunction.LAMBDA_REQUEST_OBJECT] = new APIGatewayHttpApiV2ProxyRequest
                    {
                        RequestContext = new APIGatewayHttpApiV2ProxyRequest.ProxyRequestContext
                        {
                            Authorizer = new APIGatewayHttpApiV2ProxyRequest.AuthorizerDescription
                            {
                                Jwt = new APIGatewayHttpApiV2ProxyRequest.AuthorizerDescription.JwtDescription
                                {
                                    Claims = new Dictionary<string, string> { ["sub"] = subject, ["token_use"] = tokenUse },
                                },
                            },
                        },
                    };
                }

                return nextMiddleware(context);
            });
            next(app);
        };
    }
}
