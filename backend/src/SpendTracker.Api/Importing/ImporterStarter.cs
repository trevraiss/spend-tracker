// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using Amazon.Lambda;
using Amazon.Lambda.Model;
using Microsoft.Extensions.Options;

namespace SpendTracker.Api.Importing;

internal interface IImporterStarter
{
    /// <summary>Asks the importer to read a file with its new format, without waiting for it.</summary>
    Task StartAsync(long importId, CancellationToken cancellationToken);

    /// <summary>Asks the importer to fetch exchange rates now, without waiting for it.</summary>
    Task RefreshRatesAsync(CancellationToken cancellationToken);
}

/// <param name="client">Calls Lambda.</param>
/// <param name="function">The importer's name.</param>
internal sealed class LambdaImporterStarter(IAmazonLambda client, string function) : IImporterStarter
{
    public static string FunctionFrom(IConfiguration configuration) => configuration["Imports:ImporterFunction"] is { Length: > 0 } name
        ? name
        : throw new OptionsValidationException("Imports", typeof(LambdaImporterStarter), ["Imports:ImporterFunction is required."]);

    public Task StartAsync(long importId, CancellationToken cancellationToken) =>
        InvokeAsync(string.Create(CultureInfo.InvariantCulture, $$"""{"importId":{{importId}}}"""), cancellationToken);

    public Task RefreshRatesAsync(CancellationToken cancellationToken) => InvokeAsync("""{"refreshRates":true}""", cancellationToken);

    private Task<InvokeResponse> InvokeAsync(string payload, CancellationToken cancellationToken) => client.InvokeAsync(
        new InvokeRequest
        {
            FunctionName = function,
            // Lambda answers once it has queued the event, and retries it if the importer fails.
            InvocationType = InvocationType.Event,
            Payload = payload,
        },
        cancellationToken);
}
