// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json.Serialization;

namespace SpendTracker.Data.Accounts;

[JsonConverter(typeof(AccountTypeConverter))]
public enum AccountType
{
    [JsonStringEnumMemberName("transaction")]
    Transaction,

    [JsonStringEnumMemberName("savings")]
    Savings,

    [JsonStringEnumMemberName("credit")]
    Credit,

    [JsonStringEnumMemberName("other")]
    Other,
}

/// <summary>Names only: a number isn't a valid account type.</summary>
public sealed class AccountTypeConverter() : JsonStringEnumConverter<AccountType>(namingPolicy: null, allowIntegerValues: false);

/// <summary>What an account had on a date, before the first imported transaction.</summary>
public sealed record OpeningBalance(decimal Amount, DateOnly Date);

/// <summary>The fields an admin can set. Values are already validated.</summary>
public sealed record AccountDetails(string Name, string? Institution, AccountType Type, string Currency, OpeningBalance? OpeningBalance);

public sealed record Account(long Id, AccountDetails Details, bool Archived);

/// <summary>Imported amounts are in the account's currency, so it can't change while there are any.</summary>
public sealed class AccountCurrencyLockedException() : Exception("The account has imported data, so its currency can't change.");

public interface IAccountStore
{
    /// <summary>The accounts this user may see, archived ones included, in name order.</summary>
    Task<IReadOnlyList<Account>> ListAsync(long userId, bool isAdmin, CancellationToken cancellationToken = default);

    /// <exception cref="SqlDuplicateKeyException">Another account, possibly archived, has this name.</exception>
    Task<Account> CreateAsync(AccountDetails details, long userId, CancellationToken cancellationToken = default);

    /// <returns>The updated account, or null if it doesn't exist.</returns>
    /// <exception cref="SqlDuplicateKeyException">Another account, possibly archived, has this name.</exception>
    /// <exception cref="AccountCurrencyLockedException">The currency would change, but the account has imported data.</exception>
    Task<Account?> UpdateAsync(long id, AccountDetails details, long userId, CancellationToken cancellationToken = default);

    /// <returns>The account, or null if it doesn't exist.</returns>
    Task<Account?> SetArchivedAsync(long id, bool archived, long userId, CancellationToken cancellationToken = default);
}
