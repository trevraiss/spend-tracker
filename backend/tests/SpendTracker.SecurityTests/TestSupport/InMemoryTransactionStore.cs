// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.Transactions;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>Two transactions, and a record of what was asked for. IntegrationTests covers the real store.</summary>
internal sealed class InMemoryTransactionStore : ITransactionStore
{
    public (bool IsAdmin, long? AccountId, TransactionPosition? After)? LastRequest { get; private set; }

    public Task<TransactionPage> ListAsync(
        long userId, bool isAdmin, long? accountId, TransactionPosition? after, CancellationToken cancellationToken = default)
    {
        LastRequest = (isAdmin, accountId, after);
        return Task.FromResult(new TransactionPage(
            [new Transaction(12, 1, new DateOnly(2026, 1, 31), "SALARY", 2000m, "AUD", 2000m), new Transaction(11, 1, new DateOnly(2026, 1, 30), "CAFE", -4.5m, "EUR", null)],
            More: true,
            "AUD"));
    }
}
