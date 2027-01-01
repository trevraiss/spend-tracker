// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Domain.ExchangeRates;

namespace SpendTracker.Importer;

public interface IRateSource
{
    /// <param name="wholeHistory">Everything since 1999, rather than the last 90 days.</param>
    /// <param name="cancellationToken">Cancels the download.</param>
    Task<IReadOnlyList<ExchangeRate>> DownloadAsync(bool wholeHistory, CancellationToken cancellationToken);
}

/// <summary>Downloads the European Central Bank's public files. The requests say nothing about the household.</summary>
public sealed class EcbRateSource(HttpClient client, Uri folder) : IRateSource
{
    /// <summary>The whole history was 8 MB at the end of 2026.</summary>
    public const int MaximumFileSize = 50 * 1024 * 1024;

    public async Task<IReadOnlyList<ExchangeRate>> DownloadAsync(bool wholeHistory, CancellationToken cancellationToken)
    {
        // Buffered, so that HttpClient's size limit applies.
        var file = await client.GetByteArrayAsync(
            new Uri(folder, wholeHistory ? "eurofxref-hist.xml" : "eurofxref-hist-90d.xml"), cancellationToken).ConfigureAwait(false);
        using var stream = new MemoryStream(file, writable: false);
        return EcbRates.Read(stream);
    }
}
