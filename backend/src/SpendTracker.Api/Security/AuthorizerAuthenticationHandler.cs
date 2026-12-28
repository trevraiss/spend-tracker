// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using SpendTracker.Data.Users;

namespace SpendTracker.Api.Security;

/// <summary>
/// Builds the user principal from the authorizer subject plus the <c>users</c> table.
/// Unknown and disabled users fail authentication (401), so they never reach authorisation.
/// </summary>
internal sealed class AuthorizerAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    IAuthorizerClaimsSource claimsSource,
    IUserDirectory users)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "ApiGatewayAuthorizer";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!claimsSource.TryGetSubject(Context, out var subject))
        {
            return AuthenticateResult.NoResult();
        }

        var user = await users.FindBySubjectAsync(subject, Context.RequestAborted).ConfigureAwait(false);
        if (user is not { Status: UserStatus.Active })
        {
            // Deliberately vague: don't reveal whether the account exists.
            return AuthenticateResult.Fail("User is not active.");
        }

        var identity = new ClaimsIdentity(
            [
                new Claim(SpendTrackerClaims.UserId, user.Id.ToString(CultureInfo.InvariantCulture)),
                new Claim(SpendTrackerClaims.Subject, user.Subject),
                new Claim(ClaimTypes.Email, user.Email),
                new Claim(ClaimTypes.Role, user.Role == UserRole.Admin ? Roles.Admin : Roles.Member),
            ],
            SchemeName,
            SpendTrackerClaims.Subject,
            ClaimTypes.Role);
        if (user.DisplayName is { } displayName)
        {
            identity.AddClaim(new Claim(ClaimTypes.Name, displayName));
        }

        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }
}

internal static class SpendTrackerClaims
{
    public const string UserId = "spendtracker:user_id";
    public const string Subject = "sub";
}
