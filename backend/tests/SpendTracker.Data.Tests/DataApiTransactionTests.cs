// SPDX-License-Identifier: AGPL-3.0-only

using Amazon;
using Amazon.RDSDataService;
using Amazon.RDSDataService.Model;
using Amazon.Runtime;
using SpendTracker.Data;

namespace SpendTracker.Data.Tests;

/// <summary>Transactions through the Data API. IntegrationTests covers the same contract on a real MySQL server.</summary>
public sealed class DataApiTransactionTests : IDisposable
{
    private readonly FakeRds _client = new();

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    public void Dispose() => _client.Dispose();

    [Fact]
    public async Task Success_RunsEveryStatementInTheTransactionThenCommits()
    {
        var result = await Database().InTransactionAsync(
            async (transaction, token) =>
            {
                await transaction.ExecuteAsync(Sql.Of($"UPDATE a SET b = {1}"), token);
                await transaction.QueryAsync(Sql.Of($"SELECT 1"), token);
                return "done";
            },
            Token);

        Assert.Equal("done", result);
        Assert.Equal(["begin", "statement in tx-1", "statement in tx-1", "commit tx-1"], _client.Calls);
    }

    [Fact]
    public async Task Failure_RollsBackAndKeepsTheOriginalError_EvenIfTheRollbackFails()
    {
        _client.RollbackError = new AmazonRDSDataServiceException("already gone");

        var error = await Assert.ThrowsAsync<InvalidDataException>(() => Database().InTransactionAsync<int>(
            static (_, _) => throw new InvalidDataException("the real problem"), Token));

        Assert.Equal("the real problem", error.Message);
        Assert.Equal(["begin", "rollback tx-1"], _client.Calls);
    }

    [Fact]
    public async Task Begin_WaitsForAPausedCluster()
    {
        _client.ResumingAnswers = 1;

        await Database().InTransactionAsync(static (_, _) => Task.FromResult(0), Token);

        Assert.Equal(["begin", "begin", "commit tx-1"], _client.Calls);
    }

    [Fact]
    public async Task StatementsOutsideATransaction_NameNone()
    {
        await Database().ExecuteAsync(Sql.Of($"SELECT 1"), Token);

        Assert.Equal(["statement in none"], _client.Calls);
    }

    [Fact]
    public async Task DuplicateKey_BecomesItsOwnError_WithoutTheValue()
    {
        _client.StatementError = new DatabaseErrorException(
            "Duplicate entry 'Private name' for key 'accounts.uq_accounts_name'; Error code: 1062; SQLState: 23000");

        var error = await Assert.ThrowsAsync<SqlDuplicateKeyException>(() => Database().ExecuteAsync(Sql.Of($"INSERT"), Token));

        Assert.DoesNotContain("Private name", error.ToString(), StringComparison.Ordinal);
    }

    private DataApiSqlExecutor Database() => new(_client, new DataApiOptions("cluster", "secret", "db"));

    private sealed class FakeRds() : AmazonRDSDataServiceClient(new AnonymousAWSCredentials(), RegionEndpoint.USEast1)
    {
        public int ResumingAnswers { get; set; }

        public Exception? StatementError { get; set; }

        public Exception? RollbackError { get; set; }

        public List<string> Calls { get; } = [];

        public override Task<BeginTransactionResponse> BeginTransactionAsync(BeginTransactionRequest request, CancellationToken cancellationToken = default)
        {
            Calls.Add("begin");
            return ResumingAnswers-- > 0
                ? Task.FromException<BeginTransactionResponse>(new DatabaseResumingException("resuming"))
                : Task.FromResult(new BeginTransactionResponse { TransactionId = "tx-1" });
        }

        public override Task<ExecuteStatementResponse> ExecuteStatementAsync(ExecuteStatementRequest request, CancellationToken cancellationToken = default)
        {
            Calls.Add($"statement in {request.TransactionId ?? "none"}");
            return StatementError is null ? Task.FromResult(new ExecuteStatementResponse()) : Task.FromException<ExecuteStatementResponse>(StatementError);
        }

        public override Task<CommitTransactionResponse> CommitTransactionAsync(CommitTransactionRequest request, CancellationToken cancellationToken = default)
        {
            Calls.Add($"commit {request.TransactionId}");
            return Task.FromResult(new CommitTransactionResponse());
        }

        public override Task<RollbackTransactionResponse> RollbackTransactionAsync(RollbackTransactionRequest request, CancellationToken cancellationToken = default)
        {
            Calls.Add($"rollback {request.TransactionId}");
            return RollbackError is null ? Task.FromResult(new RollbackTransactionResponse()) : Task.FromException<RollbackTransactionResponse>(RollbackError);
        }
    }
}
