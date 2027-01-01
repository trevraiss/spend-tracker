// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.ExchangeRates;
using SpendTracker.Domain.ExchangeRates;
using SpendTracker.Importer;

namespace SpendTracker.Data.Tests;

/// <summary>Which rates are fetched, and what happens when that fails. IntegrationTests covers saving them.</summary>
public sealed class RatesHandlerTests
{
    [Theory]
    [InlineData(null, true)]
    [InlineData("2026-10-01", true)]
    [InlineData("2026-10-13", false)]
    [InlineData("2026-12-31", false)]
    public async Task TheWholeHistoryIsFetched_OnlyIfTheShortFileWouldLeaveAGap(string? latest, bool wholeHistory)
    {
        var fake = new Fake { Latest = latest is null ? null : DateOnly.ParseExact(latest, "yyyy-MM-dd") };
        var log = new List<string>();

        await new RatesHandler(fake, fake, new NewYear(), log.Add).HandleAsync(TestContext.Current.CancellationToken);

        Assert.Equal(wholeHistory, fake.WholeHistory);
        Assert.Equal("Exchange rates up to 2026-12-31. 3 transactions converted.", Assert.Single(log));
    }

    [Fact]
    public async Task AFailure_IsRetried_WithoutItsMessageReachingTheLogs()
    {
        var fake = new Fake { Error = new InvalidOperationException("Incorrect value: '-54.20'") };
        var log = new List<string>();

        var thrown = await Assert.ThrowsAsync<ImporterFailedException>(
            () => new RatesHandler(fake, fake, new NewYear(), log.Add).HandleAsync(TestContext.Current.CancellationToken));

        Assert.DoesNotContain("54.20", thrown + Assert.Single(log), StringComparison.Ordinal);
    }

    private sealed class NewYear : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2027, 1, 1, 16, 30, 0, TimeSpan.Zero);
    }

    private sealed class Fake : IExchangeRateStore, IRateSource
    {
        public DateOnly? Latest { get; init; }

        public Exception? Error { get; init; }

        public bool? WholeHistory { get; private set; }

        public Task<DateOnly?> LatestDateAsync(CancellationToken cancellationToken = default) => Task.FromResult(Latest);

        public Task<long> SaveAsync(IReadOnlyList<ExchangeRate> rates, CancellationToken cancellationToken = default) =>
            Error is null ? Task.FromResult(3L) : throw Error;

        public Task<IReadOnlyList<ExchangeRate>> DownloadAsync(bool wholeHistory, CancellationToken cancellationToken)
        {
            WholeHistory = wholeHistory;
            return Task.FromResult<IReadOnlyList<ExchangeRate>>([new ExchangeRate(new DateOnly(2026, 12, 31), "EUR", 1m)]);
        }
    }
}
