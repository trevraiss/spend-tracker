// SPDX-License-Identifier: AGPL-3.0-only

namespace SpendTracker.Data.Users;

public enum UserRole
{
    Member,
    Admin,
}

public enum UserStatus
{
    Active,
    Disabled,
}

public sealed record UserRecord(long Id, string Subject, string Email, string? DisplayName, UserRole Role, UserStatus Status);

/// <summary>Looks up household users. The API's authentication handler uses this to reject unknown and disabled users.</summary>
public interface IUserDirectory
{
    Task<UserRecord?> FindBySubjectAsync(string subject, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<UserRecord>> ListAsync(CancellationToken cancellationToken = default);
}

public sealed class UserRepository(ISqlExecutor executor) : IUserDirectory
{
    public async Task<UserRecord?> FindBySubjectAsync(string subject, CancellationToken cancellationToken = default)
    {
        var rows = await executor.QueryAsync(
            Sql.Of($"SELECT id, cognito_sub, email, display_name, role, status FROM users WHERE cognito_sub = {subject}"),
            cancellationToken).ConfigureAwait(false);
        return rows.Count == 0 ? null : Map(rows[0]);
    }

    public async Task<IReadOnlyList<UserRecord>> ListAsync(CancellationToken cancellationToken = default)
    {
        var rows = await executor.QueryAsync(
            Sql.Of($"SELECT id, cognito_sub, email, display_name, role, status FROM users ORDER BY id"),
            cancellationToken).ConfigureAwait(false);
        return [.. rows.Select(Map)];
    }

    // Unknown enum values fail loudly rather than defaulting to a role or status.
    private static UserRecord Map(SqlRow row) => new(
        row.GetInt64("id"),
        row.GetString("cognito_sub"),
        row.GetString("email"),
        row.GetStringOrNull("display_name"),
        row.GetString("role") switch
        {
            "admin" => UserRole.Admin,
            "member" => UserRole.Member,
            var other => throw new InvalidDataException($"Unknown user role '{other}'."),
        },
        row.GetString("status") switch
        {
            "active" => UserStatus.Active,
            "disabled" => UserStatus.Disabled,
            var other => throw new InvalidDataException($"Unknown user status '{other}'."),
        });
}
