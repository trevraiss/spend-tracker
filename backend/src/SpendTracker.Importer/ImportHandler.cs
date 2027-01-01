// SPDX-License-Identifier: AGPL-3.0-only

using System.Security.Cryptography;
using SpendTracker.Data.Importing;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Importer;

/// <summary>
/// Reads one uploaded file: works out its format, or uses the one chosen or remembered, then saves its transactions for
/// review. Logs say which import and how many rows, never what's in them (NFR-S19).
/// </summary>
public sealed class ImportHandler(IImportReadStore imports, IUploadedFiles files, Action<string> log)
{
    public async Task HandleAsync(ImporterEvent request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        try
        {
            var import = request switch
            {
                { Detail.File: { } file } => await ReceiveAsync(file, cancellationToken).ConfigureAwait(false),
                { ImportId: { } id } => await imports.FindToReadAsync(id, cancellationToken).ConfigureAwait(false),
                _ => null,
            };
            if (import is not null)
            {
                await ReadAsync(import, cancellationToken).ConfigureAwait(false);
            }
        }
        catch (Exception error)
        {
            throw ImporterFailedException.Report(error, log);
        }
    }

    private async Task<ImportToRead?> ReceiveAsync(StoredFile file, CancellationToken cancellationToken)
    {
        var arrival = ImportFiles.ImportFor(file.Key) is { } id
            ? await imports.ReceiveFileAsync(id, file.VersionId, cancellationToken).ConfigureAwait(false)
            : new FileArrival(null, Unwanted: true);
        if (arrival.Unwanted)
        {
            // SEC-6: such as a second upload with the same form, or a file for an import that was cancelled.
            log("Deleting a file that no import is waiting for.");
            await files.DeleteAsync(file.Key, file.VersionId, cancellationToken).ConfigureAwait(false);
        }

        return arrival.Import;
    }

    private async Task ReadAsync(ImportToRead import, CancellationToken cancellationToken)
    {
        byte[]? file;
        try
        {
            file = await files.ReadAsync(ImportFiles.KeyFor(import.Id), import.FileVersion, cancellationToken).ConfigureAwait(false);
        }
        catch (StatementFileException error)
        {
            await FailAsync(import, error.Message, cancellationToken).ConfigureAwait(false);
            return;
        }

        if (file is null)
        {
            await FailAsync(import, "The uploaded file is no longer available. Import it again.", cancellationToken).ConfigureAwait(false);
            return;
        }

        var (detected, notDetected) = Detect(file);
        var (contents, notRead) = Read(import, file);
        if (contents is not null)
        {
            var hash = Convert.ToHexStringLower(SHA256.HashData(file));
            await imports.SaveForReviewAsync(import, hash, detected, contents, cancellationToken).ConfigureAwait(false);
            log($"Import {import.Id}: read {contents.Transactions.Count} transactions, and {contents.Problems.Count} rows with problems.");
        }
        else if (detected is not null)
        {
            await imports.AskForFormatAsync(import.Id, detected, notRead, cancellationToken).ConfigureAwait(false);
            log($"Import {import.Id}: waiting for a format.");
        }
        else
        {
            await FailAsync(import, notDetected ?? "This file can't be read.", cancellationToken).ConfigureAwait(false);
        }
    }

    private static (DetectedFormatDocument? Detected, string? Problem) Detect(byte[] file)
    {
        try
        {
            return (DetectedFormatDocument.From(FormatDetector.Detect(file)), null);
        }
        catch (StatementFileException error)
        {
            return (null, error.Message);
        }
    }

    /// <summary>The file's contents, or null if there's no format yet or it doesn't fit this file.</summary>
    private static (StagedFile? Contents, string? Problem) Read(ImportToRead import, byte[] file)
    {
        if (import.Format is null)
        {
            return (null, null);
        }

        // Checked when it was chosen, but the rules may have changed since then.
        if (import.Format.ToFormat(out var problems) is not { } format)
        {
            return (null, problems[0]);
        }

        try
        {
            using var stream = new MemoryStream(file, writable: false);
            var contents = StagedFile.Create(StatementReader.Read(stream, format), import.AccountId, import.Currency);
            return contents.Transactions.Count > 0
                ? (contents, null)
                : (null, contents.Problems is [var first, ..]
                    ? $"No rows could be read with this format. Line {first.Line}: {first.Reason}"
                    : "This file has no transactions.");
        }
        catch (StatementFileException error)
        {
            return (null, error.Message);
        }
    }

    private async Task FailAsync(ImportToRead import, string reason, CancellationToken cancellationToken)
    {
        await imports.FailAsync(import.Id, reason, cancellationToken).ConfigureAwait(false);
        log($"Import {import.Id}: the file can't be used.");
    }
}

/// <summary>Tells Lambda to try again. Says only what kind of error it was.</summary>
#pragma warning disable CA1032 // Always carries the kind of error.
public sealed class ImporterFailedException(string kind) : Exception($"The importer failed ({kind}).")
{
    /// <summary>Lambda logs whatever is thrown, and a database error's message can quote a value from the file.</summary>
    public static ImporterFailedException Report(Exception error, Action<string> log)
    {
        ArgumentNullException.ThrowIfNull(error);
        ArgumentNullException.ThrowIfNull(log);
        log($"Failed: {error.GetType().Name}{Environment.NewLine}{error.StackTrace}");
        return new ImporterFailedException(error.GetType().Name);
    }
}
#pragma warning restore CA1032
