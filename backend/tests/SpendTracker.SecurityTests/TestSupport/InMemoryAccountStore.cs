// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data;
using SpendTracker.Data.Accounts;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>Starts with account 1, which the role matrix's sample URLs refer to. IntegrationTests covers the real store.</summary>
internal sealed class InMemoryAccountStore : IAccountStore
{
    private readonly Lock _lock = new();
    private readonly List<Account> _accounts =
        [new(1, new AccountDetails("Holiday savings", "Example Bank", AccountType.Savings, "EUR", new OpeningBalance(12.5m, new DateOnly(2026, 1, 31))), Archived: false)];

    public Task<IReadOnlyList<Account>> ListAsync(long userId, bool isAdmin, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            return Task.FromResult<IReadOnlyList<Account>>([.. _accounts]);
        }
    }

    public Task<Account> CreateAsync(AccountDetails details, long userId, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            RefuseDuplicate(details.Name, id: null);
            var account = new Account(_accounts.Count + 1, details, Archived: false);
            _accounts.Add(account);
            return Task.FromResult(account);
        }
    }

    public Task<Account?> UpdateAsync(long id, AccountDetails details, long userId, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            RefuseDuplicate(details.Name, id);
            return Task.FromResult(Replace(id, a => a with { Details = details }));
        }
    }

    public Task<Account?> SetArchivedAsync(long id, bool archived, long userId, CancellationToken cancellationToken = default)
    {
        lock (_lock)
        {
            return Task.FromResult(Replace(id, a => a with { Archived = archived }));
        }
    }

    private void RefuseDuplicate(string name, long? id)
    {
        if (_accounts.Exists(a => a.Id != id && string.Equals(a.Details.Name, name, StringComparison.OrdinalIgnoreCase)))
        {
            throw new SqlDuplicateKeyException();
        }
    }

    private Account? Replace(long id, Func<Account, Account> change)
    {
        var index = _accounts.FindIndex(a => a.Id == id);
        return index < 0 ? null : _accounts[index] = change(_accounts[index]);
    }
}
