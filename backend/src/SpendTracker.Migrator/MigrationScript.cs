// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace SpendTracker.Migrator;

/// <summary>One numbered migration file, split into single statements (the Data API runs one statement per call).</summary>
public sealed partial record MigrationScript(int Version, string Name, string Checksum, IReadOnlyList<string> Statements)
{
    private const string ResourcePrefix = "migrations/";

    /// <summary>Loads every embedded migration, in order. Versions must start at 1 and have no gaps or repeats.</summary>
    public static IReadOnlyList<MigrationScript> LoadEmbedded() => Load(typeof(MigrationScript).Assembly);

    internal static IReadOnlyList<MigrationScript> Load(Assembly assembly)
    {
        var scripts = new List<MigrationScript>();
        foreach (var resource in assembly.GetManifestResourceNames())
        {
            if (!resource.StartsWith(ResourcePrefix, StringComparison.Ordinal))
            {
                continue;
            }

            using var stream = assembly.GetManifestResourceStream(resource)
                ?? throw new InvalidOperationException($"Missing resource {resource}.");
            using var reader = new StreamReader(stream, Encoding.UTF8);
            scripts.Add(Parse(resource[ResourcePrefix.Length..], reader.ReadToEnd()));
        }

        scripts.Sort(static (a, b) => a.Version.CompareTo(b.Version));
        for (var i = 0; i < scripts.Count; i++)
        {
            if (scripts[i].Version != i + 1)
            {
                throw new InvalidOperationException(
                    $"Migration versions must run 1, 2, 3… with no gaps or repeats; found {scripts[i].Version} at position {i + 1}.");
            }
        }

        return scripts;
    }

    internal static MigrationScript Parse(string fileName, string text)
    {
        var match = FileNamePattern().Match(fileName);
        if (!match.Success)
        {
            throw new InvalidOperationException($"Migration file name '{fileName}' must look like 0001_short_name.sql.");
        }

        var normalised = text.ReplaceLineEndings("\n");
        var checksum = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(normalised)));
        return new MigrationScript(
            int.Parse(match.Groups["version"].ValueSpan, NumberStyles.None, CultureInfo.InvariantCulture),
            match.Groups["name"].Value,
            checksum,
            SplitStatements(normalised));
    }

    /// <summary>
    /// Splits a script into statements. A statement ends at a line whose last non-space character is ';'.
    /// Lines that are only a <c>--</c> comment are dropped. Keep ';' out of line ends inside string literals.
    /// </summary>
    internal static IReadOnlyList<string> SplitStatements(string text)
    {
        var statements = new List<string>();
        var current = new StringBuilder();
        foreach (var rawLine in text.Split('\n'))
        {
            var line = rawLine.TrimEnd();
            if (line.TrimStart().StartsWith("--", StringComparison.Ordinal) || line.Length == 0)
            {
                continue;
            }

            if (line.EndsWith(';'))
            {
                current.Append(line.AsSpan(0, line.Length - 1));
                statements.Add(current.ToString().Trim());
                current.Clear();
            }
            else
            {
                current.Append(line).Append('\n');
            }
        }

        if (current.ToString().Trim().Length > 0)
        {
            throw new InvalidOperationException("Migration script ends with a statement that has no terminating ';'.");
        }

        return statements;
    }

    [GeneratedRegex(@"^(?<version>\d{4})_(?<name>[a-z0-9_]+)\.sql$", RegexOptions.CultureInvariant)]
    private static partial Regex FileNamePattern();
}
