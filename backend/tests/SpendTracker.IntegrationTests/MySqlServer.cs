// SPDX-License-Identifier: AGPL-3.0-only

using MySqlConnector;
using SpendTracker.Data;
using Testcontainers.MySql;

namespace SpendTracker.IntegrationTests;

/// <summary>One MySQL 8.0 server (Aurora MySQL 3 is compatible with 8.0) shared by a test class.</summary>
public sealed class MySqlServer : IAsyncLifetime
{
    // mysql:8.0.46
    private const string Image = "mysql@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b";
    public const string DatabaseName = "spend_tracker";

    private readonly List<MySqlDataSource> _dataSources = [];
    private MySqlContainer? _container;
    private string? _unavailable;

    public async ValueTask InitializeAsync()
    {
        try
        {
            _container = new MySqlBuilder(Image).WithDatabase(DatabaseName).WithUsername("root").WithPassword("integration-test-root").Build();
            await _container.StartAsync(TestContext.Current.CancellationToken);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            // CI runs the Linux job with --fail-skips, so this can't hide a broken test there.
            _unavailable = $"No Linux container runtime: {error.Message}";
        }
    }

    public ISqlExecutor Admin() => As(user: null, password: null);

    public ISqlExecutor As(string? user, string? password)
    {
        Assert.SkipWhen(_unavailable is not null, _unavailable ?? "");
        var connection = new MySqlConnectionStringBuilder(_container!.GetConnectionString()) { Pooling = false };
        if (user is not null)
        {
            connection.UserID = user;
            connection.Password = password;
        }

        var dataSource = new MySqlDataSource(connection.ConnectionString);
        _dataSources.Add(dataSource);
        return new MySqlConnectorSqlExecutor(dataSource);
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var dataSource in _dataSources)
        {
            await dataSource.DisposeAsync();
        }

        if (_container is not null)
        {
            await _container.DisposeAsync();
        }
    }
}
