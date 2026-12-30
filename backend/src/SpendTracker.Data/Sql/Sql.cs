// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Text;

namespace SpendTracker.Data;

/// <summary>
/// The only way to build SQL in this codebase (solution design §3.2, SEC-3).
/// Every interpolated value becomes a parameter. Identifiers can only be interpolated as
/// <see cref="SqlIdentifier"/> values from an allowlist, and other <see cref="Sql"/> fragments
/// can be interpolated to compose queries (their parameters are carried over).
/// </summary>
/// <example><c>Sql.Of($"SELECT id FROM users WHERE cognito_sub = {subject}")</c></example>
public sealed class Sql
{
    private readonly string[] _segments;
    private readonly object?[] _parameters;

    private Sql(string[] segments, object?[] parameters)
    {
        _segments = segments;
        _parameters = parameters;
    }

    /// <summary>Parameter values, in placeholder order.</summary>
    public IReadOnlyList<object?> Parameters => _parameters;

    /// <summary>Builds a parameterised statement from an interpolated string.</summary>
    /// <exception cref="ArgumentException">A value has an unsupported type, uses a format specifier, or is wrapped in quotes.</exception>
    public static Sql Of(FormattableString query)
    {
        ArgumentNullException.ThrowIfNull(query);
        var builder = new Builder();
        Parse(query.Format, query.GetArguments(), builder);
        return builder.Build();
    }

    /// <summary>
    /// Raw SQL text with no parameters. Internal: only the migrator may use this (embedded scripts, and login statements that take no parameters),
    /// and SecurityTests checks which assemblies can see it.
    /// </summary>
    internal static Sql Trusted(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        return new Sql([text], []);
    }

    /// <summary>Escapes <c>\</c>, <c>%</c> and <c>_</c> so a value matches literally inside a LIKE pattern.</summary>
    public static string EscapeLike(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        return value.Replace(@"\", @"\\", StringComparison.Ordinal)
            .Replace("%", @"\%", StringComparison.Ordinal)
            .Replace("_", @"\_", StringComparison.Ordinal);
    }

    /// <summary>Renders the SQL text, asking the caller for each placeholder's text (e.g. <c>@p0</c> or <c>:p0</c>).</summary>
    public string Render(Func<int, string> placeholder)
    {
        ArgumentNullException.ThrowIfNull(placeholder);
        var text = new StringBuilder();
        for (var i = 0; i < _parameters.Length; i++)
        {
            text.Append(_segments[i]).Append(placeholder(i));
        }

        return text.Append(_segments[^1]).ToString();
    }

    /// <summary>SQL text with <c>@pN</c> placeholders. Never contains parameter values, so it's safe to log.</summary>
    public override string ToString() => Render(static i => "@p" + i.ToString(CultureInfo.InvariantCulture));

    internal static bool IsSupportedValue(object? value) => value is null
        or string or bool or byte or short or int or long or decimal or double
        or DateOnly or DateTime or Guid or byte[];

    private static void Parse(string format, object?[] arguments, Builder builder)
    {
        var literal = new StringBuilder();
        for (var i = 0; i < format.Length; i++)
        {
            var c = format[i];
            if (c == '{' && i + 1 < format.Length && format[i + 1] == '{')
            {
                literal.Append('{');
                i++;
            }
            else if (c == '}' && i + 1 < format.Length && format[i + 1] == '}')
            {
                literal.Append('}');
                i++;
            }
            else if (c == '{')
            {
                var close = format.IndexOf('}', i + 1);
                if (close < 0)
                {
                    throw new FormatException("Unterminated placeholder in SQL format string.");
                }

                var hole = format.AsSpan(i + 1, close - i - 1);
                if (!int.TryParse(hole, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
                    || index >= arguments.Length)
                {
                    throw new ArgumentException(
                        "SQL placeholders can't use alignment or format specifiers. Format values in code before passing them.",
                        nameof(format));
                }

                builder.AppendLiteral(literal.ToString());
                literal.Clear();
                builder.AppendArgument(arguments[index]);
                i = close;
            }
            else if (c == '}')
            {
                throw new FormatException("Unmatched '}' in SQL format string.");
            }
            else
            {
                literal.Append(c);
            }
        }

        builder.AppendLiteral(literal.ToString());
    }

    private sealed class Builder
    {
        private readonly List<string> _segments = [];
        private readonly List<object?> _parameters = [];
        private readonly StringBuilder _current = new();

        public void AppendLiteral(string text) => _current.Append(text);

        public void AppendArgument(object? argument)
        {
            switch (argument)
            {
                case SqlIdentifier identifier:
                    _current.Append(identifier.Quoted);
                    break;
                case Sql fragment:
                    _current.Append(fragment._segments[0]);
                    for (var i = 0; i < fragment._parameters.Length; i++)
                    {
                        AddParameter(fragment._parameters[i]);
                        _current.Append(fragment._segments[i + 1]);
                    }

                    break;
                default:
                    if (!IsSupportedValue(argument))
                    {
                        throw new ArgumentException(
                            $"SQL parameters of type {argument!.GetType().Name} aren't supported. Convert the value to a supported type first.");
                    }

                    if (argument is DateTime { Kind: DateTimeKind.Local })
                    {
                        throw new ArgumentException("DateTime SQL parameters must be UTC or unspecified, never local time.");
                    }

                    AddParameter(argument);
                    break;
            }
        }

        public Sql Build()
        {
            _segments.Add(_current.ToString());
            var segments = _segments.ToArray();
            for (var i = 0; i < _parameters.Count; i++)
            {
                if (EndsWithQuote(segments[i]) || StartsWithQuote(segments[i + 1]))
                {
                    throw new ArgumentException(
                        "Don't wrap interpolated SQL values in quotes; each value is sent as a parameter.");
                }
            }

            return new Sql(segments, [.. _parameters]);
        }

        private void AddParameter(object? value)
        {
            _segments.Add(_current.ToString());
            _current.Clear();
            _parameters.Add(value);
        }

        private static bool EndsWithQuote(string segment) => segment.Length > 0 && IsQuote(segment[^1]);

        private static bool StartsWithQuote(string segment) => segment.Length > 0 && IsQuote(segment[0]);

        private static bool IsQuote(char c) => c is '\'' or '"' or '`';
    }
}
