// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.ExchangeRates;

namespace SpendTracker.Importer;

/// <summary>Brings exchange rates up to date, and converts the transactions that were waiting for them (ADR-0004).</summary>
public sealed class RatesHandler(IExchangeRateStore store, IRateSource source, TimeProvider time, Action<string> log)
{
    // Less than the 90 days in the short file, so there's never a gap between that and what is stored.
    private const int ShortFileDays = 80;

    public async Task HandleAsync(CancellationToken cancellationToken)
    {
        try
        {
            var today = DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime);
            var latest = await store.LatestDateAsync(cancellationToken).ConfigureAwait(false);
            var rates = await source.DownloadAsync(
                wholeHistory: latest is not { } day || day < today.AddDays(-ShortFileDays), cancellationToken).ConfigureAwait(false);
            var converted = await store.SaveAsync(rates, cancellationToken).ConfigureAwait(false);
            log($"Exchange rates up to {rates[^1].Date:yyyy-MM-dd}. {converted} transactions converted.");
        }
        catch (Exception error)
        {
            throw ImporterFailedException.Report(error, log);
        }
    }
}
