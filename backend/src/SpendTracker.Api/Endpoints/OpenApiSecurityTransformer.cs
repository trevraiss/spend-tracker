// SPDX-License-Identifier: AGPL-3.0-only

using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace SpendTracker.Api.Endpoints;

/// <summary>Describes the API for generated clients: Cognito bearer tokens on every operation except /api/health.</summary>
internal sealed class OpenApiSecurityTransformer : IOpenApiDocumentTransformer
{
    private const string SchemeName = "cognito";

    public Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken cancellationToken)
    {
        document.Info = new OpenApiInfo
        {
            Title = "Spend Tracker API",
            Version = "v1",
            License = new OpenApiLicense { Name = "AGPL-3.0-only", Identifier = "AGPL-3.0-only" },
        };
        document.Servers = [];

        document.Components ??= new OpenApiComponents();
        document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
        document.Components.SecuritySchemes[SchemeName] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            BearerFormat = "JWT",
            Description = "Cognito access token, validated by the API Gateway JWT authorizer.",
        };

        var requirement = new OpenApiSecurityRequirement { [new OpenApiSecuritySchemeReference(SchemeName, document)] = [] };
        foreach (var (path, item) in document.Paths)
        {
            if (path == "/api/health" || item.Operations is null)
            {
                continue;
            }

            foreach (var operation in item.Operations.Values)
            {
                operation.Security = [requirement];
            }
        }

        return Task.CompletedTask;
    }
}
