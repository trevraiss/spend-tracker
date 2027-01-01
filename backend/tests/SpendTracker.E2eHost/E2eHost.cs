// SPDX-License-Identifier: AGPL-3.0-only

using Microsoft.Extensions.DependencyInjection.Extensions;
using SpendTracker.Api;
using SpendTracker.Api.Importing;
using SpendTracker.Data;
using SpendTracker.Data.Accounts;
using SpendTracker.Data.Importing;
using SpendTracker.Data.Transactions;
using SpendTracker.Data.Users;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.E2eHost;

/// <summary>
/// Runs the real API and importer for the browser suite. Only the stores, S3 and API Gateway's part are substitutes; web/e2e/src/server.ts
/// supplies the origin secret and the caller. IntegrationTests covers the real stores on MySQL.
/// </summary>
internal static class E2eHost
{
    private static Task Main(string[] args)
    {
        var builder = WebApplication.CreateSlimBuilder(args);
        builder.Services.AddSpendTrackerApi(builder.Configuration);
        builder.Services.RemoveAll<ISqlDatabase>();
        builder.Services.RemoveAll<ISqlExecutor>();
        builder.Services.Replace(ServiceDescriptor.Singleton(TestUsers.Directory));
        builder.Services.Replace(ServiceDescriptor.Singleton<IAccountStore, InMemoryAccountStore>());
        builder.Services.AddSingleton<E2eImports>();
        builder.Services.Replace(ServiceDescriptor.Singleton<IImportStore>(static s => s.GetRequiredService<E2eImports>()));
        builder.Services.Replace(ServiceDescriptor.Singleton<ITransactionStore>(static s => s.GetRequiredService<E2eImports>()));
        builder.Services.Replace(ServiceDescriptor.Singleton<IImportUploads>(static s => s.GetRequiredService<E2eImports>()));
        builder.Services.Replace(ServiceDescriptor.Singleton<IImporterStarter>(static s => s.GetRequiredService<E2eImports>()));
        builder.Services.AddSingleton<IStartupFilter, FakeApiGatewayAuthorizer>();

        var app = builder.Build();
        // The pretend bucket. Browsers post straight to it, so it comes before the API's origin check.
        app.Map(E2eImports.BucketPath, static bucket => bucket.Run(static context =>
            context.RequestServices.GetRequiredService<E2eImports>().ReceiveUploadAsync(context)));
        app.UseSpendTrackerApi();
        return app.RunAsync();
    }
}
