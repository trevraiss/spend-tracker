// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.CognitoIdentityProvider;
using Amazon.Lambda.Core;
using Amazon.Lambda.RuntimeSupport;
using Amazon.Lambda.Serialization.SystemTextJson;
using Amazon.RDSDataService;
using Amazon.SecretsManager;
using SpendTracker.Data;
using SpendTracker.Migrator;

static string Setting(string name) =>
    Environment.GetEnvironmentVariable(name) is { Length: > 0 } value
        ? value
        : throw new InvalidOperationException($"{name} is required.");

using var rds = new AmazonRDSDataServiceClient();
using var secrets = new AmazonSecretsManagerClient();
using var cognito = new AmazonCognitoIdentityProviderClient();
using var http = new HttpClient();

var databaseName = Setting("Database__Name");
// A paused cluster can take a while to wake, and nobody is waiting on a page here.
var executor = new DataApiSqlExecutor(
    rds,
    new DataApiOptions(Setting("Database__ResourceArn"), Setting("Database__AdminSecretArn"), databaseName)
    {
        ResumeTimeout = TimeSpan.FromMinutes(2),
    });
var setup = new DatabaseSetup(
    executor, secrets, cognito, new DatabaseSetupOptions(databaseName, Setting("Database__AppSecretArn"), Setting("Cognito__UserPoolId")));
var handler = new CustomResourceHandler(setup.RunAsync, http);

await LambdaBootstrapBuilder
    .Create<CustomResourceRequest>(
        (CustomResourceRequest request, ILambdaContext context) => handler.HandleAsync(request, context.RemainingTime),
        new SourceGeneratorLambdaJsonSerializer<MigratorJsonContext>())
    .Build()
    .RunAsync()
    .ConfigureAwait(false);
