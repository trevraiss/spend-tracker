// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using System.Text.Json;
using Amazon;
using Amazon.RDSDataService;
using Amazon.RDSDataService.Model;
using Amazon.Runtime;
using SpendTracker.Data;
using SpendTracker.Migrator;

namespace SpendTracker.Data.Tests;

/// <summary>The parts of the deploy-time setup that need no database. IntegrationTests runs the SQL on MySQL.</summary>
public sealed class DatabaseSetupTests
{
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Theory]
    [InlineData("spend_tracker", "short")]
    [InlineData("spend_tracker", "a-long-password-with-a-quote'")]
    [InlineData("spend_tracker", "a-long-password-with-backslash\\")]
    [InlineData("spend_tracker", "a-long-password-with-newline\n")]
    [InlineData("spend`tracker", "a-long-enough-password")]
    [InlineData("%", "a-long-enough-password")]
    public async Task AppUser_RefusesValuesThatCouldBreakOutOfTheStatement(string database, string password)
    {
        var executor = new FakeExecutor();

        await Assert.ThrowsAsync<InvalidOperationException>(() => DatabaseSetup.EnsureAppUserAsync(executor, database, password, Token));

        Assert.Empty(executor.Statements);
    }

    [Fact]
    public async Task AppUser_AnErrorThatQuotesThePasswordIsNotPassedOn()
    {
        const string password = "a-long-enough-password";
        var executor = new FakeExecutor { Error = new InvalidDataException($"syntax error near '{password}'") };

        var error = await Assert.ThrowsAsync<InvalidOperationException>(
            () => DatabaseSetup.EnsureAppUserAsync(executor, "spend_tracker", password, Token));

        Assert.DoesNotContain(password, error.ToString(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Create")]
    [InlineData("Update")]
    public async Task Handler_RunsTheSetupAndReportsSuccess(string requestType)
    {
        var (answer, emails) = await HandleAsync(requestType, error: null);

        Assert.Equal(["admin@example.com"], emails);
        Assert.Equal("SUCCESS", answer.GetProperty("Status").GetString());
        Assert.Equal("stack", answer.GetProperty("StackId").GetString());
        Assert.Equal("request", answer.GetProperty("RequestId").GetString());
        Assert.Equal("Migrations", answer.GetProperty("LogicalResourceId").GetString());
    }

    [Fact]
    public async Task Handler_LeavesTheDatabaseAloneOnDelete()
    {
        var (answer, emails) = await HandleAsync("Delete", error: null);

        Assert.Empty(emails);
        Assert.Equal("SUCCESS", answer.GetProperty("Status").GetString());
    }

    [Fact]
    public async Task Handler_ReportsAFailureWithoutItsMessage()
    {
        var (answer, _) = await HandleAsync("Update", new InvalidDataException("private detail"));

        Assert.Equal("FAILED", answer.GetProperty("Status").GetString());
        Assert.Contains("InvalidDataException", answer.GetProperty("Reason").GetString(), StringComparison.Ordinal);
        Assert.DoesNotContain("private detail", answer.GetRawText(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Handler_StillReportsWhenTheSetupRunsOutOfTime()
    {
        using var http = new HttpClient(new CapturingHandler());
        var handler = new CustomResourceHandler(static (_, token) => Task.Delay(Timeout.Infinite, token), http);

        await handler.HandleAsync(Request("Create"), TimeSpan.FromSeconds(15.1));
    }

    [Fact]
    public async Task DataApi_WaitsForAPausedClusterToWake()
    {
        using var client = new WakingRds { ResumingAnswers = 2 };
        var executor = new DataApiSqlExecutor(client, new DataApiOptions("cluster", "secret", "db"));

        Assert.Equal(1, await executor.ExecuteAsync(Sql.Of($"SELECT 1"), Token));
        Assert.Equal(3, client.Calls);
    }

    [Fact]
    public async Task DataApi_GivesUpWhenTheClusterStaysPaused()
    {
        using var client = new WakingRds { ResumingAnswers = int.MaxValue };
        var executor = new DataApiSqlExecutor(client, new DataApiOptions("cluster", "secret", "db") { ResumeTimeout = TimeSpan.Zero });

        await Assert.ThrowsAsync<DatabaseResumingException>(() => executor.ExecuteAsync(Sql.Of($"SELECT 1"), Token));
        Assert.Equal(1, client.Calls);
    }

    private static CustomResourceRequest Request(string type) => new(
        type, new Uri("https://cloudformation.example/answer"), "stack", "request", "Migrations", new MigrationProperties("admin@example.com"));

    private static async Task<(JsonElement Answer, List<string> Emails)> HandleAsync(string requestType, Exception? error)
    {
        var emails = new List<string>();
        using var capture = new CapturingHandler();
        using var http = new HttpClient(capture);
        var handler = new CustomResourceHandler(
            (email, _) =>
            {
                emails.Add(email);
                return error is null ? Task.CompletedTask : Task.FromException(error);
            },
            http);

        await handler.HandleAsync(Request(requestType), TimeSpan.FromMinutes(1));

        return (JsonDocument.Parse(capture.Body!).RootElement, emails);
    }

    private sealed class CapturingHandler : HttpMessageHandler
    {
        public string? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Put, request.Method);
            Assert.Null(request.Content!.Headers.ContentType);
            Body = await request.Content.ReadAsStringAsync(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK);
        }
    }

    private sealed class FakeExecutor : ISqlExecutor
    {
        public Exception? Error { get; init; }

        public List<string> Statements { get; } = [];

        public Task<long> ExecuteAsync(Sql sql, CancellationToken cancellationToken = default)
        {
            Statements.Add(sql.ToString());
            return Error is null ? Task.FromResult(0L) : Task.FromException<long>(Error);
        }

        public Task<IReadOnlyList<SqlRow>> QueryAsync(Sql sql, CancellationToken cancellationToken = default) =>
            Task.FromResult<IReadOnlyList<SqlRow>>([]);
    }

    private sealed class WakingRds() : AmazonRDSDataServiceClient(new AnonymousAWSCredentials(), RegionEndpoint.USEast1)
    {
        public int ResumingAnswers { get; init; }

        public int Calls { get; private set; }

        public override Task<ExecuteStatementResponse> ExecuteStatementAsync(
            ExecuteStatementRequest request, CancellationToken cancellationToken = default) =>
            ++Calls <= ResumingAnswers
                ? Task.FromException<ExecuteStatementResponse>(new DatabaseResumingException("resuming"))
                : Task.FromResult(new ExecuteStatementResponse { NumberOfRecordsUpdated = 1 });
    }
}
