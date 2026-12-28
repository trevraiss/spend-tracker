// SPDX-License-Identifier: AGPL-3.0-only

using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;

namespace SpendTracker.Api.Security;

internal sealed class OriginVerifyOptions
{
    public const string HeaderName = "x-origin-verify";
    public const int MinimumSecretLength = 32;

    public string Secret { get; set; } = string.Empty;
}

/// <summary>
/// Returns 403 unless the request carries CloudFront's secret origin header (SEC-2).
/// Both values are hashed first so the comparison is constant-time and doesn't leak the secret's length.
/// </summary>
internal sealed class OriginVerifyMiddleware(RequestDelegate next, IOptions<OriginVerifyOptions> options)
{
    private readonly byte[] _expectedHash = SHA256.HashData(Encoding.UTF8.GetBytes(options.Value.Secret));

    public Task InvokeAsync(HttpContext context)
    {
        var values = context.Request.Headers[OriginVerifyOptions.HeaderName];
        if (values.Count != 1 || values[0] is not { } provided || !Matches(provided))
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return Task.CompletedTask;
        }

        return next(context);
    }

    private bool Matches(string provided) =>
        CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(provided)), _expectedHash);
}
