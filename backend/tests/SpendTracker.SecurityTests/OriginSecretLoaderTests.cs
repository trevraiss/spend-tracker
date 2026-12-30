// SPDX-License-Identifier: AGPL-3.0-only

using Amazon;
using Amazon.Runtime;
using Amazon.SecretsManager;
using Amazon.SecretsManager.Model;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using SpendTracker.Api;
using SpendTracker.Api.Security;

namespace SpendTracker.SecurityTests;

/// <summary>SEC-2: in Lambda only the origin secret's ARN is configured, so the app fetches the value, or doesn't start.</summary>
public sealed class OriginSecretLoaderTests
{
    private const string Arn = "arn:aws:secretsmanager:us-east-1:000000000000:secret:origin";
    private const string Fetched = "fetched-origin-secret-that-is-long-enough";

    [Fact]
    public async Task WithOnlyTheArn_TheFetchedSecretPassesStartupValidation()
    {
        var configuration = Configuration((OriginSecretLoader.SecretArnKey, Arn));
        using var client = new FakeSecretsManager(Fetched);

        await OriginSecretLoader.LoadAsync(configuration, () => client, TestContext.Current.CancellationToken);

        Assert.Equal([Arn], client.Requested);
        using var services = Services(configuration);
        services.GetRequiredService<IStartupValidator>().Validate();
        Assert.Equal(Fetched, services.GetRequiredService<IOptions<OriginVerifyOptions>>().Value.Secret);
    }

    [Fact]
    public async Task TheFetchedSecretReplacesAConfiguredOne()
    {
        var configuration = Configuration((OriginSecretLoader.SecretArnKey, Arn), (OriginSecretLoader.SecretKey, new string('x', 40)));
        using var client = new FakeSecretsManager(Fetched);

        await OriginSecretLoader.LoadAsync(configuration, () => client, TestContext.Current.CancellationToken);

        Assert.Equal(Fetched, configuration[OriginSecretLoader.SecretKey]);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("too-short-secret")]
    public async Task AMissingOrWeakFetchedSecret_FailsAtStartup(string? value)
    {
        // The configured value is strong: it must not be used as a fallback.
        var configuration = Configuration((OriginSecretLoader.SecretArnKey, Arn), (OriginSecretLoader.SecretKey, new string('x', 40)));
        using var client = new FakeSecretsManager(value);

        await OriginSecretLoader.LoadAsync(configuration, () => client, TestContext.Current.CancellationToken);

        using var services = Services(configuration);
        Assert.Throws<OptionsValidationException>(() => services.GetRequiredService<IStartupValidator>().Validate());
    }

    [Fact]
    public async Task AFailedFetch_StopsStartup()
    {
        var configuration = Configuration((OriginSecretLoader.SecretArnKey, Arn));
        using var client = new FakeSecretsManager(Fetched) { Error = new ResourceNotFoundException("no such secret") };

        await Assert.ThrowsAsync<ResourceNotFoundException>(
            () => OriginSecretLoader.LoadAsync(configuration, () => client, TestContext.Current.CancellationToken));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public async Task WithoutAnArn_AwsIsNeverCalled(string? arn)
    {
        var configuration = Configuration((OriginSecretLoader.SecretArnKey, arn));

        await OriginSecretLoader.LoadAsync(
            configuration, () => throw new InvalidOperationException("no client expected"), TestContext.Current.CancellationToken);

        Assert.Null(configuration[OriginSecretLoader.SecretKey]);
    }

    private static ConfigurationManager Configuration(params (string Key, string? Value)[] settings)
    {
        var configuration = new ConfigurationManager();
        configuration.AddInMemoryCollection(settings.ToDictionary(static s => s.Key, static s => s.Value));
        return configuration;
    }

    private static ServiceProvider Services(IConfiguration configuration) =>
        new ServiceCollection().AddLogging().AddSpendTrackerApi(configuration).BuildServiceProvider();

    private sealed class FakeSecretsManager(string? value)
        : AmazonSecretsManagerClient(new AnonymousAWSCredentials(), RegionEndpoint.USEast1)
    {
        public List<string> Requested { get; } = [];

        public Exception? Error { get; init; }

        public override Task<GetSecretValueResponse> GetSecretValueAsync(
            GetSecretValueRequest request, CancellationToken cancellationToken = default)
        {
            Requested.Add(request.SecretId);
            return Error is null
                ? Task.FromResult(new GetSecretValueResponse { SecretString = value })
                : Task.FromException<GetSecretValueResponse>(Error);
        }
    }
}
