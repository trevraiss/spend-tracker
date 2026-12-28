// SPDX-License-Identifier: AGPL-3.0-only

using System.Diagnostics.CodeAnalysis;
using System.Text.RegularExpressions;

namespace SpendTracker.Data;

/// <summary>
/// A column or table name that can be interpolated into <see cref="Sql"/>. Instances only come from a
/// <see cref="SqlIdentifierAllowlist"/>, so user input can choose between identifiers but never supply one.
/// </summary>
public sealed class SqlIdentifier
{
    internal SqlIdentifier(string name) => Name = name;

    public string Name { get; }

    internal string Quoted => "`" + Name + "`";

    public override string ToString() => Quoted;
}

/// <summary>Maps API-facing keys (for example a sort field) to real column names fixed in code.</summary>
public sealed partial class SqlIdentifierAllowlist
{
    private readonly Dictionary<string, SqlIdentifier> _identifiers = new(StringComparer.Ordinal);

    /// <param name="entries">Pairs of (key the API accepts, column name in the database).</param>
    /// <exception cref="ArgumentException">A column name isn't a plain identifier, or a key is repeated.</exception>
    public SqlIdentifierAllowlist(params (string Key, string Column)[] entries)
    {
        ArgumentNullException.ThrowIfNull(entries);
        foreach (var (key, column) in entries)
        {
            if (!IdentifierPattern().IsMatch(column))
            {
                throw new ArgumentException($"'{column}' isn't a plain SQL identifier.", nameof(entries));
            }

            if (!_identifiers.TryAdd(key, new SqlIdentifier(column)))
            {
                throw new ArgumentException($"Duplicate allowlist key '{key}'.", nameof(entries));
            }
        }
    }

    public IEnumerable<string> Keys => _identifiers.Keys;

    /// <summary>Looks up a key exactly (ordinal, case-sensitive). Returns false for anything not in the list.</summary>
    public bool TryGet(string? key, [NotNullWhen(true)] out SqlIdentifier? identifier)
    {
        if (key is null)
        {
            identifier = null;
            return false;
        }

        return _identifiers.TryGetValue(key, out identifier);
    }

    [GeneratedRegex("^[A-Za-z_][A-Za-z0-9_]{0,63}$", RegexOptions.CultureInvariant)]
    private static partial Regex IdentifierPattern();
}
