// SPDX-License-Identifier: AGPL-3.0-only

using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using SpendTracker.Api.Importing;
using SpendTracker.Api.Security;
using SpendTracker.Data.Importing;

namespace SpendTracker.Api.Endpoints;

internal sealed record StartImportRequest(long AccountId, string FileName);

/// <summary>The new import, and the form to upload its file with. Post the fields first and the file last, within five minutes.</summary>
internal sealed record StartImportResponse(long Id, string UploadUrl, IReadOnlyDictionary<string, string> UploadFields);

/// <summary>Bank file imports (FR-3.1). Only admins can import.</summary>
internal static class ImportEndpoints
{
    private const int MaximumFileNameLength = 255;

    public static void Map(RouteGroupBuilder admin) =>
        admin.MapPost("/imports", Start).WithName("startImport");

    private static async Task<Results<Ok<StartImportResponse>, ValidationProblem>> Start(
        StartImportRequest request,
        ClaimsPrincipal user,
        [FromServices] IImportStore imports,
        [FromServices] IImportUploads uploads,
        CancellationToken cancellationToken)
    {
        var fileName = request.FileName.Trim();
        if (fileName.Length is 0 or > MaximumFileNameLength || fileName.Any(char.IsControl))
        {
            return Problem("fileName", "Choose a file with a name of up to 255 characters.");
        }

        var result = await imports.StartAsync(request.AccountId, fileName, user.UserId(), cancellationToken).ConfigureAwait(false);
        switch (result.Outcome)
        {
            case StartImportOutcome.Started:
                var form = await uploads.CreateFormAsync(result.ImportId).ConfigureAwait(false);
                return TypedResults.Ok(new StartImportResponse(result.ImportId, form.Url, form.Fields));
            case StartImportOutcome.UnknownAccount:
                return Problem("accountId", "Choose an account.");
            case StartImportOutcome.ArchivedAccount:
                return Problem("accountId", "This account is archived. Restore it before importing.");
            case StartImportOutcome.UnfinishedImport:
                return Problem("accountId", "This account has an unfinished import. Finish or cancel it first.");
            default:
                throw new InvalidOperationException("Unknown import outcome.");
        }
    }

    private static ValidationProblem Problem(string field, string message) =>
        TypedResults.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });
}
