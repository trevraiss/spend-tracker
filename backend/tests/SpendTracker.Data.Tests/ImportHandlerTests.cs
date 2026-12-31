// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.Importing;
using SpendTracker.Domain.Importing;
using SpendTracker.Importer;

namespace SpendTracker.Data.Tests;

/// <summary>What the importer does when something goes wrong. IntegrationTests covers it working, on real MySQL.</summary>
public sealed class ImportHandlerTests
{
    private const string Secret = "CORNER GROCER -54.20";

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    /// <summary>NFR-S19: a database error can quote the value it refused.</summary>
    [Fact]
    public async Task AnUnexpectedError_IsRetried_WithoutItsMessageReachingTheLogs()
    {
        var store = new FakeStore { Error = new InvalidOperationException($"Incorrect value: '{Secret}'") };
        var log = new List<string>();
        var handler = new ImportHandler(store, new FakeFiles(), log.Add);

        var thrown = await Assert.ThrowsAsync<ImporterFailedException>(() => handler.HandleAsync(new ImporterEvent(ImportId: 1), Token));

        Assert.DoesNotContain(Secret, thrown.ToString(), StringComparison.Ordinal);
        Assert.Contains(nameof(InvalidOperationException), Assert.Single(log), StringComparison.Ordinal);
        Assert.DoesNotContain(Secret, log[0], StringComparison.Ordinal);
    }

    [Fact]
    public async Task AMissingOrOversizedFile_FailsTheImport()
    {
        var missing = new FakeStore();
        await new ImportHandler(missing, new FakeFiles(), static _ => { }).HandleAsync(new ImporterEvent(ImportId: 1), Token);
        Assert.StartsWith("The uploaded file is no longer available.", missing.Failure, StringComparison.Ordinal);

        var tooLarge = new FakeStore();
        await new ImportHandler(tooLarge, new FakeFiles { Error = new StatementFileException("Too large.") }, static _ => { })
            .HandleAsync(new ImporterEvent(ImportId: 1), Token);
        Assert.Equal("Too large.", tooLarge.Failure);
    }

    [Fact]
    public async Task AnEmptyEvent_IsIgnored() =>
        await new ImportHandler(new FakeStore { Error = new InvalidOperationException() }, new FakeFiles(), static _ => { }).HandleAsync(new ImporterEvent(), Token);

    [Theory]
    [InlineData("imports/42/source.csv", 42L)]
    [InlineData("imports/042/source.csv", null)]
    [InlineData("imports/+42/source.csv", null)]
    [InlineData("imports//source.csv", null)]
    [InlineData("imports/source.csv", null)]
    [InlineData("imports/42/source.csv/x", null)]
    [InlineData("imports/99999999999999999999/source.csv", null)]
    [InlineData("", null)]
    public void ImportFor_AcceptsOnlyKeysTheApiSigns(string key, long? expected) => Assert.Equal(expected, ImportFiles.ImportFor(key));

    private sealed class FakeStore : IImportReadStore
    {
        public Exception? Error { get; init; }

        public string? Failure { get; private set; }

        public Task<ImportToRead?> FindToReadAsync(long id, CancellationToken cancellationToken = default) =>
            Error is null ? Task.FromResult<ImportToRead?>(new ImportToRead(id, 1, "AUD", "v1", null)) : throw Error;

        public Task FailAsync(long id, string reason, CancellationToken cancellationToken = default)
        {
            Failure = reason;
            return Task.CompletedTask;
        }

        public Task<FileArrival> ReceiveFileAsync(long id, string fileVersion, CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public Task AskForFormatAsync(long id, DetectedFormatDocument detected, string? reason, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task SaveForReviewAsync(
            ImportToRead import, string fileSha256, DetectedFormatDocument? detected, StagedFile file, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    private sealed class FakeFiles : IUploadedFiles
    {
        public Exception? Error { get; init; }

        public Task<byte[]?> ReadAsync(string key, string version, CancellationToken cancellationToken) =>
            Error is null ? Task.FromResult<byte[]?>(null) : throw Error;

        public Task DeleteAsync(string key, string version, CancellationToken cancellationToken) => Task.CompletedTask;
    }
}
