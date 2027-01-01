// SPDX-License-Identifier: AGPL-3.0-only

using System.Security.Claims;
using Amazon.Runtime;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using SpendTracker.Api.Importing;
using SpendTracker.Api.Security;
using SpendTracker.Data.Importing;

namespace SpendTracker.Api.Endpoints;

internal sealed record StartImportRequest(long AccountId, string FileName);

/// <summary>The new import, and the form to upload its file with. Post the fields first and the file last, within five minutes.</summary>
internal sealed record StartImportResponse(long Id, string UploadUrl, IReadOnlyDictionary<string, string> UploadFields);

/// <summary>An import in the list. The counts are null until the file has been read.</summary>
internal sealed record ImportSummary(long Id, long AccountId, string FileName, ImportStatus Status, DateTime CreatedAt, ImportCounts? Counts);

/// <summary>Everything about one import, to choose its format or review it.</summary>
internal sealed record ImportResponse(
    long Id,
    long AccountId,
    string FileName,
    ImportStatus Status,
    DateTime CreatedAt,
    ImportCounts? Counts,
    string? Error,
    IReadOnlyList<ImportProblem> Problems,
    ImportFormatDocument? Format,
    DetectedFormatDocument? Detected);

/// <summary>The IDs of the possible duplicates to leave out. Everything else is imported.</summary>
internal sealed record CommitImportRequest(IReadOnlyList<long> Skip);

/// <summary>Bank file imports (FR-3.1). Only admins can import.</summary>
internal static class ImportEndpoints
{
    private const int MaximumFileNameLength = 255;

    // As many as 100 pages of possible duplicates. A file with more was probably read with the wrong format.
    private const int MaximumSkipped = 20_000;

    public static void Map(RouteGroupBuilder admin)
    {
        admin.MapGet("/imports", List).WithName("listImports");
        admin.MapPost("/imports", Start).WithName("startImport");
        admin.MapGet("/import-formats", ListFormats).WithName("listImportFormats");
        admin.MapGet("/imports/{id:long}", Find).WithName("getImport");
        admin.MapGet("/imports/{id:long}/transactions", ListTransactions).WithName("listImportTransactions");
        admin.MapPut("/imports/{id:long}/format", ChooseFormat).WithName("chooseImportFormat");
        admin.MapPost("/imports/{id:long}/commit", Commit).WithName("commitImport");
        admin.MapPost("/imports/{id:long}/cancel", Cancel).WithName("cancelImport");
        admin.MapPost("/imports/{id:long}/rollback", RollBack).WithName("rollBackImport");
    }

    private static async Task<Ok<ImportSummary[]>> List([FromServices] IImportStore imports, CancellationToken cancellationToken)
    {
        var all = await imports.ListAsync(cancellationToken).ConfigureAwait(false);
        return TypedResults.Ok(all.Select(static i => new ImportSummary(i.Id, i.AccountId, i.FileName, i.Status, i.CreatedAt, i.Counts)).ToArray());
    }

    private static async Task<Ok<AccountImportFormat[]>> ListFormats([FromServices] IImportStore imports, CancellationToken cancellationToken) =>
        TypedResults.Ok((await imports.ListFormatsAsync(cancellationToken).ConfigureAwait(false)).ToArray());

    private static async Task<Results<Ok<ImportResponse>, NotFound>> Find(
        long id, [FromServices] IImportStore imports, CancellationToken cancellationToken)
    {
        var found = await imports.FindAsync(id, cancellationToken).ConfigureAwait(false);
        return found is null
            ? TypedResults.NotFound()
            : TypedResults.Ok(new ImportResponse(
                found.Import.Id, found.Import.AccountId, found.Import.FileName, found.Import.Status, found.Import.CreatedAt, found.Import.Counts,
                found.Error, found.Problems, found.Format, found.Detected));
    }

    /// <summary>One page, in file order. Pass the last ID as "after" to get the next. An empty page is the end.</summary>
    private static async Task<Ok<ImportedTransaction[]>> ListTransactions(
        long id,
        [FromServices] IImportStore imports,
        CancellationToken cancellationToken,
        [FromQuery] bool possibleDuplicates = false,
        [FromQuery] long after = 0)
    {
        var page = await imports.ListTransactionsAsync(id, possibleDuplicates, after, cancellationToken).ConfigureAwait(false);
        return TypedResults.Ok(page.ToArray());
    }

    private static async Task<Results<NoContent, ValidationProblem, NotFound, ProblemHttpResult>> ChooseFormat(
        long id,
        ImportFormatDocument request,
        ClaimsPrincipal user,
        [FromServices] IImportStore imports,
        [FromServices] IImporterStarter importer,
        CancellationToken cancellationToken)
    {
        if (request.ToFormat(out var problems) is null)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]> { ["format"] = [.. problems] });
        }

        var outcome = await imports.ChooseFormatAsync(id, request, user.UserId(), cancellationToken).ConfigureAwait(false);
        if (outcome == ImportChangeOutcome.Done)
        {
            try
            {
                await importer.StartAsync(id, cancellationToken).ConfigureAwait(false);
            }
            catch
            {
                // Nothing will read the file, so let the admin choose again. Not the request's token: it may be why this failed.
                await imports.ReadingNotStartedAsync(id, CancellationToken.None).ConfigureAwait(false);
                throw;
            }
        }

        return ToResult(outcome);
    }

    private static async Task<Results<NoContent, ValidationProblem, NotFound, ProblemHttpResult>> Commit(
        long id,
        CommitImportRequest request,
        ClaimsPrincipal user,
        [FromServices] IImportStore imports,
        [FromServices] IImporterStarter importer,
        CancellationToken cancellationToken)
    {
        if (request.Skip.Count > MaximumSkipped)
        {
            return Problem("skip", "Too many possible duplicates to leave out. Check how the file was read.");
        }

        var outcome = await imports.CommitAsync(id, request.Skip, user.UserId(), cancellationToken).ConfigureAwait(false);
        if (outcome == ImportChangeOutcome.Done && await imports.NeedsRatesAsync(id, cancellationToken).ConfigureAwait(false))
        {
            try
            {
                // Otherwise the first import in a new deployment would wait a day for its rates.
                await importer.RefreshRatesAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (AmazonClientException)
            {
                // The import is final either way, and the daily refresh will convert it.
            }
        }

        return ToResult(outcome);
    }

    private static async Task<Results<NoContent, ValidationProblem, NotFound, ProblemHttpResult>> Cancel(
        long id, ClaimsPrincipal user, [FromServices] IImportStore imports, CancellationToken cancellationToken) =>
        ToResult(await imports.CancelAsync(id, user.UserId(), cancellationToken).ConfigureAwait(false));

    private static async Task<Results<NoContent, ValidationProblem, NotFound, ProblemHttpResult>> RollBack(
        long id, ClaimsPrincipal user, [FromServices] IImportStore imports, CancellationToken cancellationToken) =>
        ToResult(await imports.RollBackAsync(id, user.UserId(), cancellationToken).ConfigureAwait(false));

    private static Results<NoContent, ValidationProblem, NotFound, ProblemHttpResult> ToResult(ImportChangeOutcome outcome) => outcome switch
    {
        ImportChangeOutcome.Done => TypedResults.NoContent(),
        ImportChangeOutcome.UnknownImport => TypedResults.NotFound(),
        ImportChangeOutcome.WrongStatus => Conflict("This import has moved on. Refresh to see its current status."),
        ImportChangeOutcome.Busy => Conflict("This import's file is being read. Try again in a moment."),
        ImportChangeOutcome.UnknownTransaction => Problem("skip", "Only this import's possible duplicates can be left out."),
        _ => throw new InvalidOperationException("Unknown import outcome."),
    };

    private static ProblemHttpResult Conflict(string detail) =>
        TypedResults.Problem(detail, statusCode: StatusCodes.Status409Conflict);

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
