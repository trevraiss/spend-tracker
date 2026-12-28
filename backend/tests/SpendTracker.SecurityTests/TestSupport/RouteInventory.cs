// SPDX-License-Identifier: AGPL-3.0-only

using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace SpendTracker.SecurityTests.TestSupport;

internal sealed record ApiRoute(string Method, string Path, IReadOnlyList<string?> Policies, bool AllowsAnonymous)
{
    public string Key => $"{Method} {Path}";

    /// <summary>A concrete URL for the route, with every route parameter set to 1.</summary>
    public string SampleUrl => System.Text.RegularExpressions.Regex.Replace(Path, @"\{[^}]+\}", "1");

    public override string ToString() => Key;
}

internal static class RouteInventory
{
    public const string HealthPath = "/api/health";

    /// <summary>Every endpoint the running app exposes, read from routing (not from source), so nothing is missed.</summary>
    public static IReadOnlyList<ApiRoute> Discover(IServiceProvider services)
    {
        var routes = new List<ApiRoute>();
        foreach (var endpoint in services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>())
        {
            var path = "/" + (endpoint.RoutePattern.RawText ?? string.Empty).TrimStart('/');
            var methods = endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"];
            var policies = endpoint.Metadata.GetOrderedMetadata<IAuthorizeData>().Select(static a => a.Policy).ToArray();
            var anonymous = endpoint.Metadata.GetMetadata<IAllowAnonymous>() is not null;
            routes.AddRange(methods.Select(m => new ApiRoute(m, path, policies, anonymous)));
        }

        return routes;
    }

    public static IReadOnlySet<string> ReadAdminAllowlist() => File.ReadAllLines(Path.Combine(AppContext.BaseDirectory, "admin-routes.txt"))
        .Select(static l => l.Trim())
        .Where(static l => l.Length > 0 && !l.StartsWith('#'))
        .ToHashSet(StringComparer.Ordinal);
}
