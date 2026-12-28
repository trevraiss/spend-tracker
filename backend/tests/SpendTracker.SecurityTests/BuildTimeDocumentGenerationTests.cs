// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Api;

namespace SpendTracker.SecurityTests;

/// <summary>The OpenAPI generator gets an ephemeral origin secret; nothing else may be mistaken for it.</summary>
public sealed class BuildTimeDocumentGenerationTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("SpendTracker.Api")]
    [InlineData("bootstrap")]
    [InlineData("testhost")]
    [InlineData("getdocument.insider")]
    [InlineData("GetDocument.Insider ")]
    [InlineData("GetDocument")]
    public void OnlyTheExactGeneratorAssemblyIsRecognised(string? entryAssembly)
    {
        Assert.False(BuildTimeDocumentGeneration.IsGenerator(entryAssembly));
    }

    [Fact]
    public void TheGeneratorIsRecognised()
    {
        Assert.True(BuildTimeDocumentGeneration.IsGenerator("GetDocument.Insider"));
    }

    [Fact]
    public void TestsAreNotTreatedAsTheGenerator()
    {
        Assert.False(BuildTimeDocumentGeneration.IsRunning);
    }
}
