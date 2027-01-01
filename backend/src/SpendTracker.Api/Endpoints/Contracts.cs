// SPDX-License-Identifier: AGPL-3.0-only

using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using SpendTracker.Data.Importing;
using SpendTracker.Data.Transactions;

namespace SpendTracker.Api.Endpoints;

internal sealed record HealthResponse(string Status);

/// <summary>AGPL §13: every deployment tells its users where the corresponding source is.</summary>
internal sealed record AboutResponse(string Version, string Commit, string SourceUrl, string Licence);

internal sealed record MeResponse(long Id, string Email, string? DisplayName, string Role);

internal sealed record UserSummary(long Id, string Email, string? DisplayName, string Role, string Status);

internal static class AboutResponseFactory
{
    // CI overrides these with the deploying repository's URL and the build's commit (solution design §9.1).
    public static AboutResponse Create()
    {
        var assembly = typeof(AboutResponseFactory).Assembly;
        var informational = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "0.0.0";
        var plus = informational.IndexOf('+', StringComparison.Ordinal);
        var version = plus < 0 ? informational : informational[..plus];
        var commit = plus < 0 ? "unknown" : informational[(plus + 1)..];
        var sourceUrl = assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(static a => a.Key == "RepositoryUrl")?.Value ?? "https://github.com/trevraiss/spend-tracker";
        return new AboutResponse(version, commit, sourceUrl, "AGPL-3.0-only");
    }
}

[JsonSourceGenerationOptions(JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(HealthResponse))]
[JsonSerializable(typeof(AboutResponse))]
[JsonSerializable(typeof(MeResponse))]
[JsonSerializable(typeof(UserSummary[]))]
[JsonSerializable(typeof(AccountResponse[]))]
[JsonSerializable(typeof(SaveAccountRequest))]
[JsonSerializable(typeof(StartImportRequest))]
[JsonSerializable(typeof(StartImportResponse))]
[JsonSerializable(typeof(ImportSummary[]))]
[JsonSerializable(typeof(ImportResponse))]
[JsonSerializable(typeof(AccountImportFormat[]))]
[JsonSerializable(typeof(ImportedTransaction[]))]
[JsonSerializable(typeof(ImportFormatDocument))]
[JsonSerializable(typeof(CommitImportRequest))]
[JsonSerializable(typeof(TransactionPage))]
// Optional query parameters, for the OpenAPI document.
[JsonSerializable(typeof(long?))]
[JsonSerializable(typeof(DateOnly?))]
internal sealed partial class ApiJsonContext : JsonSerializerContext;
