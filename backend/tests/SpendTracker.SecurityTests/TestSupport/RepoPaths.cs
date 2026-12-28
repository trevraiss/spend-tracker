// SPDX-License-Identifier: AGPL-3.0-only

namespace SpendTracker.SecurityTests.TestSupport;

internal static class RepoPaths
{
    /// <summary>The repository root: the nearest parent of the test binaries that holds global.json.</summary>
    public static string Root { get; } = FindRoot();

    public static string Backend => Path.Combine(Root, "backend");

    private static string FindRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "global.json")) && Directory.Exists(Path.Combine(dir.FullName, "backend")))
            {
                return dir.FullName;
            }
        }

        throw new InvalidOperationException("Couldn't find the repository root (a folder with global.json and backend/).");
    }
}
