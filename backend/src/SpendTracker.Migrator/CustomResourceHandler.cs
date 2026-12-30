// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json;
using System.Text.Json.Serialization;

namespace SpendTracker.Migrator;

/// <summary>What CloudFormation sends a custom resource's Lambda. Names are fixed by CloudFormation.</summary>
public sealed record CustomResourceRequest(
    [property: JsonPropertyName("RequestType")] string RequestType,
    [property: JsonPropertyName("ResponseURL")] Uri ResponseUrl,
    [property: JsonPropertyName("StackId")] string StackId,
    [property: JsonPropertyName("RequestId")] string RequestId,
    [property: JsonPropertyName("LogicalResourceId")] string LogicalResourceId,
    [property: JsonPropertyName("ResourceProperties")] MigrationProperties ResourceProperties);

public sealed record MigrationProperties([property: JsonPropertyName("AdminEmail")] string AdminEmail);

/// <summary>The answer CloudFormation waits for.</summary>
public sealed record CustomResourceResponse(
    [property: JsonPropertyName("Status")] string Status,
    [property: JsonPropertyName("Reason")] string Reason,
    [property: JsonPropertyName("PhysicalResourceId")] string PhysicalResourceId,
    [property: JsonPropertyName("StackId")] string StackId,
    [property: JsonPropertyName("RequestId")] string RequestId,
    [property: JsonPropertyName("LogicalResourceId")] string LogicalResourceId);

[JsonSerializable(typeof(CustomResourceRequest))]
[JsonSerializable(typeof(CustomResourceResponse))]
public sealed partial class MigratorJsonContext : JsonSerializerContext;

/// <summary>
/// Runs the database setup when CloudFormation creates or updates the custom resource, and always reports back:
/// without an answer the deploy would hang until it times out. Deleting the resource leaves the database alone.
/// </summary>
public sealed class CustomResourceHandler(Func<string, CancellationToken, Task> setup, HttpClient http)
{
    /// <summary>Constant, so an update never looks like a replacement (which would send a delete).</summary>
    private const string PhysicalId = "spend-tracker-database";

    /// <summary>Time kept back to report a failure before Lambda stops the function.</summary>
    private static readonly TimeSpan ReportingTime = TimeSpan.FromSeconds(15);

    public async Task HandleAsync(CustomResourceRequest request, TimeSpan remainingTime)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (status, reason) = ("SUCCESS", "Done");
        if (request.RequestType is not "Delete")
        {
            var limit = remainingTime - ReportingTime;
            using var timeout = new CancellationTokenSource(limit > TimeSpan.Zero ? limit : TimeSpan.Zero);
            try
            {
                await setup(request.ResourceProperties.AdminEmail, timeout.Token).ConfigureAwait(false);
            }
#pragma warning disable CA1031 // Every failure must be reported to CloudFormation, which then fails the deploy.
            catch (Exception error)
#pragma warning restore CA1031
            {
                Console.Error.WriteLine(error);
                // The reason reaches the public deploy log, so it carries no message: those can quote SQL or data.
                (status, reason) = ("FAILED", $"Database setup failed ({error.GetType().Name}). Details are in the function's log group.");
            }
        }

        var body = JsonSerializer.SerializeToUtf8Bytes(
            new CustomResourceResponse(status, reason, PhysicalId, request.StackId, request.RequestId, request.LogicalResourceId),
            MigratorJsonContext.Default.CustomResourceResponse);
        // No Content-Type: the pre-signed URL doesn't allow one.
        using var content = new ByteArrayContent(body);
        using var response = await http.PutAsync(request.ResponseUrl, content).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
    }
}
