// SPDX-License-Identifier: AGPL-3.0-only

using System.Diagnostics;
using System.Reflection;
using System.Runtime.CompilerServices;
using SpendTracker.Data;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.SecurityTests;

/// <summary>SEC-3(a): proves the banned-API analyzer is active and can't be quietly switched off.</summary>
public sealed class Sec3AnalyzerGuardTests
{
    /// <summary>Number of distinct violations in AnalyzerCanary/CanaryViolations.cs.</summary>
    private const int CanaryViolationCount = 5;

    /// <summary>Files allowed to mention the banned-API rule ID: the two executors (which suppress it) and the build props (which escalate it).</summary>
    private static readonly string[] AllowedMentions =
    [
        "backend/Directory.Build.props",
        "backend/src/SpendTracker.Data/Sql/DataApiSqlExecutor.cs",
        "backend/src/SpendTracker.Data/Sql/MySqlConnectorSqlExecutor.cs",
        "backend/tests/SpendTracker.SecurityTests/Sec3AnalyzerGuardTests.cs",
    ];

    /// <summary>The only assemblies that may see Sql.Trusted (raw SQL text).</summary>
    private static readonly string[] AllowedInternalsVisibleTo =
        ["SpendTracker.Data.Tests", "SpendTracker.Migrator", "SpendTracker.SecurityTests"];

    [Fact]
    public async Task AnalyzerCanary_FailsToCompile_OnlyBecauseOfBannedApis()
    {
        var canary = Path.Combine(RepoPaths.Backend, "tests", "SpendTracker.AnalyzerCanary", "SpendTracker.AnalyzerCanary.csproj");
        var dotnet = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") is { Length: > 0 } host ? host : "dotnet";
        var start = new ProcessStartInfo(dotnet)
        {
            ArgumentList = { "build", canary, "-nologo", "-nodeReuse:false", "--disable-build-servers", "-clp:NoSummary;ErrorsOnly" },
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            WorkingDirectory = RepoPaths.Root,
        };

        using var process = Process.Start(start)!;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(TimeSpan.FromMinutes(5));
        var stdout = process.StandardOutput.ReadToEndAsync(timeout.Token);
        var stderr = process.StandardError.ReadToEndAsync(timeout.Token);
        await process.WaitForExitAsync(timeout.Token);
        var output = await stdout + await stderr;

        Assert.True(process.ExitCode != 0, "The analyzer canary compiled. The banned-API analyzer isn't running.\n" + output);

        var errors = output.Split('\n')
            .Select(static l => l.Trim())
            .Where(static l => l.Contains(": error ", StringComparison.Ordinal))
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        Assert.True(errors.All(static l => l.Contains("error RS0030", StringComparison.Ordinal)),
            "The canary failed for a reason other than RS0030, so it proves nothing:\n" + string.Join('\n', errors));

        // One error per source location, e.g. "...CanaryViolations.cs(12,9): error RS0030".
        var locations = errors.Select(static l => l[..l.IndexOf(": error ", StringComparison.Ordinal)]).Distinct(StringComparer.Ordinal).Count();
        Assert.True(locations == CanaryViolationCount,
            $"Expected {CanaryViolationCount} banned-API errors, got {locations}:\n" + string.Join('\n', errors));
    }

    [Fact]
    public void BannedApiRule_IsMentionedOnlyWhereAllowed()
    {
        var offenders = Directory.EnumerateFiles(RepoPaths.Backend, "*", SearchOption.AllDirectories)
            .Select(static f => (Full: f, Relative: Path.GetRelativePath(RepoPaths.Root, f).Replace('\\', '/')))
            .Where(static f => !IsBuildOutput(f.Relative))
            .Where(static f => !f.Relative.StartsWith("backend/tests/SpendTracker.AnalyzerCanary/", StringComparison.Ordinal))
            .Where(static f => IsBuildInput(f.Relative))
            .Where(static f => !AllowedMentions.Contains(f.Relative))
            .Where(static f => File.ReadAllText(f.Full).Contains("RS0030", StringComparison.OrdinalIgnoreCase))
            .Select(static f => f.Relative)
            .ToArray();

        Assert.True(offenders.Length == 0, "RS0030 is mentioned (likely suppressed) outside the SQL executors:\n" + string.Join('\n', offenders));
    }

    [Fact]
    public void RawSql_IsVisibleOnlyToTheMigratorAndTests()
    {
        var visibleTo = typeof(Sql).Assembly.GetCustomAttributes<InternalsVisibleToAttribute>()
            .Select(static a => a.AssemblyName)
            .Order(StringComparer.Ordinal)
            .ToArray();

        Assert.Equal(AllowedInternalsVisibleTo, visibleTo);
    }

    private static bool IsBuildOutput(string relative) =>
        relative.Contains("/bin/", StringComparison.Ordinal) || relative.Contains("/obj/", StringComparison.Ordinal);

    private static bool IsBuildInput(string relative) =>
        Path.GetFileName(relative) is ".editorconfig" or ".globalconfig"
        || Path.GetExtension(relative) is ".cs" or ".csproj" or ".props" or ".targets" or ".globalconfig" or ".ruleset" or ".slnx";
}
