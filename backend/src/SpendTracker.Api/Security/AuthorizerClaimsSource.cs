// SPDX-License-Identifier: AGPL-3.0-only

using System.Diagnostics.CodeAnalysis;
using Amazon.Lambda.APIGatewayEvents;
using Amazon.Lambda.AspNetCoreServer;

namespace SpendTracker.Api.Security;

/// <summary>Reads the caller's Cognito subject from the API Gateway JWT authorizer context.</summary>
internal interface IAuthorizerClaimsSource
{
    bool TryGetSubject(HttpContext context, [NotNullWhen(true)] out string? subject);
}

/// <summary>
/// Production source. The Lambda hosting layer stores the original API Gateway event in
/// <c>HttpContext.Items</c>; claims there were put by API Gateway after it validated the JWT.
/// Request headers are never consulted, so a client can't assert an identity (SEC-2).
/// Outside Lambda there is no event, so every request is anonymous.
/// </summary>
internal sealed class LambdaAuthorizerClaimsSource : IAuthorizerClaimsSource
{
    public bool TryGetSubject(HttpContext context, [NotNullWhen(true)] out string? subject)
    {
        subject = null;
        if (!context.Items.TryGetValue(AbstractAspNetCoreFunction.LAMBDA_REQUEST_OBJECT, out var item)
            || item is not APIGatewayHttpApiV2ProxyRequest request
            || request.RequestContext?.Authorizer?.Jwt?.Claims is not { } claims)
        {
            return false;
        }

        // Only Cognito access tokens are accepted; ID tokens carry token_use=id.
        if (!claims.TryGetValue("token_use", out var tokenUse) || !string.Equals(tokenUse, "access", StringComparison.Ordinal))
        {
            return false;
        }

        if (claims.TryGetValue("sub", out var sub) && !string.IsNullOrWhiteSpace(sub))
        {
            subject = sub;
            return true;
        }

        return false;
    }
}
