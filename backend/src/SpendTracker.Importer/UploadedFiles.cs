// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using Amazon.S3;
using Amazon.S3.Model;
using SpendTracker.Domain.Importing;

namespace SpendTracker.Importer;

public interface IUploadedFiles
{
    /// <returns>The file, or null if it no longer exists.</returns>
    /// <exception cref="StatementFileException">It's too large.</exception>
    Task<byte[]?> ReadAsync(string key, string version, CancellationToken cancellationToken);

    /// <summary>Deletes this version only, so an accepted file at the same key stays.</summary>
    Task DeleteAsync(string key, string version, CancellationToken cancellationToken);
}

public sealed class S3UploadedFiles(IAmazonS3 client, string bucket) : IUploadedFiles
{
    public async Task<byte[]?> ReadAsync(string key, string version, CancellationToken cancellationToken)
    {
        try
        {
            using var response = await client.GetObjectAsync(
                new GetObjectRequest { BucketName = bucket, Key = key, VersionId = version }, cancellationToken).ConfigureAwait(false);
            // S3 already refused anything larger at upload. This protects the function's memory if that ever changes.
            if (response.ContentLength > StatementReader.MaximumBytes)
            {
                throw new StatementFileException("The file is larger than 10 MB. Split it into smaller files.");
            }

            using var file = new MemoryStream((int)response.ContentLength);
            await response.ResponseStream.CopyToAsync(file, cancellationToken).ConfigureAwait(false);
            return file.ToArray();
        }
        catch (AmazonS3Exception error) when (error.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    public Task DeleteAsync(string key, string version, CancellationToken cancellationToken) =>
        client.DeleteObjectAsync(new DeleteObjectRequest { BucketName = bucket, Key = key, VersionId = version }, cancellationToken);
}
