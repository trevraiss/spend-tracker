// SPDX-License-Identifier: AGPL-3.0-only

using System.Reflection;
using System.Security.Cryptography;

namespace SpendTracker.Api;

/// <summary>
/// Microsoft.Extensions.ApiDescription.Server's generator (entry assembly <c>GetDocument.Insider</c>) starts
/// the real app at build time to write api/openapi.json. No security check is skipped for it: instead it gets
/// a random, single-use origin secret that is never stored, so start-up validation passes and nothing can
/// reach the app with a known secret. In Lambda and on Kestrel the entry assembly is this app, so this does nothing.
/// </summary>
internal static class BuildTimeDocumentGeneration
{
    internal const string GeneratorAssemblyName = "GetDocument.Insider";

    public static bool IsRunning { get; } = IsGenerator(Assembly.GetEntryAssembly()?.GetName().Name);

    internal static bool IsGenerator(string? entryAssemblyName) =>
        string.Equals(entryAssemblyName, GeneratorAssemblyName, StringComparison.Ordinal);

    public static void AddEphemeralSecrets(IConfigurationManager configuration)
    {
        if (!IsRunning)
        {
            return;
        }

        configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["OriginVerify:Secret"] = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)),
        });
    }
}
