// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Data.Users;

namespace SpendTracker.SecurityTests.TestSupport;

/// <summary>Synthetic identities for the role matrix (solution design §10.1, "test identities").</summary>
public static class TestUsers
{
    public const string MemberSubject = "00000000-0000-4000-8000-000000000001";
    public const string AdminSubject = "00000000-0000-4000-8000-000000000002";

    /// <summary>A disabled admin: the worst case, since a disabled account must lose even admin access.</summary>
    public const string DisabledAdminSubject = "00000000-0000-4000-8000-000000000003";

    public const string UnknownSubject = "00000000-0000-4000-8000-0000000000ff";

    public static IUserDirectory Directory { get; } = new InMemoryUserDirectory(
    [
        new UserRecord(1, MemberSubject, "member@example.test", "Test Member", UserRole.Member, UserStatus.Active),
        new UserRecord(2, AdminSubject, "admin@example.test", "Test Admin", UserRole.Admin, UserStatus.Active),
        new UserRecord(3, DisabledAdminSubject, "disabled@example.test", null, UserRole.Admin, UserStatus.Disabled),
    ]);

    private sealed class InMemoryUserDirectory(IReadOnlyList<UserRecord> users) : IUserDirectory
    {
        public Task<UserRecord?> FindBySubjectAsync(string subject, CancellationToken cancellationToken = default) =>
            Task.FromResult(users.FirstOrDefault(u => string.Equals(u.Subject, subject, StringComparison.Ordinal)));

        public Task<IReadOnlyList<UserRecord>> ListAsync(CancellationToken cancellationToken = default) =>
            Task.FromResult(users);
    }
}
