// SPDX-License-Identifier: AGPL-3.0-only

using Amazon.Lambda;
using Amazon.RDSDataService;
using Amazon.S3;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using MySqlConnector;
using SpendTracker.Api.Endpoints;
using SpendTracker.Api.Importing;
using SpendTracker.Api.Security;
using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.ExchangeRates;
using SpendTracker.Data.Importing;
using SpendTracker.Data.Transactions;
using SpendTracker.Data.Users;

namespace SpendTracker.Api;

internal static class ApiSetup
{
    public static IServiceCollection AddSpendTrackerApi(this IServiceCollection services, IConfiguration configuration)
    {
        services.ConfigureHttpJsonOptions(static o =>
        {
            o.SerializerOptions.TypeInfoResolverChain.Insert(0, ApiJsonContext.Default);
            // Numbers are numbers: don't accept "123" for an integer (also keeps the OpenAPI types exact).
            o.SerializerOptions.NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.Strict;
            // Requests must match the contract: every field present, and null only where it's allowed.
            o.SerializerOptions.RespectNullableAnnotations = true;
            o.SerializerOptions.RespectRequiredConstructorParameters = true;
        });
        services.AddProblemDetails();
        services.AddOpenApi(static o => o.AddDocumentTransformer<OpenApiSecurityTransformer>());

        // Origin verification: fail at startup, not per request, if the secret is missing or weak.
        services.AddOptions<OriginVerifyOptions>()
            .Configure(o => o.Secret = configuration["OriginVerify:Secret"] ?? string.Empty)
            .Validate(static o => o.Secret.Length >= OriginVerifyOptions.MinimumSecretLength,
                $"OriginVerify:Secret must be set and at least {OriginVerifyOptions.MinimumSecretLength} characters.")
            .ValidateOnStart();

        // Identity comes only from the API Gateway authorizer context (SEC-2).
        services.AddSingleton<IAuthorizerClaimsSource, LambdaAuthorizerClaimsSource>();
        services.AddAuthentication(AuthorizerAuthenticationHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, AuthorizerAuthenticationHandler>(AuthorizerAuthenticationHandler.SchemeName, null);
        services.AddSpendTrackerAuthorization();

        services.AddSingleton(static _ => AboutResponseFactory.Create());
        services.AddSingleton<ISqlDatabase>(static sp => CreateDatabase(sp.GetRequiredService<IConfiguration>()));
        services.AddSingleton<ISqlExecutor>(static sp => sp.GetRequiredService<ISqlDatabase>());
        services.AddSingleton<IUserDirectory, UserRepository>();
        services.AddSingleton<IAccountStore, AccountRepository>();
        services.AddSingleton(static sp => new BaseCurrency(sp.GetRequiredService<IConfiguration>()["BaseCurrency"] ?? ""));
        services.AddSingleton<IImportStore, ImportRepository>();
        services.AddSingleton<ITransactionStore, TransactionRepository>();
        services.AddSingleton<IImportUploads>(static sp =>
            new S3ImportUploads(new AmazonS3Client(), ImportUploadOptions.From(sp.GetRequiredService<IConfiguration>()), TimeProvider.System));
        services.AddSingleton<IImporterStarter>(static sp =>
            new LambdaImporterStarter(new AmazonLambdaClient(), LambdaImporterStarter.FunctionFrom(sp.GetRequiredService<IConfiguration>())));
        return services;
    }

    public static WebApplication UseSpendTrackerApi(this WebApplication app)
    {
        // Order matters: reject requests that didn't come through CloudFront before anything else runs.
        app.UseMiddleware<OriginVerifyMiddleware>();
        app.UseStatusCodePages();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapSpendTrackerEndpoints();
        return app;
    }

    private static ISqlDatabase CreateDatabase(IConfiguration configuration)
    {
        var section = configuration.GetSection("Database");
        return section["Provider"] switch
        {
            "DataApi" => new DataApiSqlExecutor(
                new AmazonRDSDataServiceClient(),
                new DataApiOptions(Required(section, "ResourceArn"), Required(section, "SecretArn"), Required(section, "Name"))),
            "MySql" => new MySqlConnectorSqlExecutor(new MySqlDataSource(Required(section, "ConnectionString"))),
            _ => throw new OptionsValidationException("Database", typeof(ISqlDatabase),
                ["Database:Provider must be 'DataApi' or 'MySql'."]),
        };
    }

    private static string Required(IConfigurationSection section, string key) =>
        section[key] is { Length: > 0 } value
            ? value
            : throw new OptionsValidationException("Database", typeof(ISqlDatabase), [$"Database:{key} is required."]);
}
