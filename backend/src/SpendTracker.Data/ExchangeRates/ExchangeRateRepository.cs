// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using SpendTracker.Domain.ExchangeRates;

namespace SpendTracker.Data.ExchangeRates;

public interface IExchangeRateStore
{
    /// <returns>The newest day with rates, or null if there are none yet.</returns>
    Task<DateOnly?> LatestDateAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Saves rates, then converts the transactions they affect (FR-2.6) and any that had no rate. Everything is saved, or nothing is.
    /// </summary>
    /// <param name="rates">Oldest first. Rates that are already stored are replaced.</param>
    /// <param name="cancellationToken">Cancels the work.</param>
    /// <returns>How many transactions were converted.</returns>
    Task<long> SaveAsync(IReadOnlyList<ExchangeRate> rates, CancellationToken cancellationToken = default);
}

public sealed class ExchangeRateRepository(ISqlDatabase database, BaseCurrency baseCurrency) : IExchangeRateStore
{
    /// <summary>
    /// How old a rate may be. The longest gap in the ECB's history is 5 days, so an older rate means it stopped
    /// publishing that currency.
    /// </summary>
    public const int MaximumAgeInDays = 10;

    private const int RatesPerInsert = 5_000;

    /// <summary>
    /// How many days before a transaction to look for a rate, as a JSON array. Looking up each day is quick, but MySQL
    /// would read a currency's whole history to find the latest day up to a date.
    /// </summary>
    private static readonly string Ages = $"[{string.Join(',', Enumerable.Range(0, MaximumAgeInDays + 1))}]";

    public async Task<DateOnly?> LatestDateAsync(CancellationToken cancellationToken = default)
    {
        var rows = await database.QueryAsync(
            Sql.Of($"SELECT MAX(rate_date) AS latest FROM fx_rates WHERE quote_currency = 'EUR'"), cancellationToken).ConfigureAwait(false);
        return rows[0].IsNull("latest") ? null : rows[0].GetDate("latest");
    }

    public Task<long> SaveAsync(IReadOnlyList<ExchangeRate> rates, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(rates);
        return database.InTransactionAsync(
            async (transaction, token) =>
            {
                DateOnly? firstChange = null;
                foreach (var chunk in rates.Chunk(RatesPerInsert))
                {
                    var json = JsonSerializer.Serialize([.. chunk.Select(ToRow)], ExchangeRateJsonContext.Default.RateRowArray);
                    firstChange ??= await FirstChangeAsync(transaction, json, token).ConfigureAwait(false);
                    await transaction.ExecuteAsync(
                        Sql.Of($"""
                            INSERT INTO fx_rates (quote_currency, rate_date, rate_per_eur)
                            SELECT n.currency, n.date, n.rate FROM {Rows(json)}
                            ON DUPLICATE KEY UPDATE rate_per_eur = n.rate
                            """),
                        token).ConfigureAwait(false);
                }

                var affected = firstChange is { } first ? Sql.Of($"OR t.posted_date >= {first}") : Sql.Of($"");
                return await ConvertAsync(
                    transaction,
                    baseCurrency,
                    Sql.Of($"t.state = 'committed' AND (t.base_currency IS NULL OR t.base_currency <> {baseCurrency.Code} {affected})"),
                    token).ConfigureAwait(false);
            },
            cancellationToken);
    }

    /// <summary>
    /// Works out amounts in the base currency, with the latest rate up to each transaction's date (FR-2.3, FR-2.4). Both
    /// currencies' rates are from the same day. Without a rate the amount stays empty.
    /// </summary>
    /// <param name="transaction">The transaction to do it in.</param>
    /// <param name="baseCurrency">What to convert to.</param>
    /// <param name="which">Which rows of <c>transactions t</c>.</param>
    /// <param name="cancellationToken">Cancels the work.</param>
    /// <returns>How many rows were converted. Those that still have no rate aren't counted.</returns>
    internal static Task<long> ConvertAsync(ISqlExecutor transaction, BaseCurrency baseCurrency, Sql which, CancellationToken cancellationToken) =>
        transaction.ExecuteAsync(
            Sql.Of($"""
                UPDATE transactions t
                LEFT JOIN (
                  SELECT d.currency, d.posted_date, q.rate_date, b.rate_per_eur / q.rate_per_eur AS rate,
                         ROW_NUMBER() OVER (PARTITION BY d.currency, d.posted_date ORDER BY q.rate_date DESC) AS position
                  FROM (SELECT DISTINCT t.currency, t.posted_date FROM transactions t WHERE {which}) d
                  STRAIGHT_JOIN JSON_TABLE({Ages}, '$[*]' COLUMNS (days INT PATH '$')) age
                  STRAIGHT_JOIN fx_rates q ON q.quote_currency = d.currency AND q.rate_date = d.posted_date - INTERVAL age.days DAY
                  STRAIGHT_JOIN fx_rates b ON b.quote_currency = {baseCurrency.Code} AND b.rate_date = q.rate_date
                ) fx ON fx.currency = t.currency AND fx.posted_date = t.posted_date AND fx.position = 1 AND t.currency <> {baseCurrency.Code}
                SET t.fx_rate_date = fx.rate_date,
                    t.fx_rate = IF(t.currency = {baseCurrency.Code}, 1, fx.rate),
                    t.amount_base = IF(t.currency = {baseCurrency.Code}, t.amount, t.amount * fx.rate),
                    t.base_currency = IF(t.currency = {baseCurrency.Code} OR fx.rate IS NOT NULL, {baseCurrency.Code}, NULL)
                WHERE {which} AND (t.currency = {baseCurrency.Code} OR fx.rate IS NOT NULL OR t.base_currency IS NOT NULL)
                """),
            cancellationToken);

    /// <summary>The earliest day in this chunk whose rate is new or different.</summary>
    private static async Task<DateOnly?> FirstChangeAsync(ISqlExecutor transaction, string json, CancellationToken cancellationToken)
    {
        var rows = await transaction.QueryAsync(
            Sql.Of($"""
                SELECT MIN(n.date) AS first_change
                FROM {Rows(json)} LEFT JOIN fx_rates o ON o.quote_currency = n.currency AND o.rate_date = n.date
                WHERE o.rate_per_eur IS NULL OR o.rate_per_eur <> n.rate
                """),
            cancellationToken).ConfigureAwait(false);
        return rows[0].IsNull("first_change") ? null : rows[0].GetDate("first_change");
    }

    private static Sql Rows(string json) => Sql.Of($"""
        JSON_TABLE({json}, '$[*]' COLUMNS (
          currency CHAR(3) PATH '$.currency' ERROR ON ERROR,
          date DATE PATH '$.date' ERROR ON ERROR,
          rate DECIMAL(19,10) PATH '$.rate' ERROR ON ERROR)) AS n
        """);

    private static RateRow ToRow(ExchangeRate rate) => new(
        rate.Currency, rate.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), rate.PerEuro.ToString(CultureInfo.InvariantCulture));
}

/// <summary>A rate as JSON_TABLE reads it. The rate is text, because a JSON number could lose digits.</summary>
internal sealed record RateRow(string Currency, string Date, string Rate);

[JsonSourceGenerationOptions(JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(RateRow[]))]
internal sealed partial class ExchangeRateJsonContext : JsonSerializerContext;
