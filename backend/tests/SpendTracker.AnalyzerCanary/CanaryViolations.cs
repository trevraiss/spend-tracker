// SPDX-License-Identifier: AGPL-3.0-only

using System.Data.Common;
using Amazon.RDSDataService.Model;
using MySqlConnector;

namespace SpendTracker.AnalyzerCanary;

/// <summary>
/// Each member below uses a banned string-SQL API exactly once. Every one must produce RS0030.
/// If you add or remove a violation, update CanaryViolationCount in Sec3AnalyzerGuardTests.
/// </summary>
public static class CanaryViolations
{
    public static void SetsMySqlCommandText(MySqlCommand command, string userInput)
    {
        ArgumentNullException.ThrowIfNull(command);
        command.CommandText = "SELECT * FROM users WHERE email = '" + userInput + "'";
    }

    public static MySqlCommand ConstructsCommandFromString(string userInput) =>
        new("SELECT * FROM users WHERE email = '" + userInput + "'");

    public static void SetsDbCommandText(DbCommand command, string userInput)
    {
        ArgumentNullException.ThrowIfNull(command);
        command.CommandText = "DELETE FROM users WHERE email = '" + userInput + "'";
    }

    public static ExecuteStatementRequest SetsDataApiSql(string userInput) => new()
    {
        Sql = "SELECT * FROM users WHERE email = '" + userInput + "'",
    };

    public static string EscapesInsteadOfParameterising(string userInput) => MySqlHelper.EscapeString(userInput);
}
