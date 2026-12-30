// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;

namespace SpendTracker.Data.Audit;

/// <summary>
/// Writes audit entries (FR-8.2). Pass the executor of the transaction that makes the change, so the two are saved together.
/// Entries say who changed what, not the values, so names and amounts aren't copied into the log.
/// </summary>
internal static class AuditLog
{
    /// <remarks><paramref name="changedFields"/> are field names fixed in code, never user input.</remarks>
    public static Task WriteAsync(
        ISqlExecutor transaction,
        long userId,
        string action,
        string entityType,
        long entityId,
        IReadOnlyCollection<string>? changedFields,
        CancellationToken cancellationToken)
    {
        var detail = changedFields is null ? null : $$"""{"changed":["{{string.Join("\",\"", changedFields)}}"]}""";
        return transaction.ExecuteAsync(
            Sql.Of($"""
                INSERT INTO audit_log (user_id, action, entity_type, entity_id, detail)
                VALUES ({userId}, {action}, {entityType}, {entityId.ToString(CultureInfo.InvariantCulture)}, {detail})
                """),
            cancellationToken);
    }
}
