// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.Lambda.APIGatewayEvents;
using Amazon.Lambda.AspNetCoreServer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>
/// Plays API Gateway's part: puts a JWT authorizer context into <c>HttpContext.Items</c>, exactly where the Lambda
/// hosting layer puts it in production. Only test hosts contain this class. Also compiled into SpendTracker.E2eHost.
/// </summary>
internal sealed class FakeApiGatewayAuthorizer : IStartupFilter
{
    /// <summary>Names the subject API Gateway would have validated. Production never reads it.</summary>
    public const string SubjectHeader = "x-test-authorizer-sub";

    /// <summary>Overrides the token_use claim (defaults to "access").</summary>
    public const string TokenUseHeader = "x-test-authorizer-token-use";

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(static (context, nextMiddleware) =>
        {
            if (context.Request.Headers[SubjectHeader] is [{ } subject])
            {
                var tokenUse = context.Request.Headers[TokenUseHeader] is [{ } t] ? t : "access";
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
