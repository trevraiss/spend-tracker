// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.SecretsManager;
using Amazon.SecretsManager.Model;

namespace SpendTracker.Api.Security;

/// <summary>
/// Fetches the CloudFront origin secret at startup. The Lambda environment holds only its ARN (ADR-0021).
/// Any failure stops the app: it must never serve requests without a secret to check them against (SEC-2).
/// </summary>
internal static class OriginSecretLoader
{
    public const string SecretKey = "OriginVerify:Secret";
    public const string SecretArnKey = "OriginVerify:SecretArn";

    /// <summary>Short timeout, so a stalled call can be retried within Lambda's 10-second start-up limit.</summary>
    public static IAmazonSecretsManager CreateClient() =>
        new AmazonSecretsManagerClient(new AmazonSecretsManagerConfig { Timeout = TimeSpan.FromSeconds(3), MaxErrorRetry = 2 });

    /// <summary>Does nothing when no ARN is set, as in local development. A fetched value replaces any other.</summary>
    public static async Task LoadAsync(
        IConfigurationManager configuration, Func<IAmazonSecretsManager> createClient, CancellationToken cancellationToken = default)
    {
        if (configuration[SecretArnKey] is not { Length: > 0 } secretArn)
        {
            return;
        }

        using var client = createClient();
        var response = await client
            .GetSecretValueAsync(new GetSecretValueRequest { SecretId = secretArn }, cancellationToken)
            .ConfigureAwait(false);
        configuration.AddInMemoryCollection(new Dictionary<string, string?> { [SecretKey] = response.SecretString });
    }
}
