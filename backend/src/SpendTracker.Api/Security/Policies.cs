// SPDX-License-Identifier: AGPL-3.0-only

using Microsoft.AspNetCore.Authorization;

namespace SpendTracker.Api.Security;

internal static class Roles
{
    public const string Admin = "admin";
    public const string Member = "member";
}

/// <summary>
/// Deny by default (SEC-1). The fallback policy covers any endpoint that forgets to name a policy,
/// and the route inventory test fails the build if one does.
/// </summary>
internal static class Policies
{
    public const string Member = nameof(Member);
    public const string Admin = nameof(Admin);

    public static IServiceCollection AddSpendTrackerAuthorization(this IServiceCollection services)
    {
        services.AddAuthorizationBuilder()
            .SetFallbackPolicy(new AuthorizationPolicyBuilder(AuthorizerAuthenticationHandler.SchemeName)
                .RequireAuthenticatedUser()
                .Build())
            .AddPolicy(Member, static p => p
                .AddAuthenticationSchemes(AuthorizerAuthenticationHandler.SchemeName)
                .RequireAuthenticatedUser()
                .RequireRole(Roles.Member, Roles.Admin))
            .AddPolicy(Admin, static p => p
                .AddAuthenticationSchemes(AuthorizerAuthenticationHandler.SchemeName)
                .RequireAuthenticatedUser()
                .RequireRole(Roles.Admin));
        return services;
    }
}
