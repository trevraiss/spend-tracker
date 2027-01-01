// SPDX-License-Identifier: AGPL-3.0-only

using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using SpendTracker.Api.Security;
using SpendTracker.Data.Transactions;

namespace SpendTracker.Api.Endpoints;

/// <summary>The household's transactions (FR-6.3). Everyone can read them.</summary>
internal static class TransactionEndpoints
{
    public static void Map(RouteGroupBuilder api) =>
        api.MapGet("/transactions", List)
            .WithName("listTransactions")
            .WithTags("Transactions")
            .WithDescription("One page, newest first. For the next page, send the date and ID of the last transaction as afterDate and afterId.")
            .RequireAuthorization(Policies.Member);

    private static async Task<Results<Ok<TransactionPage>, ValidationProblem>> List(
        ClaimsPrincipal user,
        [FromServices] ITransactionStore transactions,
        CancellationToken cancellationToken,
        [FromQuery] long? accountId = null,
        [FromQuery] DateOnly? afterDate = null,
        [FromQuery] long? afterId = null)
    {
        if (afterDate is null != afterId is null)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            {
                [afterDate is null ? "afterDate" : "afterId"] = ["Send both afterDate and afterId, or neither."],
            });
        }

        TransactionPosition? after = afterDate is { } date && afterId is { } id ? new(date, id) : null;
        return TypedResults.Ok(await transactions.ListAsync(
            user.UserId(), user.IsInRole(Roles.Admin), accountId, after, cancellationToken).ConfigureAwait(false));
    }
}
