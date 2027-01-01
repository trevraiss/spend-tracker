// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json.Serialization;

namespace SpendTracker.Importer;

/// <summary>
/// Why the importer was started: S3 stored a file (an EventBridge event, with <paramref name="Detail"/>), an admin
/// chose a format (from the API, with <paramref name="ImportId"/>), or exchange rates are needed (from the daily
/// schedule or the API, with <paramref name="RefreshRates"/>).
/// </summary>
public sealed record ImporterEvent(
    [property: JsonPropertyName("importId")] long? ImportId = null,
    [property: JsonPropertyName("detail")] ObjectCreated? Detail = null,
    [property: JsonPropertyName("refreshRates")] bool RefreshRates = false);

/// <summary>The parts of S3's "Object Created" event that are used. Names are fixed by AWS.</summary>
public sealed record ObjectCreated([property: JsonPropertyName("object")] StoredFile File);

public sealed record StoredFile(
    [property: JsonPropertyName("key")] string Key,
    [property: JsonPropertyName("version-id")] string VersionId);

[JsonSerializable(typeof(ImporterEvent))]
public sealed partial class ImporterJsonContext : JsonSerializerContext;
