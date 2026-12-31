// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using SpendTracker.Api.Security;
using SpendTracker.Data;
using SpendTracker.Data.Accounts;

namespace SpendTracker.Api.Endpoints;

internal sealed record AccountResponse(
    long Id,
    string Name,
    string? Institution,
    AccountType Type,
    string Currency,
    decimal? OpeningBalance,
    DateOnly? OpeningBalanceDate,
    bool Archived);

/// <summary>Everything an admin can set on an account. An update replaces all of it.</summary>
internal sealed record SaveAccountRequest(
    string Name,
    string? Institution,
    AccountType Type,
    string Currency,
    decimal? OpeningBalance,
    DateOnly? OpeningBalanceDate);

/// <summary>Household accounts (FR-2.1). Everyone can list them; only admins can change them.</summary>
internal static class AccountEndpoints
{
    private const int MaximumTextLength = 100;

    // The apps handle amounts as JavaScript numbers, which stay exact to four decimals below this.
    private const decimal MaximumBalance = 99_999_999_999.9999m;

    private static readonly DateOnly EarliestDate = new(1900, 1, 1);

    public static void Map(RouteGroupBuilder api, RouteGroupBuilder admin)
    {
        api.MapGet("/accounts", List)
            .WithName("listAccounts")
            .WithTags("Accounts")
            .RequireAuthorization(Policies.Member);

        admin.MapPost("/accounts", Create).WithName("createAccount");
        admin.MapPut("/accounts/{id:long}", Update).WithName("updateAccount");
        admin.MapPost("/accounts/{id:long}/archive", Archive).WithName("archiveAccount");
        admin.MapPost("/accounts/{id:long}/restore", Restore).WithName("restoreAccount");
    }

    private static async Task<Ok<AccountResponse[]>> List(ClaimsPrincipal user, [FromServices] IAccountStore accounts, CancellationToken cancellationToken)
    {
        var all = await accounts.ListAsync(user.UserId(), user.IsInRole(Roles.Admin), cancellationToken).ConfigureAwait(false);
        return TypedResults.Ok(all.Select(ToResponse).ToArray());
    }

    private static async Task<Results<Ok<AccountResponse>, ValidationProblem>> Create(
        SaveAccountRequest request, ClaimsPrincipal user, [FromServices] IAccountStore accounts, CancellationToken cancellationToken)
    {
        if (Validate(request, out var details) is { } errors)
        {
            return TypedResults.ValidationProblem(errors);
        }

        try
        {
            return TypedResults.Ok(ToResponse(await accounts.CreateAsync(details, user.UserId(), cancellationToken).ConfigureAwait(false)));
        }
        catch (SqlDuplicateKeyException)
        {
            return NameTaken();
        }
    }

    private static async Task<Results<Ok<AccountResponse>, ValidationProblem, NotFound>> Update(
        long id, SaveAccountRequest request, ClaimsPrincipal user, [FromServices] IAccountStore accounts, CancellationToken cancellationToken)
    {
        if (Validate(request, out var details) is { } errors)
        {
            return TypedResults.ValidationProblem(errors);
        }

        try
        {
            var updated = await accounts.UpdateAsync(id, details, user.UserId(), cancellationToken).ConfigureAwait(false);
            return updated is null ? TypedResults.NotFound() : TypedResults.Ok(ToResponse(updated));
        }
        catch (SqlDuplicateKeyException)
        {
            return NameTaken();
        }
        catch (AccountCurrencyLockedException)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            {
                ["currency"] = ["This account has imported transactions, so its currency can't be changed."],
            });
        }
    }

    private static Task<Results<Ok<AccountResponse>, NotFound>> Archive(
        long id, ClaimsPrincipal user, [FromServices] IAccountStore accounts, CancellationToken cancellationToken) =>
        SetArchived(id, archived: true, user, accounts, cancellationToken);

    private static Task<Results<Ok<AccountResponse>, NotFound>> Restore(
        long id, ClaimsPrincipal user, [FromServices] IAccountStore accounts, CancellationToken cancellationToken) =>
        SetArchived(id, archived: false, user, accounts, cancellationToken);

    private static async Task<Results<Ok<AccountResponse>, NotFound>> SetArchived(
        long id, bool archived, ClaimsPrincipal user, IAccountStore accounts, CancellationToken cancellationToken)
    {
        var account = await accounts.SetArchivedAsync(id, archived, user.UserId(), cancellationToken).ConfigureAwait(false);
        return account is null ? TypedResults.NotFound() : TypedResults.Ok(ToResponse(account));
    }

    /// <summary>Returns the problems by field, or null with the tidied values in <paramref name="details"/>.</summary>
    private static Dictionary<string, string[]>? Validate(SaveAccountRequest request, out AccountDetails details)
    {
        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        var name = request.Name.Trim();
        var institution = request.Institution?.Trim() is { Length: > 0 } text ? text : null;

        if (name.Length == 0)
        {
            errors["name"] = ["Enter a name."];
        }
        else if (TextProblem(name) is { } nameProblem)
        {
            errors["name"] = [nameProblem];
        }

        if (institution is not null && TextProblem(institution) is { } institutionProblem)
        {
            errors["institution"] = [institutionProblem];
        }

        if (!Currencies.IsKnown(request.Currency))
        {
            errors["currency"] = ["Choose a currency, such as AUD."];
        }

        if (request.OpeningBalance is { } balance && (Math.Abs(balance) > MaximumBalance || decimal.Round(balance, 4) != balance))
        {
            errors["openingBalance"] = ["Enter an amount below 100 billion with up to 4 decimal places."];
        }
        else if (request.OpeningBalance is null && request.OpeningBalanceDate is not null)
        {
            errors["openingBalance"] = ["Enter the balance on this date, or remove the date."];
        }

        if (request.OpeningBalanceDate < EarliestDate)
        {
            errors["openingBalanceDate"] = ["Enter a date from 1900 onwards."];
        }
        else if (request.OpeningBalance is not null && request.OpeningBalanceDate is null)
        {
            errors["openingBalanceDate"] = ["Enter the date of the opening balance."];
        }

        details = new AccountDetails(
            name,
            institution,
            request.Type,
            request.Currency,
            request is { OpeningBalance: { } amount, OpeningBalanceDate: { } date } ? new OpeningBalance(amount, date) : null);
        return errors.Count == 0 ? null : errors;
    }

    private static string? TextProblem(string text) =>
        text.Length > MaximumTextLength ? $"Use {MaximumTextLength.ToString(CultureInfo.InvariantCulture)} characters or fewer."
        : text.Any(char.IsControl) ? "Remove line breaks and other control characters."
        : null;

    private static ValidationProblem NameTaken() => TypedResults.ValidationProblem(new Dictionary<string, string[]>
    {
        ["name"] = ["Another account, possibly an archived one, already has this name."],
    });

    private static AccountResponse ToResponse(Account account) => new(
        account.Id,
        account.Details.Name,
        account.Details.Institution,
        account.Details.Type,
        account.Details.Currency,
        account.Details.OpeningBalance?.Amount,
        account.Details.OpeningBalance?.Date,
        account.Archived);
}
