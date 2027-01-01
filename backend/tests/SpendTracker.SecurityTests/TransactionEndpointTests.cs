// SPDX-License-Identifier: AGPL-3.0-only

using System.Net;
using Microsoft.Extensions.DependencyInjection;
using SpendTracker.Data.Transactions;
using SpendTracker.SecurityTests.TestSupport;

namespace SpendTracker.SecurityTests;

/// <summary>What the transactions route accepts and returns. SEC-1's role matrix covers who may call it.</summary>
public sealed class TransactionEndpointTests : IDisposable
{
    private readonly ApiFactory _factory = new();

    private InMemoryTransactionStore Store => (InMemoryTransactionStore)_factory.Services.GetRequiredService<ITransactionStore>();

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task List_ReturnsAPage_ToMembersToo()
    {
        var (status, body) = await GetAsync("/api/transactions", TestUsers.MemberSubject);

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(
            """{"transactions":[{"id":12,"accountId":1,"date":"2026-01-31","description":"SALARY","amount":2000,"currency":"AUD","baseAmount":2000},{"id":11,"accountId":1,"date":"2026-01-30","description":"CAFE","amount":-4.5,"currency":"EUR","baseAmount":null}],"more":true,"baseCurrency":"AUD"}""",
            body);
        Assert.Equal((false, null, null), Store.LastRequest);
    }

    [Fact]
    public async Task List_PassesOnTheAccountAndPosition()
    {
        await GetAsync("/api/transactions?accountId=3&afterDate=2026-01-30&afterId=11");

        Assert.Equal((true, 3, new TransactionPosition(new DateOnly(2026, 1, 30), 11)), Store.LastRequest);
    }

    [Theory]
    [InlineData("afterId=11")]
    [InlineData("afterDate=2026-01-30")]
    [InlineData("afterDate=30/01/2026&afterId=11")]
    [InlineData("accountId=1%20OR%201=1")]
    public async Task List_RefusesHalfAPosition_OrValuesOfTheWrongType(string query)
    {
        var (status, _) = await GetAsync($"/api/transactions?{query}");

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Null(Store.LastRequest);
    }

    private async Task<(HttpStatusCode Status, string Body)> GetAsync(string path, string subject = TestUsers.AdminSubject)
    {
        using var client = _factory.CreateApiClient(subject);
        using var response = await client.GetAsync(new Uri(path, UriKind.Relative), TestContext.Current.CancellationToken);
        return (response.StatusCode, await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }
}
