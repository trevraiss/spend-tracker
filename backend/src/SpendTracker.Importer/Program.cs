// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.Lambda.Core;
using Amazon.Lambda.RuntimeSupport;
using Amazon.Lambda.Serialization.SystemTextJson;
using Amazon.RDSDataService;
using Amazon.S3;
using SpendTracker.Data;
using SpendTracker.Data.ExchangeRates;
using SpendTracker.Data.Importing;
using SpendTracker.Importer;

static string Setting(string name) =>
    Environment.GetEnvironmentVariable(name) is { Length: > 0 } value
        ? value
        : throw new InvalidOperationException($"{name} is required.");

using var rds = new AmazonRDSDataServiceClient();
using var s3 = new AmazonS3Client();
using var web = new HttpClient { Timeout = TimeSpan.FromMinutes(1), MaxResponseContentBufferSize = EcbRateSource.MaximumFileSize };

// A paused cluster can take a while to wake, and nobody is waiting on a page here.
var database = new DataApiSqlExecutor(
    rds,
    new DataApiOptions(Setting("Database__ResourceArn"), Setting("Database__SecretArn"), Setting("Database__Name"))
    {
        ResumeTimeout = TimeSpan.FromMinutes(2),
    });
var handler = new ImportHandler(new ImportReadRepository(database), new S3UploadedFiles(s3, Setting("Imports__Bucket")), Console.WriteLine);
var rates = new RatesHandler(
    new ExchangeRateRepository(database, new BaseCurrency(Setting("BaseCurrency"))),
    new EcbRateSource(web, new Uri(Setting("ExchangeRates__Folder"))),
    TimeProvider.System,
    Console.WriteLine);

await LambdaBootstrapBuilder
    .Create<ImporterEvent>(
        async (ImporterEvent request, ILambdaContext context) =>
        {
            // Stop a little early, so that a transaction still open is rolled back instead of holding its locks.
            using var timeout = new CancellationTokenSource(context.RemainingTime - TimeSpan.FromSeconds(10));
            await (request.RefreshRates ? rates.HandleAsync(timeout.Token) : handler.HandleAsync(request, timeout.Token)).ConfigureAwait(false);
        },
        new SourceGeneratorLambdaJsonSerializer<ImporterJsonContext>())
    .Build()
    .RunAsync()
    .ConfigureAwait(false);
