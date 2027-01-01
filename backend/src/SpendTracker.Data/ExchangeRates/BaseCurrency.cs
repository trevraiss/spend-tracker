// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.Accounts;

namespace SpendTracker.Data.ExchangeRates;

/// <summary>The currency the household reports in (FR-2.2). Set by the deployment config.</summary>
public sealed record BaseCurrency
{
    public BaseCurrency(string code) =>
        Code = Currencies.IsKnown(code) ? code : throw new ArgumentException("The base currency must be an ISO 4217 code.", nameof(code));

    public string Code { get; }
}
