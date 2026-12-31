// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Security.Claims;

namespace SpendTracker.Api.Security;

internal static class ClaimsPrincipalExtensions
{
    /// <summary>The caller's row in users. The authentication handler always sets it.</summary>
    public static long UserId(this ClaimsPrincipal user) =>
        long.Parse(user.FindFirstValue(SpendTrackerClaims.UserId)!, CultureInfo.InvariantCulture);
}
