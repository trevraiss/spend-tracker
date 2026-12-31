// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;

namespace SpendTracker.Data.Importing;

/// <summary>Where each import's file is kept. The API signs uploads for this key, and the importer accepts no other (SEC-6).</summary>
public static class ImportFiles
{
    private const string Prefix = "imports/";
    private const string Suffix = "/source.csv";

    public static string KeyFor(long importId) => string.Create(CultureInfo.InvariantCulture, $"{Prefix}{importId}{Suffix}");

    /// <summary>The import a key belongs to, or null if <see cref="KeyFor"/> would never return it.</summary>
    public static long? ImportFor(string key)
    {
        ArgumentNullException.ThrowIfNull(key);
        return key.Length > Prefix.Length + Suffix.Length
            && long.TryParse(key.AsSpan(Prefix.Length..^Suffix.Length), NumberStyles.None, CultureInfo.InvariantCulture, out var id)
            && KeyFor(id) == key
                ? id
                : null;
    }
}
