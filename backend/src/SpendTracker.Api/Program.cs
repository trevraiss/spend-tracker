// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.Lambda.Serialization.SystemTextJson;
using SpendTracker.Api;

var builder = WebApplication.CreateSlimBuilder(args);
BuildTimeDocumentGeneration.AddEphemeralSecrets(builder.Configuration);

builder.Services.AddSpendTrackerApi(builder.Configuration);

// No-op outside Lambda, so the same app runs locally on Kestrel.
builder.Services.AddAWSLambdaHosting(
    LambdaEventSource.HttpApi,
    new SourceGeneratorLambdaJsonSerializer<LambdaJsonContext>());

var app = builder.Build();
app.UseSpendTrackerApi();
await app.RunAsync().ConfigureAwait(false);
