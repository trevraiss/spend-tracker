// SPDX-License-Identifier: AGPL-3.0-only

using System.Globalization;
using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Options;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Api.Importing;

/// <summary>A form the browser posts straight to S3, with the file as its last field.</summary>
internal sealed record UploadForm(string Url, IReadOnlyDictionary<string, string> Fields);

internal interface IImportUploads
{
    Task<UploadForm> CreateFormAsync(long importId);
}

/// <param name="Bucket">The imports bucket.</param>
/// <param name="KeyArn">The KMS key that encrypts it.</param>
internal sealed record ImportUploadOptions(string Bucket, string KeyArn)
{
    public static ImportUploadOptions From(IConfiguration configuration)
    {
        var section = configuration.GetSection("Imports");
        return new ImportUploadOptions(Required("Bucket"), Required("KeyArn"));

        string Required(string key) => section[key] is { Length: > 0 } value
            ? value
            : throw new OptionsValidationException("Imports", typeof(ImportUploadOptions), [$"Imports:{key} is required."]);
    }
}

/// <summary>
/// Signs upload forms (SEC-6). S3 refuses an upload unless it goes to this exact key, is 1 byte to 10 MB, uses our KMS key,
/// and arrives within five minutes. The form's fields are a credential, so never log them (NFR-S19).
/// </summary>
internal sealed class S3ImportUploads(IAmazonS3 client, ImportUploadOptions options, TimeProvider clock) : IImportUploads
{
    public const string ContentType = "text/csv";

    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(5);

    public static string KeyFor(long importId) => string.Create(CultureInfo.InvariantCulture, $"imports/{importId}/source.csv");

    public async Task<UploadForm> CreateFormAsync(long importId)
    {
        // Every field here is also a condition in the signed policy, so it can't be left out or changed.
        var response = await client.CreatePresignedPostAsync(new CreatePresignedPostRequest
        {
            BucketName = options.Bucket,
            Key = KeyFor(importId),
            Expires = clock.GetUtcNow().Add(Lifetime).UtcDateTime,
            Fields = new Dictionary<string, string>
            {
                ["Content-Type"] = ContentType,
                ["x-amz-server-side-encryption"] = "aws:kms",
                ["x-amz-server-side-encryption-aws-kms-key-id"] = options.KeyArn,
            },
            Conditions = [S3PostCondition.ContentLengthRange(1, StatementReader.MaximumBytes)],
        }).ConfigureAwait(false);
        return new UploadForm(response.Url, response.Fields);
    }
}
