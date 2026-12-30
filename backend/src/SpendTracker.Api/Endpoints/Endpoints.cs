// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using SpendTracker.Api.Security;
using SpendTracker.Data.Users;

namespace SpendTracker.Api.Endpoints;

/// <summary>
/// Every endpoint names its policy explicitly; only /api/health is anonymous (SEC-1).
/// New admin routes must also be added to SpendTracker.SecurityTests/admin-routes.txt.
/// </summary>
internal static class EndpointMappings
{
    public static IEndpointRouteBuilder MapSpendTrackerEndpoints(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/health", static () => TypedResults.Ok(new HealthResponse("ok")))
            .WithName("getHealth")
            .WithTags("System")
            .AllowAnonymous();

        api.MapGet("/about", static ([FromServices] AboutResponse about) => TypedResults.Ok(about))
            .WithName("getAbout")
            .WithTags("System")
            .RequireAuthorization(Policies.Member);

        api.MapGet("/me", GetMe)
            .WithName("getMe")
            .WithTags("Users")
            .RequireAuthorization(Policies.Member);

        var admin = api.MapGroup("/admin").WithTags("Admin").RequireAuthorization(Policies.Admin);
        admin.MapGet("/users", ListUsers)
            .WithName("listUsers");

        AccountEndpoints.Map(api, admin);

        return app;
    }

    private static Ok<MeResponse> GetMe(ClaimsPrincipal user) => TypedResults.Ok(new MeResponse(
        long.Parse(user.FindFirstValue(SpendTrackerClaims.UserId)!, CultureInfo.InvariantCulture),
        user.FindFirstValue(ClaimTypes.Email)!,
        user.FindFirstValue(ClaimTypes.Name),
        user.IsInRole(Roles.Admin) ? Roles.Admin : Roles.Member));

    private static async Task<Ok<UserSummary[]>> ListUsers(IUserDirectory users, CancellationToken cancellationToken)
    {
        var all = await users.ListAsync(cancellationToken).ConfigureAwait(false);
        return TypedResults.Ok(all.Select(static u => new UserSummary(
            u.Id,
            u.Email,
            u.DisplayName,
            u.Role == UserRole.Admin ? Roles.Admin : Roles.Member,
            u.Status == UserStatus.Active ? "active" : "disabled")).ToArray());
    }
}
