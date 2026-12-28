// SPDX-License-Identifier: AGPL-3.0-only

using System.Text.Json.Serialization;
using Amazon.Lambda.APIGatewayEvents;

namespace SpendTracker.Api;

/// <summary>Source-generated (AOT-safe) serialisation for the API Gateway HTTP API v2 event and response.</summary>
[JsonSerializable(typeof(APIGatewayHttpApiV2ProxyRequest))]
[JsonSerializable(typeof(APIGatewayHttpApiV2ProxyResponse))]
internal sealed partial class LambdaJsonContext : JsonSerializerContext;
