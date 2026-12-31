// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using SpendTracker.Api.Security;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.SecurityTests;

/// <summary>SEC-1: broken authorisation (solution design §10.1).</summary>
public sealed class Sec1BrokenAuthorisationTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    /// <summary>A valid body for each route that needs one. Every other request sends an empty object.</summary>
    private static readonly Dictionary<string, string> Bodies = new(StringComparer.Ordinal)
    {
        ["POST /api/admin/accounts"] = AccountEndpointTests.ValidBody,
        ["POST /api/admin/imports"] = """{"accountId":1,"fileName":"statement.csv"}""",
        ["PUT /api/admin/imports/{id:long}/format"] = ImportEndpointTests.ValidFormat,
        ["POST /api/admin/imports/{id:long}/commit"] = """{"skip":[]}""",
        ["PUT /api/admin/accounts/{id:long}"] = AccountEndpointTests.ValidBody.Replace("Everyday", "Renamed", StringComparison.Ordinal),
    };

    private static readonly string[] ExplicitPolicies = [Policies.Member, Policies.Admin];

    /// <summary>SEC-1(a): every endpoint other than /api/health names Member or Admin, and nothing else is anonymous.</summary>
    [Fact]
    public void RouteInventory_EveryEndpointNamesAnExplicitPolicy()
    {
        var routes = RouteInventory.Discover(factory.Services);
        Assert.NotEmpty(routes);

        var problems = new List<string>();
        foreach (var route in routes)
        {
            if (route.Path == RouteInventory.HealthPath)
            {
                if (!route.AllowsAnonymous)
                {
                    problems.Add($"{route} should allow anonymous access.");
                }

                continue;
            }

            if (route.AllowsAnonymous)
            {
                problems.Add($"{route} allows anonymous access; only {RouteInventory.HealthPath} may.");
            }

            if (!route.Policies.Any(p => ExplicitPolicies.Contains(p)))
            {
                problems.Add($"{route} doesn't name Policies.Member or Policies.Admin.");
            }

            if (route.Policies.Any(p => p is not null && !ExplicitPolicies.Contains(p)))
            {
                problems.Add($"{route} uses an unknown policy.");
            }
        }

        Assert.True(problems.Count == 0, string.Join(Environment.NewLine, problems));
    }

    /// <summary>SEC-1(a): the admin routes are exactly the reviewed list in admin-routes.txt.</summary>
    [Fact]
    public void RouteInventory_AdminRoutesMatchReviewedList()
    {
        var actual = RouteInventory.Discover(factory.Services)
            .Where(static r => r.Policies.Contains(Policies.Admin))
            .Select(static r => r.Key)
            .ToHashSet(StringComparer.Ordinal);
        var expected = RouteInventory.ReadAdminAllowlist();

        var unlisted = actual.Except(expected).Order().ToArray();
        var missing = expected.Except(actual).Order().ToArray();
        Assert.True(unlisted.Length == 0 && missing.Length == 0,
            $"Admin routes not in admin-routes.txt: [{string.Join(", ", unlisted)}]. " +
            $"Listed but not admin-only: [{string.Join(", ", missing)}].");
    }

    /// <summary>SEC-1(b): every route, called as every kind of caller, gives the expected status.</summary>
    [Fact]
    public async Task RoleMatrix_EveryRouteAndIdentityGivesExpectedStatus()
    {
        var ct = TestContext.Current.CancellationToken;
        var failures = new List<string>();
        foreach (var route in RouteInventory.Discover(factory.Services))
        {
            var isHealth = route.Path == RouteInventory.HealthPath;
            var isAdmin = route.Policies.Contains(Policies.Admin);

            await Check(route, "anonymous", null, isHealth ? Expect.Success : Expect.Unauthorized);
            await Check(route, "unknown user", TestUsers.UnknownSubject, isHealth ? Expect.Success : Expect.Unauthorized);
            await Check(route, "disabled admin", TestUsers.DisabledAdminSubject, isHealth ? Expect.Success : Expect.Unauthorized);
            await Check(route, "member", TestUsers.MemberSubject, isAdmin ? Expect.Forbidden : Expect.Success);
            await Check(route, "admin", TestUsers.AdminSubject, Expect.Success);
        }

        Assert.True(failures.Count == 0, string.Join(Environment.NewLine, failures));

        async Task Check(ApiRoute route, string who, string? subject, Expect expect)
        {
            using var client = factory.CreateApiClient(subject);
            using var request = new HttpRequestMessage(new HttpMethod(route.Method), route.SampleUrl);
            if (route.Method is "POST" or "PUT" or "PATCH")
            {
                request.Content = new StringContent(Bodies.GetValueOrDefault(route.Key, "{}"), System.Text.Encoding.UTF8, "application/json");
            }

            using var response = await client.SendAsync(request, ct);
            var ok = expect switch
            {
                Expect.Success => response.IsSuccessStatusCode,
                Expect.Unauthorized => response.StatusCode == HttpStatusCode.Unauthorized,
                Expect.Forbidden => response.StatusCode == HttpStatusCode.Forbidden,
                _ => false,
            };
            if (!ok)
            {
                failures.Add($"{route} as {who}: expected {expect}, got {(int)response.StatusCode}.");
            }
        }
    }

    private enum Expect
    {
        Success,
        Unauthorized,
        Forbidden,
    }

    // SEC-1(c) named negative cases (a member can't presign uploads, commit, roll back, export, invite users
    // or change settings) are added with those endpoints in M2–M5; the role matrix above already covers them
    // generically as soon as they're mapped with Policies.Admin.
}
